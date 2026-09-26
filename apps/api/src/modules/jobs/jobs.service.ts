import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { ApiError } from "@nagadb/shared";
import { db, schema } from "../../registry/db.js";
import { decrypt } from "../../common/crypto.js";
import { engineFor } from "../../engine/index.js";
import { performBackup, scrubSecrets } from "../databases/dump.js";
import { NotificationsService } from "../notifications/notifications.service.js";

const KINDS = ["vacuum", "analyze", "vacuum_analyze", "backup"] as const;
type JobKind = (typeof KINDS)[number];
const TICK_MS = 30_000;

@Injectable()
export class JobsService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private ticking = false;

  constructor(private notifications: NotificationsService) {}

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

  private static intIn(v: unknown, min: number, max: number) {
    const n = Math.floor(Number(v));
    return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
  }

  async create(
    orgId: string,
    serverId: string,
    database: string,
    input: { kind?: unknown; intervalMin?: unknown; enabled?: unknown; keepLast?: unknown; retentionDays?: unknown },
  ) {
    const kind = String(input.kind ?? "");
    if (!KINDS.includes(kind as JobKind))
      throw new ApiError(422, "VALIDATION_ERROR", "kind must be vacuum, analyze, vacuum_analyze, or backup");
    const intervalMin = Math.floor(Number(input.intervalMin));
    if (!Number.isFinite(intervalMin) || intervalMin < 1 || intervalMin > 10080)
      throw new ApiError(422, "VALIDATION_ERROR", "intervalMin must be between 1 and 10080");
    let keepLast: number | undefined;
    let retentionDays: number | undefined;
    if (input.keepLast !== undefined) {
      keepLast = JobsService.intIn(input.keepLast, 1, 200);
      if (keepLast === undefined) throw new ApiError(422, "VALIDATION_ERROR", "keepLast must be between 1 and 200");
    }
    if (input.retentionDays !== undefined) {
      retentionDays = JobsService.intIn(input.retentionDays, 1, 3650);
      if (retentionDays === undefined) throw new ApiError(422, "VALIDATION_ERROR", "retentionDays must be between 1 and 3650");
    }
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
        ...(keepLast !== undefined ? { keepLast } : {}),
        ...(retentionDays !== undefined ? { retentionDays } : {}),
        createdAt: new Date(),
      })
      .returning();
    return j;
  }

  async update(
    orgId: string,
    serverId: string,
    database: string,
    jobId: string,
    input: { intervalMin?: unknown; enabled?: unknown; keepLast?: unknown; retentionDays?: unknown },
  ) {
    const [j] = await db
      .select()
      .from(schema.jobs)
      .where(
        and(
          eq(schema.jobs.id, jobId),
          eq(schema.jobs.orgId, orgId),
          eq(schema.jobs.serverId, serverId),
          eq(schema.jobs.database, database),
        ),
      );
    if (!j) throw new ApiError(404, "VALIDATION_ERROR", "job not found");
    const patch: Partial<typeof schema.jobs.$inferInsert> = {};
    if (input.intervalMin !== undefined) {
      const intervalMin = JobsService.intIn(input.intervalMin, 1, 10080);
      if (intervalMin === undefined) throw new ApiError(422, "VALIDATION_ERROR", "intervalMin must be between 1 and 10080");
      patch.intervalMin = intervalMin;
    }
    if (input.enabled !== undefined) {
      if (typeof input.enabled !== "boolean") throw new ApiError(422, "VALIDATION_ERROR", "enabled must be a boolean");
      patch.enabled = input.enabled;
    }
    if (input.keepLast !== undefined) {
      const keepLast = JobsService.intIn(input.keepLast, 1, 200);
      if (keepLast === undefined) throw new ApiError(422, "VALIDATION_ERROR", "keepLast must be between 1 and 200");
      patch.keepLast = keepLast;
    }
    if (input.retentionDays !== undefined) {
      const retentionDays = JobsService.intIn(input.retentionDays, 1, 3650);
      if (retentionDays === undefined) throw new ApiError(422, "VALIDATION_ERROR", "retentionDays must be between 1 and 3650");
      patch.retentionDays = retentionDays;
    }
    if (Object.keys(patch).length)
      await db.update(schema.jobs).set(patch).where(eq(schema.jobs.id, j.id));
    return { ...j, ...patch };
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
        let lastStatus = "ok";
        let lastError: string | null = null;
        try {
          lastError = (await this.run(j)) ?? null;
        } catch (e) {
          lastStatus = "failed";
          lastError = e instanceof ApiError ? e.message : "job failed";
        }
        await db
          .update(schema.jobs)
          .set({ lastRunAt: new Date(), lastStatus, lastError })
          .where(eq(schema.jobs.id, j.id))
          .catch(() => {});
        if (j.kind === "backup" && (lastStatus === "failed" || lastError)) {
          const [t] = await db
            .select()
            .from(schema.databases)
            .where(and(eq(schema.databases.serverId, j.serverId), eq(schema.databases.database, j.database)));
          await this.notifications.notify(j.orgId, {
            kind: "backup",
            title:
              lastStatus === "failed" ? `Backup failed: ${t?.key ?? j.database}` : `Backup offload failed: ${t?.key ?? j.database}`,
            body: lastError?.slice(0, 300),
            link: t ? `/dashboard/databases/${t.key}?tab=backups` : undefined,
          });
        }
      }
    } catch {
      // never throw from the scheduler
    } finally {
      this.ticking = false;
    }
  }

  /** Returns a non-fatal warning note (e.g. offload failure) or null. */
  private async run(j: typeof schema.jobs.$inferSelect): Promise<string | null> {
    const [s] = await db.select().from(schema.servers).where(eq(schema.servers.id, j.serverId));
    if (!s) return null;
    if (j.kind === "backup") {
      if (s.engine !== "postgres") return null;
      const [t] = await db
        .select()
        .from(schema.databases)
        .where(and(eq(schema.databases.serverId, j.serverId), eq(schema.databases.database, j.database)));
      const r = await performBackup({
        orgId: j.orgId,
        server: s,
        database: j.database,
        key: t?.key ?? j.database,
        jobId: j.id,
        keepLast: j.keepLast,
        retentionDays: j.retentionDays,
      });
      return r.offloadError ? `offload failed: ${r.offloadError}` : null;
    }
    if (s.readOnly) return null;
    const conn = {
      host: s.host,
      port: s.port,
      adminUser: s.adminUser,
      adminPassword: decrypt(s.adminPasswordEnc),
      ssl: s.ssl,
    };
    try {
      await engineFor(s.engine).vacuumAnalyze(conn, j.database);
    } catch (e) {
      throw new ApiError(500, "INTERNAL", scrubSecrets(e instanceof Error ? e.message : String(e), conn.adminPassword));
    }
    return null;
  }
}
