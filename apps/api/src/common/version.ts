import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function packageVersion() {
  for (const path of [resolve(process.cwd(), "package.json"), resolve(process.cwd(), "../../package.json")]) {
    try {
      const pkg = JSON.parse(readFileSync(path, "utf8")) as { version?: unknown };
      if (typeof pkg.version === "string" && pkg.version) return pkg.version;
    } catch {}
  }
  return "0.0.0";
}

export const APP_VERSION = process.env.NAGADB_VERSION || packageVersion();
