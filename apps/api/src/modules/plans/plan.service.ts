import { Injectable } from "@nestjs/common";
import { and, count, eq, isNull, ne } from "drizzle-orm";
import { ApiError, PLAN_LIMITS, type Plan, type PlanLimits } from "@nagadb/shared";
import { db, schema } from "../../registry/db.js";
import { isCommunity } from "../../common/edition.js";

type Resource = "servers" | "databases" | "seats" | "apiClients" | "imports";

/** shared defaults merged with admin overrides from plan_limits */
export async function planLimits(plan: Plan): Promise<PlanLimits> {
  const base = PLAN_LIMITS[plan];
  const [row] = await db.select().from(schema.planLimits).where(eq(schema.planLimits.plan, plan));
  if (!row) return base;
  try {
    const over = JSON.parse(row.limitsJson) as Partial<PlanLimits>;
    return { ...base, ...over, features: { ...base.features, ...(over.features ?? {}) } };
  } catch {
    return base;
  }
}

@Injectable()
export class PlanService {
  async limits(orgId: string) {
    const [org] = await db.select().from(schema.orgs).where(eq(schema.orgs.id, orgId));
    if (!org) throw new ApiError(500, "INTERNAL", "org not found");
    const trialing = !!org.trialEndsAt && org.trialEndsAt > new Date() && org.plan === "free";
    const effectivePlan = (trialing ? "business" : org.plan) as Plan;
    return { org, effectivePlan, trialing, limits: await planLimits(effectivePlan) };
  }

  async usage(orgId: string) {
    const [sv] = await db.select({ n: count() }).from(schema.servers).where(eq(schema.servers.orgId, orgId));
    const [tn] = await db
      .select({ n: count() })
      .from(schema.databases)
      .where(and(eq(schema.databases.orgId, orgId), ne(schema.databases.status, "deprovisioned")));
    const [st] = await db
      .select({ n: count() })
      .from(schema.users)
      .where(and(eq(schema.users.orgId, orgId), isNull(schema.users.disabledAt)));
    const [ac] = await db
      .select({ n: count() })
      .from(schema.apiClients)
      .where(and(eq(schema.apiClients.orgId, orgId), isNull(schema.apiClients.revokedAt)));
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const imports = await db
      .select()
      .from(schema.importJobs)
      .where(eq(schema.importJobs.orgId, orgId));
    const importsThisMonth = imports.filter((j) => j.createdAt >= monthStart).length;
    return { servers: sv.n, databases: tn.n, seats: st.n, apiClients: ac.n, importsThisMonth };
  }

  async assertCan(orgId: string, resource: Resource) {
    if (isCommunity) return;
    const { limits } = await this.limits(orgId);
    const u = await this.usage(orgId);
    const map: Record<Resource, [number, number, string]> = {
      servers: [u.servers, limits.maxServers, "servers"],
      databases: [u.databases, limits.maxDatabases, "databases"],
      seats: [u.seats, limits.maxSeats, "seats"],
      apiClients: [u.apiClients, limits.maxApiClients, "api clients"],
      imports: [u.importsThisMonth, limits.maxImportsPerMonth, "imports this month"],
    };
    const [used, max, label] = map[resource];
    if (used >= max) throw new ApiError(402, "PLAN_LIMIT", `plan limit reached: ${label} (${used}/${max})`);
  }
}
