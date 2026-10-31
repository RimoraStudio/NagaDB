import { Injectable, OnModuleInit } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { Readable } from "node:stream";
import { createReadStream, createWriteStream } from "node:fs";
import { unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createInterface } from "node:readline";
import { and, eq, ne } from "drizzle-orm";
import { ApiError } from "@nagadb/shared";
import { db, schema } from "../../registry/db.js";
import { decrypt } from "../../common/crypto.js";
import { engineFor } from "../../engine/index.js";
import { config } from "../../config.js";
import { AuditService } from "../audit/audit.service.js";
import { NotificationsService } from "../notifications/notifications.service.js";

const running = new Map<string, ReturnType<typeof spawn>>();
const liveLog = new Map<string, string>();

/**
 * Statements an imported .sql script must never run as server admin:
 * psql meta-commands that reconnect/shell out, and SQL that can destroy or
 * escape the target database. pg_dump plain output only needs SET/COPY/DDL.
 */
const UNSAFE_SQL_LINE =
  /(^\s*\\(c|connect|i|ir|include|o|q|!|gexec|setenv|copy)\b|\b(drop|create|alter)\s+database\b|\bdrop\s+schema\s+public\b|\bdrop\s+owned\b|\breassign\s+owned\b|\balter\s+system\b|\b(drop|create)\s+tablespace\b|\bcopy\b[^;]*\bprogram\b)/i;

async function assertSqlImportSafe(path: string) {
  const rl = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  let lineNo = 0;
  for await (const line of rl) {
    lineNo++;
    if (UNSAFE_SQL_LINE.test(line))
      throw new ApiError(
        422,
        "VALIDATION_ERROR",
        `line ${lineNo} contains a statement that can affect other databases (${line.trim().slice(0, 80)}). ` +
          "Export without --clean/--create, or use a custom-format .dump file instead.",
      );
  }
}

@Injectable()
export class ImportsService implements OnModuleInit {
  constructor(
    private audit: AuditService,
    private notifications: NotificationsService,
  ) {}
  onModuleInit() {
    // resume-safe: mark jobs orphaned by restart as failed
    db.update(schema.importJobs)
      .set({ status: "failed", error: "service restarted", finishedAt: new Date() })
      .where(eq(schema.importJobs.status, "running"))
      .catch(() => {});
  }

  private async serverConn(orgId: string, serverId: string) {
    const [s] = await db
      .select()
      .from(schema.servers)
      .where(and(eq(schema.servers.id, serverId), eq(schema.servers.orgId, orgId)));
    if (!s) throw new ApiError(404, "VALIDATION_ERROR", "server not found");
    return s;
  }

  private async targetCredentials(orgId: string, serverId: string, database: string, server: typeof schema.servers.$inferSelect) {
    const managed = await db.query.databases.findFirst({
      where: and(
        eq(schema.databases.orgId, orgId),
        eq(schema.databases.serverId, serverId),
        eq(schema.databases.database, database),
        eq(schema.databases.status, "active"),
      ),
    });
    if (managed) return { user: managed.dbUser, password: decrypt(managed.dbPasswordEnc) };
    return { user: server.adminUser, password: decrypt(server.adminPasswordEnc) };
  }

  async start(orgId: string, serverId: string, database: string, sourceUrl: string, createdBy?: string) {
    const s = await this.serverConn(orgId, serverId);
    if (s.engine !== "postgres") throw new ApiError(422, "VALIDATION_ERROR", "import is postgres only");

    if (["postgres", "template0", "template1"].includes(database))
      throw new ApiError(400, "VALIDATION_ERROR", "refusing to import into a system database");

    const conn = {
      host: s.host,
      port: s.port,
      adminUser: s.adminUser,
      adminPassword: decrypt(s.adminPasswordEnc),
      ssl: s.ssl,
    };

    const empty = await engineFor(s.engine).databaseIsEmpty(conn, database);
    if (!empty) throw new ApiError(422, "TARGET_NOT_EMPTY", "target database already has user tables");

    const jobs = await db
      .select()
      .from(schema.importJobs)
      .where(and(eq(schema.importJobs.orgId, orgId), eq(schema.importJobs.status, "running")));
    if (jobs.some((j) => j.serverId === serverId && j.database === database))
      throw new ApiError(409, "IMPORT_IN_PROGRESS", "an import is already running for this database");
    if (jobs.length >= config.importConcurrency)
      throw new ApiError(409, "IMPORT_IN_PROGRESS", "concurrency limit reached");

    const sourceHost = new URL(sourceUrl).host;
    const id = randomUUID();
    await db.insert(schema.importJobs).values({
      id,
      orgId,
      serverId,
      database,
      sourceHost,
      status: "running",
      createdBy,
      createdAt: new Date(),
    });

    const target = await this.targetCredentials(orgId, serverId, database, s);
    const targetUrl = `postgres://${encodeURIComponent(target.user)}:${encodeURIComponent(target.password)}@${conn.host}:${conn.port}/${database}${conn.ssl === "disable" ? "" : "?sslmode=require"}`;

    const dump = spawn("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", sourceUrl]);
    const restore = spawn("pg_restore", ["--no-owner", "--no-privileges", `--dbname=${targetUrl}`]);

    running.set(id, restore);
    dump.stdout.pipe(restore.stdin);

    let stderr = "";
    liveLog.set(id, "");
    const scrub = (text: string) =>
      text
        .replaceAll(target.password, "***")
        .replaceAll(encodeURIComponent(target.password), "***")
        .replaceAll(conn.adminPassword, "***");
    const append = (d: Buffer) => {
      const s = scrub(d.toString());
      stderr += s;
      liveLog.set(id, (liveLog.get(id) ?? "").concat(s).slice(-8000));
    };
    dump.stderr.on("data", append);
    restore.stderr.on("data", append);

    restore.on("close", async (code) => {
      running.delete(id);
      const scrubbed = scrub(stderr).slice(-2000);
      const status = code === 0 ? "completed" : "failed";
      await db
        .update(schema.importJobs)
        .set({
          status,
          error: code === 0 ? null : scrubbed || `pg_restore exited ${code}`,
          finishedAt: new Date(),
        })
        .where(eq(schema.importJobs.id, id));
      liveLog.set(id, liveLog.get(id)?.slice(-2000) ?? "");
      await this.audit
        .log(orgId, status === "completed" ? "import.completed" : "import.failed", database, {
          jobId: id,
          serverId,
          ...(status === "failed" ? { error: scrubbed || `pg_restore exited ${code}` } : {}),
        })
        .catch(() => {});
      await this.notifications.notify(orgId, {
        userId: createdBy,
        kind: status === "completed" ? "import.completed" : "import.failed",
        title: status === "completed" ? `Import into ${database} finished` : `Import into ${database} failed`,
        body: status === "failed" ? (scrubbed || `pg_restore exited ${code}`).slice(0, 300) : `Source: ${sourceHost}`,
        link: "/dashboard/imports",
      });
    });

    return { jobId: id, status: "running" };
  }

  async startFile(orgId: string, serverId: string, database: string, filename: string, stream: Readable, createdBy?: string) {
    const s = await this.serverConn(orgId, serverId);
    if (s.engine !== "postgres") throw new ApiError(422, "VALIDATION_ERROR", "import is postgres only");

    if (["postgres", "template0", "template1"].includes(database))
      throw new ApiError(400, "VALIDATION_ERROR", "refusing to import into a system database");

    const conn = {
      host: s.host,
      port: s.port,
      adminUser: s.adminUser,
      adminPassword: decrypt(s.adminPasswordEnc),
      ssl: s.ssl,
    };

    const empty = await engineFor(s.engine).databaseIsEmpty(conn, database);
    if (!empty) throw new ApiError(422, "TARGET_NOT_EMPTY", "target database already has user tables");

    const jobs = await db
      .select()
      .from(schema.importJobs)
      .where(and(eq(schema.importJobs.orgId, orgId), eq(schema.importJobs.status, "running")));
    if (jobs.some((j) => j.serverId === serverId && j.database === database))
      throw new ApiError(409, "IMPORT_IN_PROGRESS", "an import is already running for this database");
    if (jobs.length >= config.importConcurrency)
      throw new ApiError(409, "IMPORT_IN_PROGRESS", "concurrency limit reached");

    const isSql = /\.(sql|pgsql)$/i.test(filename);
    const id = randomUUID();
    await db.insert(schema.importJobs).values({
      id,
      orgId,
      serverId,
      database,
      sourceHost: `file:${filename.slice(0, 120)}`,
      status: "running",
      createdBy,
      createdAt: new Date(),
    });

    const target = await this.targetCredentials(orgId, serverId, database, s);
    const targetUrl = `postgres://${encodeURIComponent(target.user)}:${encodeURIComponent(target.password)}@${conn.host}:${conn.port}/${database}${conn.ssl === "disable" ? "" : "?sslmode=require"}`;

    if (isSql) {
      // Plain SQL executes verbatim under the connection's role. Spool + scan for
      // statements that could escape or destroy other databases, then run as the
      // managed db user (owner of the target only) instead of the server admin.
      const tmp = join(tmpdir(), `ndb-import-${id}.sql`);
      const failEarly = async (msg: string) => {
        await db
          .update(schema.importJobs)
          .set({ status: "failed", error: msg, finishedAt: new Date() })
          .where(eq(schema.importJobs.id, id));
        throw new ApiError(422, "VALIDATION_ERROR", msg);
      };
      try {
        await pipeline(stream, createWriteStream(tmp));
      } catch {
        await failEarly("upload failed");
      }
      try {
        await assertSqlImportSafe(tmp);
      } catch (e) {
        await unlink(tmp).catch(() => {});
        await failEarly(e instanceof ApiError ? e.message : "unsafe SQL file");
      }
      const [managed] = await db
        .select()
        .from(schema.databases)
        .where(and(eq(schema.databases.orgId, orgId), eq(schema.databases.serverId, serverId), eq(schema.databases.database, database), ne(schema.databases.status, "deprovisioned")));
      const runPw = managed ? decrypt(managed.dbPasswordEnc) : conn.adminPassword;
      const runUser = managed ? managed.dbUser : conn.adminUser;
      const runUrl = `postgres://${encodeURIComponent(runUser)}:${encodeURIComponent(runPw)}@${conn.host}:${conn.port}/${database}${conn.ssl === "disable" ? "" : "?sslmode=require"}`;
      const proc = spawn("psql", [runUrl, "-v", "ON_ERROR_STOP=1", "-X", "-q"]);
      running.set(id, proc);
      createReadStream(tmp).pipe(proc.stdin);
      proc.stdin.on("close", () => unlink(tmp).catch(() => {}));
      this.watchFileProc(id, proc, orgId, database, filename, createdBy, runPw, serverId);
      return { jobId: id, status: "running" };
    }

    const proc = spawn("pg_restore", ["--no-owner", "--no-privileges", `--dbname=${targetUrl}`]);
    running.set(id, proc);
    stream.pipe(proc.stdin);
    stream.on("error", () => proc.stdin.destroy());
    this.watchFileProc(id, proc, orgId, database, filename, createdBy, target.password, serverId);

    return { jobId: id, status: "running" };
  }

  /** Shared logging + completion handler for file-based import subprocesses. */
  private watchFileProc(
    id: string,
    proc: ChildProcessWithoutNullStreams,
    orgId: string,
    database: string,
    filename: string,
    createdBy: string | undefined,
    secret: string,
    serverId?: string,
  ) {
    let stderr = "";
    liveLog.set(id, "");
    const append = (d: Buffer) => {
      const s = d.toString().replaceAll(secret, "***");
      stderr += s;
      liveLog.set(id, (liveLog.get(id) ?? "").concat(s).slice(-8000));
    };
    proc.stderr.on("data", append);
    proc.stdout.on("data", append);

    proc.on("close", async (code) => {
      running.delete(id);
      const scrubbed = stderr.replaceAll(secret, "***").slice(-2000);
      const status = code === 0 ? "completed" : "failed";
      await db
        .update(schema.importJobs)
        .set({ status, error: code === 0 ? null : scrubbed || `exited ${code}`, finishedAt: new Date() })
        .where(eq(schema.importJobs.id, id));
      liveLog.set(id, liveLog.get(id)?.slice(-2000) ?? "");
      await this.audit
        .log(orgId, status === "completed" ? "import.completed" : "import.failed", database, {
          jobId: id,
          serverId,
          file: filename.slice(0, 120),
          ...(status === "failed" ? { error: scrubbed || `exited ${code}` } : {}),
        })
        .catch(() => {});
      await this.notifications.notify(orgId, {
        userId: createdBy,
        kind: status === "completed" ? "import.completed" : "import.failed",
        title: status === "completed" ? `Import into ${database} finished` : `Import into ${database} failed`,
        body: status === "failed" ? (scrubbed || `exited ${code}`).slice(0, 300) : `File: ${filename.slice(0, 120)}`,
        link: "/dashboard/imports",
      });
    });
  }

  async list(orgId: string, serverId?: string, database?: string) {
    const rows = await db.select().from(schema.importJobs).where(eq(schema.importJobs.orgId, orgId));
    return rows.filter((j) => (!serverId || j.serverId === serverId) && (!database || j.database === database));
  }

  async get(orgId: string, id: string) {
    const [j] = await db
      .select()
      .from(schema.importJobs)
      .where(and(eq(schema.importJobs.id, id), eq(schema.importJobs.orgId, orgId)));
    if (!j) throw new ApiError(404, "VALIDATION_ERROR", "job not found");
    return j;
  }

  async log(orgId: string, id: string) {
    const j = await this.get(orgId, id);
    const live = liveLog.get(id);
    return { log: live ?? j.error ?? "" };
  }

  async cancel(orgId: string, id: string) {
    const j = await this.get(orgId, id);
    if (j.status !== "running") return j;
    running.get(id)?.kill("SIGTERM");
    await db
      .update(schema.importJobs)
      .set({ status: "canceled", finishedAt: new Date() })
      .where(eq(schema.importJobs.id, id));
    return { ...j, status: "canceled" };
  }
}
