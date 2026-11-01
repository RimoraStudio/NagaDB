import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const showcaseDir = dirname(fileURLToPath(import.meta.url));
const envText = await readFile(join(showcaseDir, ".env"), "utf8").catch(() =>
  readFile(join(showcaseDir, ".env.example"), "utf8"),
);
const env = Object.fromEntries(
  envText
    .split(/\r?\n/)
    .filter((line) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(line))
    .map((line) => {
      const [key, ...parts] = line.split("=");
      return [key, parts.join("=").trim().replace(/^['"]|['"]$/g, "")];
    }),
);

const appUrl = `http://127.0.0.1:${env.NAGADB_DEMO_APP_PORT || "14100"}`;
const loginResponse = await fetch(`${appUrl}/v1/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email: env.SHOWCASE_EMAIL, password: env.SHOWCASE_PASSWORD }),
});
if (!loginResponse.ok) throw new Error(`NagaDB login failed (${loginResponse.status}); start the showcase first.`);
const { token } = await loginResponse.json();

const browserPath = [
  process.env.NAGADB_BROWSER_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
].find((candidate) => candidate && existsSync(candidate));
if (!browserPath) throw new Error("Chrome or Edge was not found. Set NAGADB_BROWSER_PATH to its executable.");

async function freePort() {
  const server = createServer();
  await new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const { port } = server.address();
  await new Promise((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose()));
  return port;
}

async function waitFor(read, label, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await read();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ""}`);
}

const debugPort = await freePort();
const profileDir = await mkdtemp(join(tmpdir(), "nagadb-showcase-capture-"));
const browser = spawn(browserPath, [
  "--headless=new",
  "--disable-gpu",
  "--no-first-run",
  "--no-default-browser-check",
  `--remote-debugging-port=${debugPort}`,
  "--remote-debugging-address=127.0.0.1",
  `--user-data-dir=${profileDir}`,
  "about:blank",
], { stdio: "ignore", windowsHide: true });

let socket;
try {
  const targets = await waitFor(async () => {
    const response = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
    if (!response.ok) return null;
    const pages = (await response.json()).filter((target) => target.type === "page");
    return pages.find((target) => target.webSocketDebuggerUrl);
  }, "headless browser startup");

  socket = new WebSocket(targets.webSocketDebuggerUrl);
  await new Promise((resolveOpen, rejectOpen) => {
    socket.addEventListener("open", resolveOpen, { once: true });
    socket.addEventListener("error", rejectOpen, { once: true });
  });

  let nextId = 0;
  const pending = new Map();
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    const pendingCall = pending.get(message.id);
    if (!pendingCall) return;
    pending.delete(message.id);
    if (message.error) pendingCall.reject(new Error(message.error.message));
    else pendingCall.resolve(message.result);
  });

  const cdp = (method, params = {}) => new Promise((resolveCall, rejectCall) => {
    const id = ++nextId;
    pending.set(id, { resolve: resolveCall, reject: rejectCall });
    socket.send(JSON.stringify({ id, method, params }));
  });

  await cdp("Page.enable");
  await cdp("Runtime.enable");
  await cdp("Emulation.setDeviceMetricsOverride", {
    width: 1600,
    height: 1400,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cdp("Page.navigate", { url: `${appUrl}/login` });
  await waitFor(async () => {
    const result = await cdp("Runtime.evaluate", {
      expression: "location.origin",
      returnByValue: true,
    });
    return result.result?.value === appUrl;
  }, "NagaDB login page");

  await cdp("Runtime.evaluate", {
    expression: `localStorage.setItem("ndb_token", ${JSON.stringify(token)}); location.assign("/dashboard");`,
  });
  const pageText = await waitFor(async () => {
    const result = await cdp("Runtime.evaluate", {
      expression: "document.body?.innerText || ''",
      returnByValue: true,
    });
    const text = result.result?.value ?? "";
    return text.includes("Local PostgreSQL Showcase") && text.includes("5 total managed") && text.includes("1 / 1")
      ? text
      : null;
  }, "populated Overview dashboard");

  await cdp("Runtime.evaluate", {
    expression: "document.fonts.ready.then(() => true)",
    awaitPromise: true,
    returnByValue: true,
  });
  const initialLayout = await cdp("Runtime.evaluate", {
    expression: "({width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight, mainScrollHeight: document.querySelector('main')?.scrollHeight ?? 0})",
    returnByValue: true,
  });
  const width = Math.max(1600, initialLayout.result.value.width);
  const height = Math.min(2200, Math.max(1600, initialLayout.result.value.mainScrollHeight + 80));
  await cdp("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cdp("Runtime.evaluate", {
    expression: "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
    awaitPromise: true,
  });
  const finalLayout = await cdp("Runtime.evaluate", {
    expression: "({mainScrollHeight: document.querySelector('main')?.scrollHeight ?? 0, mainClientHeight: document.querySelector('main')?.clientHeight ?? 0})",
    returnByValue: true,
  });
  if (finalLayout.result.value.mainScrollHeight > finalLayout.result.value.mainClientHeight + 1) {
    throw new Error(`Overview still overflows the capture viewport (${finalLayout.result.value.mainScrollHeight}px content / ${finalLayout.result.value.mainClientHeight}px visible).`);
  }
  const screenshot = await cdp("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width, height, scale: 1 },
  });

  const outputDir = join(showcaseDir, "screenshots");
  const outputPath = join(outputDir, "overview.png");
  await mkdir(outputDir, { recursive: true });
  await writeFile(outputPath, Buffer.from(screenshot.data, "base64"));
  console.log(`Captured ${outputPath} (${width}×${height}); dashboard content ${pageText.length} characters.`);
} finally {
  socket?.close();
  browser.kill();
  await new Promise((resolveExit) => {
    if (browser.exitCode !== null) return resolveExit();
    browser.once("exit", resolveExit);
    setTimeout(resolveExit, 3000).unref();
  });
  await rm(profileDir, { recursive: true, force: true });
}
