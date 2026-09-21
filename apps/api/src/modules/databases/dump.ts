import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ApiError } from "@nagadb/shared";
import { schema } from "../../registry/db.js";
import { decrypt } from "../../common/crypto.js";
import { config } from "../../config.js";

export function backupsDir() {
  const dir = join(dirname(resolve(config.sqlitePath)), "backups");
  mkdirSync(dir, { recursive: true });
  return dir;
}

export async function runPgDump(s: typeof schema.servers.$inferSelect, database: string, outFile: string) {
  const pw = decrypt(s.adminPasswordEnc);
  const url = `postgres://${encodeURIComponent(s.adminUser)}:${encodeURIComponent(pw)}@${s.host}:${s.port}/${database}${s.ssl === "disable" ? "" : "?sslmode=require"}`;
  const proc = spawn("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", url]);
  const out = createWriteStream(outFile);
  proc.stdout.pipe(out);
  let stderr = "";
  const spawnErrs: string[] = [];
  proc.stderr.on("data", (d) => (stderr += d));
  proc.on("error", (e) => spawnErrs.push(e.message));
  const code = await new Promise<number | null>((r) => proc.on("close", r));
  await new Promise<void>((r) => out.end(() => r()));
  if (spawnErrs.length || code !== 0) {
    try {
      unlinkSync(outFile);
    } catch {}
    throw new ApiError(500, "INTERNAL", spawnErrs[0] ?? (stderr.replaceAll(pw, "***").slice(-500) || "pg_dump failed"));
  }
}
