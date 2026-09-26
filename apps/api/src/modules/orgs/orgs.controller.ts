import { Body, Controller, Get, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { ApiError, createOrgSchema, PLAN_LIMITS, PLAN_PRICES, type Plan } from "@nagadb/shared";
import { db, schema } from "../../registry/db.js";
import { hashPassword } from "../../common/crypto.js";
import { PlanService, planLimits } from "../plans/plan.service.js";
import { BillingService } from "../billing/billing.service.js";
import { Public } from "../auth/public.decorator.js";
import { RequireScope } from "../auth/scopes.decorator.js";

const MAX_ORGS_PER_ACCOUNT = 5;

@Controller("v1")
export class OrgsController {
  constructor(
    private plans: PlanService,
    private billingSvc: BillingService,
  ) {}

  /** signup — public, or create-another-org for a logged-in user (same email + password reused) */
  @Post("orgs")
  @Public()
  async signup(@Req() req: Request, @Body() body: unknown) {
    const [reg] = await db.select().from(schema.settings).where(eq(schema.settings.key, "registration_open"));
    if (reg?.value === "0") throw new ApiError(403, "REGISTRATION_CLOSED", "registration is closed");
    let invite: typeof schema.invites.$inferSelect | undefined;
    if (reg?.value === "invite" && req.caller?.kind !== "user") {
      const token = z.string().optional().parse((body as any)?.invite);
      if (!token) throw new ApiError(403, "INVITE_REQUIRED", "registration is invite-only");
      [invite] = await db.select().from(schema.invites).where(eq(schema.invites.token, token));
      if (!invite || invite.usedAt || (invite.expiresAt && invite.expiresAt < new Date()))
        throw new ApiError(403, "INVALID_INVITE", "invite is invalid, used, or expired");
    }
    let name: string, slugIn: string | undefined, email: string, passwordHash: string;
    if (req.caller?.kind === "user") {
      const input = createOrgSchema.pick({ name: true, slug: true }).parse(body);
      name = input.name;
      slugIn = input.slug;
      const [me] = await db.select().from(schema.users).where(eq(schema.users.id, req.caller.id));
      if (!me) throw new ApiError(401, "UNAUTHORIZED", "user not found");
      const memberships = await db.select().from(schema.users).where(eq(schema.users.email, me.email));
      if (memberships.length >= MAX_ORGS_PER_ACCOUNT)
        throw new ApiError(403, "FORBIDDEN", `account limit reached: ${MAX_ORGS_PER_ACCOUNT} organizations`);
      email = me.email;
      passwordHash = me.passwordHash;
    } else {
      const input = createOrgSchema.parse(body);
      name = input.name;
      slugIn = input.slug;
      email = input.adminEmail;
      passwordHash = hashPassword(input.adminPassword);
    }
    const slug = slugIn ?? name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const [existing] = await db.select().from(schema.orgs).where(eq(schema.orgs.slug, slug));
    if (existing) throw new ApiError(409, "VALIDATION_ERROR", "org slug taken");

    const [dp] = await db.select().from(schema.settings).where(eq(schema.settings.key, "default_plan"));
    const defaultPlan = dp?.value && dp.value in PLAN_LIMITS ? dp.value : "free";
    const trialEnds = new Date(Date.now() + 14 * 86400_000);
    const [org] = await db
      .insert(schema.orgs)
      .values({ id: randomUUID(), name, slug, plan: defaultPlan, trialEndsAt: trialEnds, createdAt: new Date() })
      .returning();
    if (invite) await db.update(schema.invites).set({ usedAt: new Date() }).where(eq(schema.invites.id, invite.id));
    // first registered user becomes the platform admin (when no env admin was seeded)
    const [anyAdmin] = await db.select().from(schema.users).where(eq(schema.users.isAdmin, true)).limit(1);
    const [user] = await db
      .insert(schema.users)
      .values({ id: randomUUID(), orgId: org.id, email, passwordHash, role: "owner", isAdmin: !anyAdmin, createdAt: new Date() })
      .returning();
    return { org: { id: org.id, name: org.name, slug: org.slug, plan: org.plan, trialEndsAt: org.trialEndsAt }, user: { id: user.id, email: user.email, role: user.role } };
  }

  @Get("org")
  async current(@Req() req: Request) {
    const [org] = await db.select().from(schema.orgs).where(eq(schema.orgs.id, req.caller!.orgId));
    if (!org) throw new ApiError(404, "VALIDATION_ERROR", "org not found");
    const usage = await this.plans.usage(org.id);
    const { effectivePlan, trialing, limits } = await this.plans.limits(org.id);
    return {
      org: { id: org.id, name: org.name, slug: org.slug, plan: org.plan, effectivePlan, trialing, trialEndsAt: org.trialEndsAt },
      usage,
      limits,
    };
  }

  @Get("billing")
  @RequireScope("billing:read")
  async billing(@Req() req: Request) {
    const [org] = await db.select().from(schema.orgs).where(eq(schema.orgs.id, req.caller!.orgId));
    if (!org) throw new ApiError(404, "VALIDATION_ERROR", "org not found");
    const usage = await this.plans.usage(org.id);
    const { effectivePlan, trialing, limits } = await this.plans.limits(org.id);
    const [lastPayment] = await db
      .select({ until: schema.payments.periodEndsAt })
      .from(schema.payments)
      .where(and(eq(schema.payments.orgId, org.id), eq(schema.payments.status, "paid")))
      .orderBy(desc(schema.payments.periodEndsAt))
      .limit(1);
    return {
      plan: org.plan,
      effectivePlan,
      trialing,
      price: PLAN_PRICES[effectivePlan],
      trialEndsAt: org.trialEndsAt,
      paidUntil: lastPayment?.until ?? null,
      pendingCheckout: await this.billingSvc.pendingCheckout(org.id),
      stripeConnected: !!org.stripeCustomerId,
      stripeSubscription: !!org.stripeSubscriptionId,
      createdAt: org.createdAt,
      features: limits.features,
      maxConcurrentImports: limits.maxConcurrentImports,
      auditRetentionDays: limits.auditRetentionDays,
      usage: {
        servers: { used: usage.servers, max: limits.maxServers },
        databases: { used: usage.databases, max: limits.maxDatabases },
        seats: { used: usage.seats, max: limits.maxSeats },
        apiClients: { used: usage.apiClients, max: limits.maxApiClients },
        importsThisMonth: { used: usage.importsThisMonth, max: limits.maxImportsPerMonth },
      },
      plans: await Promise.all(
        (["free", "team", "business", "enterprise"] as const).map(async (p) => ({
          id: p,
          price: PLAN_PRICES[p],
          limits: await planLimits(p),
        })),
      ),
    };
  }

  @Get("org/usage")
  async usage(@Req() req: Request) {
    const { org, limits } = await this.plans.limits(req.caller!.orgId);
    const usage = await this.plans.usage(org.id);
    return {
      servers: { used: usage.servers, max: limits.maxServers },
      databases: { used: usage.databases, max: limits.maxDatabases },
      seats: { used: usage.seats, max: limits.maxSeats },
      apiClients: { used: usage.apiClients, max: limits.maxApiClients },
      importsThisMonth: { used: usage.importsThisMonth, max: limits.maxImportsPerMonth },
    };
  }
}
