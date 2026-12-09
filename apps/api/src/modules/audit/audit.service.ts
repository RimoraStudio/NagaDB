import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import { db, schema } from "../../registry/db.js";
import { config } from "../../config.js";
import { AuthService } from "../auth/auth.service.js";
import { SchedulerService } from "../scheduler/scheduler.service.js";

@Injectable()
export class AuditService {
  constructor(
    private auth: AuthService,
    scheduler: SchedulerService,
  ) {
    scheduler.register({
      name: "audit-retention",
      intervalMs: 6 * 3600_000,
      immediate: true,
      run: () => Promise.all([this.enforceRetention(), this.auth.pruneExpired()]),
    });
  }

  async log(orgId: string | null, action: string, target: string, detail?: unknown, actor?: string) {
    await db.insert(schema.auditLogs).values({
      id: randomUUID(),
      orgId: orgId ?? "anonymous",
      actor: actor ?? "anonymous",
      action,
      target,
      detailJson: detail ? JSON.stringify(detail) : null,
      createdAt: new Date(),
    });
  }

  async list(orgId: string, filter: { action?: string; target?: string; actor?: string; limit?: number; offset?: number }) {
    const conds = [eq(schema.auditLogs.orgId, orgId)];
    if (filter.action) conds.push(eq(schema.auditLogs.action, filter.action));
    if (filter.target) conds.push(eq(schema.auditLogs.target, filter.target));
    if (filter.actor) conds.push(eq(schema.auditLogs.actor, filter.actor));
    const where = and(...conds);
    const [rows, [{ n }]] = await Promise.all([
      db
        .select()
        .from(schema.auditLogs)
        .where(where)
        .orderBy(desc(schema.auditLogs.createdAt))
        .limit(Math.min(filter.limit ?? 100, 500))
        .offset(filter.offset ?? 0),
      db.select({ n: sql<number>`count(*)` }).from(schema.auditLogs).where(where),
    ]);
    return { rows, total: Number(n) };
  }

  async enforceRetention() {
    const cutoff = new Date(Date.now() - config.auditRetentionDays * 86400_000);
    await db.delete(schema.auditLogs).where(lt(schema.auditLogs.createdAt, cutoff));
  }
}
