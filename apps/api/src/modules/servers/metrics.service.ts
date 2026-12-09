import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { and, asc, eq, gte, lt, ne, not, isNull } from "drizzle-orm";
import { db, schema } from "../../registry/db.js";
import { decrypt } from "../../common/crypto.js";
import { engineFor } from "../../engine/index.js";
import { mongoOptionsFrom } from "../../engine/connection-options.js";
import { type Plan } from "@nagadb/shared";
import { planLimits } from "../plans/plan.service.js";
import { SchedulerService } from "../scheduler/scheduler.service.js";

const SAMPLE_MS = 60_000;
const RETENTION_MS = 7 * 24 * 3600_000;
const DAY_MS = 24 * 3600_000;
const INF = Number.MAX_SAFE_INTEGER;

@Injectable()
export class MetricsService {
  private tick = 0;
  private lastJanitorDay = "";

  constructor(scheduler: SchedulerService) {
    scheduler.register({ name: "metrics-sample", intervalMs: SAMPLE_MS, immediate: true, run: () => this.sample() });
    scheduler.register({ name: "metrics-janitor", intervalMs: DAY_MS, immediate: true, run: () => this.janitor() });
  }

  private async sample() {
    const now = new Date();
    if (++this.tick % 60 === 0 && now.toISOString().slice(0, 10) !== this.lastJanitorDay)
      void this.janitor();
    const sampleDbs = this.tick % 5 === 0;
    const servers = await db.select().from(schema.servers).where(ne(schema.servers.status, "removed"));
    for (const s of servers) {
      try {
        const info = await engineFor(s.engine).serverInfo({
          host: s.host,
          port: s.port,
          adminUser: s.adminUser,
          adminPassword: decrypt(s.adminPasswordEnc),
          ssl: s.ssl,
          mongoOptions: mongoOptionsFrom(s.engineOptions),
        });
        await db.insert(schema.serverMetrics).values({
          id: randomUUID(),
          serverId: s.id,
          connections: info.activeConnections,
          commits: info.xacts.committed,
          cpuTotal: info.host?.cpuTotal ?? null,
          cpuIdle: info.host?.cpuIdle ?? null,
          memTotalKb: info.host?.memTotalKb ?? null,
          memAvailKb: info.host?.memAvailKb ?? null,
          createdAt: new Date(),
        });
        if (sampleDbs) {
          try {
            const conn = {
              host: s.host,
              port: s.port,
              adminUser: s.adminUser,
              adminPassword: decrypt(s.adminPasswordEnc),
              ssl: s.ssl,
              mongoOptions: mongoOptionsFrom(s.engineOptions),
            };
            const dbs = await engineFor(s.engine).dbStats(conn);
            if (dbs.length) {
              const now = new Date();
              await db.insert(schema.dbMetrics).values(
                dbs.map((d) => ({
                  id: randomUUID(),
                  serverId: s.id,
                  datname: d.name,
                  connections: d.connections,
                  commits: d.commits,
                  sizeBytes: d.sizeBytes,
                  createdAt: now,
                })),
              );
            }
          } catch {}
        }
      } catch {}
    }
    await db
      .delete(schema.serverMetrics)
      .where(lt(schema.serverMetrics.createdAt, new Date(Date.now() - RETENTION_MS)))
      .catch(() => {});
    await db
      .delete(schema.dbMetrics)
      .where(lt(schema.dbMetrics.createdAt, new Date(Date.now() - RETENTION_MS)))
      .catch(() => {});
  }

  private async janitor() {
    const now = Date.now();
    this.lastJanitorDay = new Date().toISOString().slice(0, 10);
    const run = (p: Promise<unknown>) => p.catch(() => {});
    const tasks: Promise<unknown>[] = [
      run(db.delete(schema.sessions).where(lt(schema.sessions.expiresAt, new Date(now)))),
      run(db.delete(schema.sqlHistory).where(lt(schema.sqlHistory.createdAt, new Date(now - 30 * DAY_MS)))),
      run(
        db
          .delete(schema.notifications)
          .where(and(not(isNull(schema.notifications.readAt)), lt(schema.notifications.createdAt, new Date(now - 30 * DAY_MS)))),
      ),
    ];
    const orgs = await db.select().from(schema.orgs).catch(() => [] as (typeof schema.orgs.$inferSelect)[]);
    for (const o of orgs) {
      const days = (await planLimits((o.plan as Plan) ?? "free")).auditRetentionDays ?? 7;
      if (days >= INF) continue;
      tasks.push(
        run(db.delete(schema.auditLogs).where(and(eq(schema.auditLogs.orgId, o.id), lt(schema.auditLogs.createdAt, new Date(now - days * DAY_MS))))),
      );
    }
    await Promise.all(tasks);
  }

  async history(serverId: string, sinceMs = RETENTION_MS) {
    return db
      .select()
      .from(schema.serverMetrics)
      .where(
        and(eq(schema.serverMetrics.serverId, serverId), gte(schema.serverMetrics.createdAt, new Date(Date.now() - sinceMs))),
      )
      .orderBy(asc(schema.serverMetrics.createdAt));
  }

  async heatmap(serverId: string) {
    const rows = await this.history(serverId);
    const buckets = new Map<string, { conns: number; commitsDelta: number; n: number }>();
    let prev: (typeof rows)[number] | undefined;
    for (const r of rows) {
      const d = new Date(r.createdAt);
      const k = `${d.getDay()}:${d.getHours()}`;
      const b = buckets.get(k) ?? { conns: 0, commitsDelta: 0, n: 0 };
      b.conns += r.connections ?? 0;
      if (prev && r.commits !== null && prev.commits !== null && r.commits >= prev.commits)
        b.commitsDelta += r.commits - prev.commits;
      b.n += 1;
      buckets.set(k, b);
      prev = r;
    }
    return [...buckets.entries()].map(([k, v]) => {
      const [dow, hour] = k.split(":").map(Number);
      return { dow, hour, avgConns: v.conns / v.n, commitsDelta: v.commitsDelta, samples: v.n };
    });
  }

  async dbHistory(serverId: string, datname: string, sinceMs = RETENTION_MS) {
    return db
      .select()
      .from(schema.dbMetrics)
      .where(
        and(
          eq(schema.dbMetrics.serverId, serverId),
          eq(schema.dbMetrics.datname, datname),
          gte(schema.dbMetrics.createdAt, new Date(Date.now() - sinceMs)),
        ),
      )
      .orderBy(asc(schema.dbMetrics.createdAt));
  }

  async dbHeatmap(serverId: string, datname: string) {
    const rows = await this.dbHistory(serverId, datname);
    const buckets = new Map<number, { conns: number; commitsDelta: number; n: number }>();
    let prev: (typeof rows)[number] | undefined;
    for (const r of rows) {
      const hour = new Date(r.createdAt).getHours();
      const b = buckets.get(hour) ?? { conns: 0, commitsDelta: 0, n: 0 };
      b.conns += r.connections ?? 0;
      if (prev && r.commits !== null && prev.commits !== null && r.commits >= prev.commits)
        b.commitsDelta += r.commits - prev.commits;
      b.n += 1;
      buckets.set(hour, b);
      prev = r;
    }
    return [...buckets.entries()].map(([hour, v]) => ({
      hour,
      avgConns: v.conns / v.n,
      commitsDelta: v.commitsDelta,
      samples: v.n,
    }));
  }
}
