import { Injectable, OnModuleInit } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import type { Readable } from "node:stream";
import { and, eq } from "drizzle-orm";
import { ApiError } from "@nagadb/shared";
import { db, schema } from "../../registry/db.js";
import { decrypt } from "../../common/crypto.js";
import { engineFor } from "../../engine/index.js";
import { config } from "../../config.js";
import { AuditService } from "../audit/audit.service.js";
import { NotificationsService } from "../notifications/notifications.service.js";

const running = new Map<string, ReturnType<typeof spawn>>();
const liveLog = new Map<string, string>();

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

    const targetUrl = `postgres://${encodeURIComponent(conn.adminUser)}:${encodeURIComponent(conn.adminPassword)}@${conn.host}:${conn.port}/${database}${conn.ssl === "disable" ? "" : "?sslmode=require"}`;

    const dump = spawn("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", sourceUrl]);
    const restore = spawn("pg_restore", ["--no-owner", "--no-privileges", `--dbname=${targetUrl}`]);

    running.set(id, restore);
    dump.stdout.pipe(restore.stdin);

    let stderr = "";
    liveLog.set(id, "");
    const append = (d: Buffer) => {
      const s = d.toString().replaceAll(conn.adminPassword, "***");
      stderr += s;
      liveLog.set(id, (liveLog.get(id) ?? "").concat(s).slice(-8000));
    };
    dump.stderr.on("data", append);
    restore.stderr.on("data", append);
    dump.stderr.pipe(process.stderr);

    restore.on("close", async (code) => {
      running.delete(id);
      const scrubbed = stderr.replaceAll(conn.adminPassword, "***").slice(-2000);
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

    const targetUrl = `postgres://${encodeURIComponent(conn.adminUser)}:${encodeURIComponent(conn.adminPassword)}@${conn.host}:${conn.port}/${database}${conn.ssl === "disable" ? "" : "?sslmode=require"}`;

    const proc = isSql
      ? spawn("psql", [targetUrl, "-v", "ON_ERROR_STOP=1", "-q"])
      : spawn("pg_restore", ["--no-owner", "--no-privileges", `--dbname=${targetUrl}`]);

    running.set(id, proc);
    stream.pipe(proc.stdin);
    stream.on("error", () => proc.stdin.destroy());

    let stderr = "";
    liveLog.set(id, "");
    const append = (d: Buffer) => {
      const s = d.toString().replaceAll(conn.adminPassword, "***");
      stderr += s;
      liveLog.set(id, (liveLog.get(id) ?? "").concat(s).slice(-8000));
    };
    proc.stderr.on("data", append);
    proc.stdout.on("data", append);

    proc.on("close", async (code) => {
      running.delete(id);
      const scrubbed = stderr.replaceAll(conn.adminPassword, "***").slice(-2000);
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

    return { jobId: id, status: "running" };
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
