import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createWriteStream, mkdirSync, statSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { and, eq } from "drizzle-orm";
import { ApiError } from "@nagadb/shared";
import { db, schema } from "../../registry/db.js";
import { decrypt } from "../../common/crypto.js";
import { config } from "../../config.js";

export function backupsDir() {
  const dir = join(dirname(resolve(config.sqlitePath)), "backups");
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Strip secrets and embedded credentials from subprocess output. */
export function scrubSecrets(msg: string, ...secrets: (string | undefined | null)[]) {
  let out = msg;
  for (const s of secrets) if (s) out = out.replaceAll(s, "***");
  return out.replace(/postgres(ql)?:\/\/[^\s/@]+:[^\s@]+@/g, "postgres://***:***@").slice(-500);
}

function connUrl(s: typeof schema.servers.$inferSelect, database: string, credentials?: { user: string; password: string }) {
  const pw = credentials?.password ?? decrypt(s.adminPasswordEnc);
  const user = credentials?.user ?? s.adminUser;
  return {
    pw,
    url: `postgres://${encodeURIComponent(user)}:${encodeURIComponent(pw)}@${s.host}:${s.port}/${database}${s.ssl === "disable" ? "" : "?sslmode=require"}`,
  };
}

export async function runPgDump(s: typeof schema.servers.$inferSelect, database: string, outFile: string) {
  const { pw, url } = connUrl(s, database);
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
    await unlink(outFile).catch(() => {});
    throw new ApiError(500, "INTERNAL", scrubSecrets(spawnErrs[0] ?? stderr, pw, encodeURIComponent(pw)) || "pg_dump failed");
  }
}

export async function runPgRestore(
  s: typeof schema.servers.$inferSelect,
  database: string,
  file: string,
  credentials?: { user: string; password: string },
) {
  const { pw, url } = connUrl(s, database, credentials);
  const proc = spawn("pg_restore", ["--no-owner", "--no-privileges", `--dbname=${url}`, file]);
  let stderr = "";
  const spawnErrs: string[] = [];
  proc.stderr.on("data", (d) => (stderr += d));
  proc.on("error", (e) => spawnErrs.push(e.message));
  const code = await new Promise<number | null>((r) => proc.on("close", r));
  if (spawnErrs.length || code !== 0)
    throw new ApiError(500, "INTERNAL", scrubSecrets(spawnErrs[0] ?? stderr, pw, encodeURIComponent(pw)) || "pg_restore failed");
}

/** Run the admin-configured offload command (BACKUP_OFFLOAD_CMD, {file} templated). Returns an error string or null. */
export async function offloadBackup(path: string): Promise<string | null> {
  const cmd = config.backupOffloadCmd?.trim();
  if (!cmd) return null;
  const quoted = `"${path.replaceAll('"', "")}"`;
  const rendered = cmd.includes("{file}") ? cmd.replaceAll("{file}", quoted) : `${cmd} ${quoted}`;
  const proc = spawn(rendered, { shell: true });
  let stderr = "";
  const spawnErrs: string[] = [];
  proc.stderr.on("data", (d) => (stderr += d));
  proc.on("error", (e) => spawnErrs.push(e.message));
  const code = await new Promise<number | null>((r) => proc.on("close", r));
  if (spawnErrs.length || code !== 0) return (spawnErrs[0] ?? stderr.trim())?.slice(-300) || `offload exited ${code}`;
  return null;
}

export interface BackupRunResult {
  id: string;
  file: string;
  sizeBytes: number;
  offloadError?: string;
}

/** Dump one database, record a backups row, offload (if configured), and prune per retention. */
export async function performBackup(opts: {
  orgId: string;
  server: typeof schema.servers.$inferSelect;
  database: string; // physical name
  key: string; // file-name prefix (db key, falls back to the database name)
  jobId?: string;
  createdBy?: string;
  keepLast?: number;
  retentionDays?: number;
}): Promise<BackupRunResult> {
  const { server: s } = opts;
  const file = `${opts.key}-${Date.now()}.dump`;
  const path = join(backupsDir(), file);
  const id = randomUUID();
  await db.insert(schema.backups).values({
    id,
    orgId: opts.orgId,
    serverId: s.id,
    database: opts.database,
    file,
    status: "running",
    jobId: opts.jobId ?? null,
    createdBy: opts.createdBy ?? null,
    createdAt: new Date(),
  });
  try {
    await runPgDump(s, opts.database, path);
    const sizeBytes = statSync(path).size;
    const offloadError = (await offloadBackup(path)) ?? undefined;
    await db
      .update(schema.backups)
      .set({ status: "done", sizeBytes, error: offloadError ? `offload failed: ${offloadError}` : null })
      .where(eq(schema.backups.id, id));
    await pruneBackups(opts.orgId, s.id, opts.database, opts.keepLast ?? 7, opts.retentionDays ?? 7);
    return { id, file, sizeBytes, offloadError };
  } catch (e) {
    const pw = decrypt(s.adminPasswordEnc);
    const msg = scrubSecrets(e instanceof Error ? e.message : String(e), pw, encodeURIComponent(pw));
    await db
      .update(schema.backups)
      .set({ status: "failed", error: msg })
      .where(eq(schema.backups.id, id))
      .catch(() => {});
    throw e instanceof ApiError ? e : new ApiError(500, "INTERNAL", msg);
  }
}

/** Keep newest `keepLast` done dumps and drop anything older than `retentionDays`; files unlinked best-effort. */
export async function pruneBackups(orgId: string, serverId: string, database: string, keepLast: number, retentionDays: number) {
  const rows = await db
    .select()
    .from(schema.backups)
    .where(and(eq(schema.backups.orgId, orgId), eq(schema.backups.serverId, serverId), eq(schema.backups.database, database)));
  const done = rows.filter((r) => r.status === "done").sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const keep = new Set(done.slice(0, keepLast).map((r) => r.id));
  const cutoff = Date.now() - retentionDays * 86_400_000;
  const stale = rows.filter((r) => r.status !== "running" && (r.createdAt.getTime() < cutoff || (r.status === "done" && !keep.has(r.id))));
  if (!stale.length) return;
  const dir = backupsDir();
  for (const r of stale) {
    const path = resolve(dir, r.file);
    if (/^[\w.-]+$/.test(r.file) && path.startsWith(dir + sep)) await unlink(path).catch(() => {});
    await db.delete(schema.backups).where(eq(schema.backups.id, r.id)).catch(() => {});
  }
}
