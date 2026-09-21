import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { ApiError } from "@nagadb/shared";
import { db, schema } from "../../registry/db.js";
import { decrypt } from "../../common/crypto.js";
import { engineFor } from "../../engine/index.js";
import { backupsDir, runPgDump } from "../databases/dump.js";
import { join } from "node:path";

const KINDS = ["vacuum", "analyze", "vacuum_analyze", "backup"] as const;
type JobKind = (typeof KINDS)[number];
const TICK_MS = 30_000;

@Injectable()
export class JobsService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private ticking = false;

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async list(orgId: string, serverId: string, database: string) {
    return db
      .select()
      .from(schema.jobs)
      .where(
        and(
          eq(schema.jobs.orgId, orgId),
          eq(schema.jobs.serverId, serverId),
          eq(schema.jobs.database, database),
        ),
      );
  }

  async create(
    orgId: string,
    serverId: string,
    database: string,
    input: { kind?: unknown; intervalMin?: unknown; enabled?: unknown },
  ) {
    const kind = String(input.kind ?? "");
    if (!KINDS.includes(kind as JobKind))
      throw new ApiError(422, "VALIDATION_ERROR", "kind must be vacuum, analyze, vacuum_analyze, or backup");
    const intervalMin = Math.floor(Number(input.intervalMin));
    if (!Number.isFinite(intervalMin) || intervalMin < 1 || intervalMin > 10080)
      throw new ApiError(422, "VALIDATION_ERROR", "intervalMin must be between 1 and 10080");
    const [s] = await db.select().from(schema.servers).where(eq(schema.servers.id, serverId));
    if (!s) throw new ApiError(404, "VALIDATION_ERROR", "server not found");
    if (kind === "backup" && s.engine !== "postgres")
      throw new ApiError(422, "VALIDATION_ERROR", "backup jobs are postgres only");
    const [j] = await db
      .insert(schema.jobs)
      .values({
        id: randomUUID(),
        orgId,
        serverId,
        database,
        kind,
        intervalMin,
        enabled: input.enabled !== false,
        createdAt: new Date(),
      })
      .returning();
    return j;
  }

  async remove(orgId: string, serverId: string, database: string, jobId: string) {
    const [j] = await db
      .delete(schema.jobs)
      .where(
        and(
          eq(schema.jobs.id, jobId),
          eq(schema.jobs.orgId, orgId),
          eq(schema.jobs.serverId, serverId),
          eq(schema.jobs.database, database),
        ),
      )
      .returning();
    if (!j) throw new ApiError(404, "VALIDATION_ERROR", "job not found");
    return j;
  }

  private async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const jobs = await db.select().from(schema.jobs).where(eq(schema.jobs.enabled, true));
      const now = Date.now();
      for (const j of jobs) {
        if (j.lastRunAt && now - j.lastRunAt.getTime() < j.intervalMin * 60_000) continue;
        await this.run(j).catch(() => {});
        await db
          .update(schema.jobs)
          .set({ lastRunAt: new Date() })
          .where(eq(schema.jobs.id, j.id))
          .catch(() => {});
      }
    } catch {
      // never throw from the scheduler
    } finally {
      this.ticking = false;
    }
  }

  private async run(j: typeof schema.jobs.$inferSelect) {
    const [s] = await db.select().from(schema.servers).where(eq(schema.servers.id, j.serverId));
    if (!s) return;
    if (j.kind === "backup") {
      if (s.engine !== "postgres") return;
      const [t] = await db
        .select()
        .from(schema.databases)
        .where(and(eq(schema.databases.serverId, j.serverId), eq(schema.databases.database, j.database)));
      const file = `${t?.key ?? j.database}-${Date.now()}.dump`;
      await runPgDump(s, j.database, join(backupsDir(), file));
      return;
    }
    if (s.readOnly) return;
    const conn = {
      host: s.host,
      port: s.port,
      adminUser: s.adminUser,
      adminPassword: decrypt(s.adminPasswordEnc),
      ssl: s.ssl,
    };
    await engineFor(s.engine).vacuumAnalyze(conn, j.database);
  }
}
