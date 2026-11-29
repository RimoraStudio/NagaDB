import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { persistStartupSecret } from "../src/common/startup-secret.js";

describe("persistStartupSecret", () => {
  const directories: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
  });

  it("persists the secret privately without writing its value to logs", () => {
    const directory = mkdtempSync(join(tmpdir(), "nagadb-secret-"));
    directories.push(directory);
    const file = join(directory, "nested", "secret.key");
    const secret = "test-only-secret-value";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    persistStartupSecret("NAGADB_SECRET_KEY", file, secret);

    expect(readFileSync(file, "utf8")).toBe(secret);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls.flat().join(" ")).toContain(file);
    expect(warn.mock.calls.flat().join(" ")).not.toContain(secret);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });
});
