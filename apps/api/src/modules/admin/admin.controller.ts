import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import { and, count, desc, eq, gt, isNull, like, or } from "drizzle-orm";
import { randomBytes, randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";
import { ApiError, PLANS, PLAN_PRICES, scopeAllows, type Plan, type PlanLimits } from "@nagadb/shared";
import { planLimits } from "../plans/plan.service.js";
import { db, schema } from "../../registry/db.js";
import { hashPassword } from "../../common/crypto.js";
import { config } from "../../config.js";
import { AuditService } from "../audit/audit.service.js";
import { ServersService } from "../servers/servers.service.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { RequireScope } from "../auth/scopes.decorator.js";
import { activatePayment, paymentStatus } from "../billing/billing.service.js";
import { Public } from "../auth/public.decorator.js";
import { EDITION } from "../../common/edition.js";
import { APP_VERSION } from "../../common/version.js";
import { parseChangelog } from "./changelog.js";

const startedAt = Date.now();
const UPDATE_CHECK_URL = "https://api.github.com/repos/RimoraStudio/nagadb-communities/releases/latest";
let releaseCheck: { value: { version: string; url: string } | null; expiresAt: number } | undefined;
let releaseCheckPending: Promise<{ version: string; url: string } | null> | undefined;
let changelogContent: Promise<string> | undefined;

async function currentChangelog(version: string) {
  changelogContent ??= (async () => {
    for (const path of [resolve(process.cwd(), "CHANGELOG.md"), resolve(process.cwd(), "../../CHANGELOG.md")]) {
      try {
        return await readFile(path, "utf8");
      } catch {}
    }
    return "";
  })();

  const markdown = await changelogContent;
  return parseChangelog(markdown, version);
}

async function latestCommunityRelease() {
  if (process.env.NAGADB_UPDATE_CHECK === "0") return null;
  if (releaseCheck && releaseCheck.expiresAt > Date.now()) return releaseCheck.value;
  if (releaseCheckPending) return releaseCheckPending;

  releaseCheckPending = (async () => {
    let value: { version: string; url: string } | null = null;
    let cacheMs = 5 * 60_000;
    try {
      const response = await fetch(UPDATE_CHECK_URL, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "NagaDB-update-check" },
        signal: AbortSignal.timeout(3000),
      });
      if (response.ok) {
        const release = (await response.json()) as { tag_name?: unknown; html_url?: unknown };
        if (typeof release.tag_name === "string" && typeof release.html_url === "string") {
          value = { version: release.tag_name.replace(/^v/, ""), url: release.html_url };
          cacheMs = 60 * 60_000;
        }
      }
    } catch {
      // Update checks are best-effort; an unavailable release service must not affect the app.
    }
    releaseCheck = { value, expiresAt: Date.now() + cacheMs };
    return value;
  })();

  try {
    return await releaseCheckPending;
  } finally {
    releaseCheckPending = undefined;
  }
}

function requireAdmin(req: Request) {
  if (!req.caller?.isAdmin) throw new ApiError(403, "FORBIDDEN", "platform admin required");
}

async function getSetting(key: string) {
  const [row] = await db.select().from(schema.settings).where(eq(schema.settings.key, key));
  return row?.value;
}

async function maintenanceState() {
  const [mode, message] = await Promise.all([getSetting("maintenance_mode"), getSetting("maintenance_message")]);
  return { enabled: mode === "1", message: message ?? "" };
}

const upsertSetting = (key: string, value: string) =>
  db.insert(schema.settings).values({ key, value }).onConflictDoUpdate({ target: schema.settings.key, set: { value } });

@Controller("v1")
export class AdminController {
  constructor(
    private audit: AuditService,
    private servers: ServersService,
    private notifications: NotificationsService,
  ) {}

  @Get("health")
  @Public()
  health() {
    return { ok: true, version: APP_VERSION, uptime: Math.floor((Date.now() - startedAt) / 1000) };
  }

  @Get("meta")
  @Public()
  async meta() {
    const reg = await getSetting("registration_open");
    const version = APP_VERSION;
    return {
      edition: EDITION,
      version,
      changelog: await currentChangelog(version),
      latestRelease: EDITION === "community" ? await latestCommunityRelease() : null,
      maintenance: await maintenanceState(),
      registration: reg === "invite" ? "invite" : reg === "0" ? "closed" : "open",
    };
  }

  @Get("audit-logs")
  @RequireScope("audit:read")
  auditLogs(
    @Req() req: Request,
    @Query("action") action?: string,
    @Query("target") target?: string,
    @Query("actor") actor?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ) {
    return this.audit.list(req.caller!.orgId, {
      action,
      target,
      actor,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get("metrics")
  async metrics(@Req() req: Request) {
    const servers = await this.servers.list(req.caller!.orgId);
    const visibleIds = servers
      .filter((server) => scopeAllows(req.caller!.scopes, "servers:read", { serverId: server.id }))
      .map((server) => server.id);
    return this.servers.metrics(req.caller!.orgId, visibleIds);
  }

  /* ---- platform admin (instance-level, is_admin users only) ---- */

  @Get("admin/overview")
  async overview(@Req() req: Request) {
    requireAdmin(req);
    const [[o], [u], [s], [d], [reg], [dp]] = await Promise.all([
      db.select({ n: count() }).from(schema.orgs),
      db.select({ n: count() }).from(schema.users),
      db.select({ n: count() }).from(schema.servers),
      db.select({ n: count() }).from(schema.databases),
      db.select().from(schema.settings).where(eq(schema.settings.key, "registration_open")),
      db.select().from(schema.settings).where(eq(schema.settings.key, "default_plan")),
    ]);
    await this.audit.log(req.caller!.orgId, "admin.overview", "platform", undefined, `user:${req.caller!.id}`);
    return {
      orgs: o.n,
      users: u.n,
      servers: s.n,
      databases: d.n,
      registrationOpen: reg?.value !== "0",
      registrationMode: reg?.value === "invite" ? "invite" : reg?.value === "0" ? "closed" : "open",
      defaultPlan: dp?.value ?? "free",
      maintenance: await maintenanceState(),
    };
  }

  @Get("admin/orgs")
  async adminOrgs(@Req() req: Request) {
    requireAdmin(req);
    const orgs = await db.select().from(schema.orgs);
    const members = await db
      .select({ orgId: schema.users.orgId, n: count() })
      .from(schema.users)
      .where(isNull(schema.users.disabledAt))
      .groupBy(schema.users.orgId);
    const servers = await db.select({ orgId: schema.servers.orgId, n: count() }).from(schema.servers).groupBy(schema.servers.orgId);
    const dbs = await db
      .select({ orgId: schema.databases.orgId, n: count() })
      .from(schema.databases)
      .groupBy(schema.databases.orgId);
    const pick = (rows: { orgId: string; n: number }[], id: string) => rows.find((r) => r.orgId === id)?.n ?? 0;
    await this.audit.log(req.caller!.orgId, "admin.orgs", "platform", undefined, `user:${req.caller!.id}`);
    return orgs.map((o) => ({
      id: o.id,
      name: o.name,
      slug: o.slug,
      plan: o.plan,
      trialEndsAt: o.trialEndsAt,
      members: pick(members, o.id),
      servers: pick(servers, o.id),
      databases: pick(dbs, o.id),
      createdAt: o.createdAt,
    }));
  }

  @Get("admin/users")
  async adminUsers(@Req() req: Request) {
    requireAdmin(req);
    const users = await db.select().from(schema.users);
    const orgs = await db.select().from(schema.orgs);
    const orgName = new Map(orgs.map((o) => [o.id, o.name]));
    const orgCount = new Map<string, number>();
    for (const u of users) orgCount.set(u.email, (orgCount.get(u.email) ?? 0) + 1);
    await this.audit.log(req.caller!.orgId, "admin.users", "platform", undefined, `user:${req.caller!.id}`);
    return users.map((u) => ({
      id: u.id,
      email: u.email,
      orgId: u.orgId,
      orgName: orgName.get(u.orgId) ?? u.orgId,
      orgs: orgCount.get(u.email) ?? 1,
      role: u.role,
      isAdmin: u.isAdmin,
      createdAt: u.createdAt,
      disabledAt: u.disabledAt,
    }));
  }

  @Patch("admin/settings")
  async updateSettings(@Req() req: Request, @Body() body: unknown) {
    requireAdmin(req);
    const input = z
      .object({
        registrationOpen: z.boolean().optional(),
        registrationMode: z.enum(["open", "invite", "closed"]).optional(),
        defaultPlan: z.enum(PLANS).optional(),
        maintenance: z.boolean().optional(),
        maintenanceMessage: z.string().max(500).optional(),
      })
      .parse(body);
    if (input.registrationMode !== undefined)
      await upsertSetting("registration_open", { open: "1", invite: "invite", closed: "0" }[input.registrationMode]);
    if (input.registrationOpen !== undefined) await upsertSetting("registration_open", input.registrationOpen ? "1" : "0");
    if (input.defaultPlan !== undefined) await upsertSetting("default_plan", input.defaultPlan);
    if (input.maintenance !== undefined) await upsertSetting("maintenance_mode", input.maintenance ? "1" : "0");
    if (input.maintenanceMessage !== undefined) await upsertSetting("maintenance_message", input.maintenanceMessage);
    await this.audit.log(
      req.caller!.orgId,
      "admin.settings",
      "settings",
      {
        registrationOpen: input.registrationOpen,
        defaultPlan: input.defaultPlan,
        maintenance: input.maintenance,
      },
      `user:${req.caller!.id}`,
    );
    const [reg] = await db.select().from(schema.settings).where(eq(schema.settings.key, "registration_open"));
    const [dp] = await db.select().from(schema.settings).where(eq(schema.settings.key, "default_plan"));
    return {
      registrationOpen: reg?.value !== "0",
      registrationMode: reg?.value === "invite" ? "invite" : reg?.value === "0" ? "closed" : "open",
      defaultPlan: dp?.value ?? "free",
      maintenance: await maintenanceState(),
    };
  }

  @Get("admin/invites")
  async invites(@Req() req: Request) {
    requireAdmin(req);
    const rows = await db.select().from(schema.invites).orderBy(desc(schema.invites.createdAt));
    return rows.map((i) => ({ id: i.id, token: i.token, usedAt: i.usedAt, expiresAt: i.expiresAt, createdAt: i.createdAt }));
  }

  @Post("admin/invites")
  async createInvite(@Req() req: Request, @Body() body: unknown) {
    requireAdmin(req);
    const input = z.object({ expiresInHours: z.number().min(1).max(24 * 365).optional() }).parse(body ?? {});
    const [row] = await db
      .insert(schema.invites)
      .values({
        id: randomUUID(),
        token: `inv_${randomBytes(16).toString("base64url")}`,
        createdBy: req.caller!.id,
        expiresAt: input.expiresInHours ? new Date(Date.now() + input.expiresInHours * 3600_000) : null,
        createdAt: new Date(),
      })
      .returning();
    await this.audit.log(req.caller!.orgId, "admin.invite.create", `invite:${row.id}`, undefined, `user:${req.caller!.id}`);
    return { id: row.id, token: row.token, expiresAt: row.expiresAt };
  }

  @Delete("admin/invites/:id")
  async revokeInvite(@Req() req: Request, @Param("id") id: string) {
    requireAdmin(req);
    await db.delete(schema.invites).where(eq(schema.invites.id, id));
    await this.audit.log(req.caller!.orgId, "admin.invite.revoke", `invite:${id}`, undefined, `user:${req.caller!.id}`);
    return { ok: true };
  }

  @Patch("admin/users/:id")
  async updateUser(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    requireAdmin(req);
    const caller = req.caller!;
    const input = z
      .object({ disabled: z.boolean().optional(), isAdmin: z.boolean().optional() })
      .refine((v) => v.disabled !== undefined || v.isAdmin !== undefined, { message: "nothing to update" })
      .parse(body);
    const [target] = await db.select().from(schema.users).where(eq(schema.users.id, id));
    if (!target) throw new ApiError(404, "VALIDATION_ERROR", "user not found");
    if (caller.id === id && (input.disabled === true || input.isAdmin === false))
      throw new ApiError(400, "VALIDATION_ERROR", "cannot disable or demote yourself");
    const removesAdmin = target.isAdmin && (input.isAdmin === false || input.disabled === true);
    if (removesAdmin) {
      const [{ n }] = await db
        .select({ n: count() })
        .from(schema.users)
        .where(and(eq(schema.users.isAdmin, true), isNull(schema.users.disabledAt)));
      if (n <= 1) throw new ApiError(422, "LAST_ADMIN", "cannot remove the last platform admin");
    }
    await db
      .update(schema.users)
      .set({
        ...(input.disabled !== undefined ? { disabledAt: input.disabled ? new Date() : null } : {}),
        ...(input.isAdmin !== undefined ? { isAdmin: input.isAdmin } : {}),
      })
      .where(eq(schema.users.id, id));
    await this.audit.log(
      caller.orgId,
      "admin.user.update",
      `user:${id}`,
      { disabled: input.disabled, isAdmin: input.isAdmin },
      `user:${caller.id}`,
    );
    return { ok: true };
  }

  @Post("admin/users/:id/reset-password")
  async resetPassword(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    requireAdmin(req);
    const input = z.object({ password: z.string().min(8).max(200) }).parse(body);
    const [target] = await db.select().from(schema.users).where(eq(schema.users.id, id));
    if (!target) throw new ApiError(404, "VALIDATION_ERROR", "user not found");
    await db.update(schema.users).set({ passwordHash: hashPassword(input.password) }).where(eq(schema.users.id, id));
    await db.delete(schema.sessions).where(eq(schema.sessions.userId, id));
    await this.audit.log(req.caller!.orgId, "admin.user.reset_password", `user:${id}`, undefined, `user:${req.caller!.id}`);
    return { ok: true };
  }

  @Get("admin/servers")
  async adminServers(@Req() req: Request) {
    requireAdmin(req);
    const [servers, orgs, dbs] = await Promise.all([
      db.select().from(schema.servers),
      db.select().from(schema.orgs),
      db.select({ serverId: schema.databases.serverId, n: count() }).from(schema.databases).groupBy(schema.databases.serverId),
    ]);
    const orgName = new Map(orgs.map((o) => [o.id, o.name]));
    const dbCount = new Map(dbs.map((d) => [d.serverId, d.n]));
    await this.audit.log(req.caller!.orgId, "admin.servers", "platform", undefined, `user:${req.caller!.id}`);
    return servers.map((s) => ({
      id: s.id,
      name: s.name,
      orgId: s.orgId,
      orgName: orgName.get(s.orgId) ?? s.orgId,
      engine: s.engine,
      env: s.env,
      status: s.status,
      host: s.host,
      port: s.port,
      databases: dbCount.get(s.id) ?? 0,
      createdAt: s.createdAt,
    }));
  }

  @Get("admin/databases")
  async adminDatabases(@Req() req: Request) {
    requireAdmin(req);
    const [dbs, servers, orgs] = await Promise.all([
      db.select().from(schema.databases),
      db.select().from(schema.servers),
      db.select().from(schema.orgs),
    ]);
    const serverName = new Map(servers.map((s) => [s.id, s.name]));
    const orgName = new Map(orgs.map((o) => [o.id, o.name]));
    await this.audit.log(req.caller!.orgId, "admin.databases", "platform", undefined, `user:${req.caller!.id}`);
    return dbs.map((d) => ({
      id: d.id,
      key: d.key,
      database: d.database,
      orgId: d.orgId,
      orgName: orgName.get(d.orgId) ?? d.orgId,
      serverId: d.serverId,
      serverName: serverName.get(d.serverId) ?? d.serverId,
      status: d.status,
      createdAt: d.createdAt,
    }));
  }

  @Get("admin/orgs/:id")
  async adminOrgDetail(@Req() req: Request, @Param("id") id: string) {
    requireAdmin(req);
    const [org] = await db.select().from(schema.orgs).where(eq(schema.orgs.id, id));
    if (!org) throw new ApiError(404, "VALIDATION_ERROR", "org not found");
    const [members, servers, dbs, payments] = await Promise.all([
      db.select().from(schema.users).where(eq(schema.users.orgId, id)),
      db.select().from(schema.servers).where(eq(schema.servers.orgId, id)),
      db.select().from(schema.databases).where(eq(schema.databases.orgId, id)),
      db
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.orgId, id))
        .orderBy(desc(schema.payments.createdAt))
        .limit(100),
    ]);
    await this.audit.log(req.caller!.orgId, "admin.org.detail", `org:${id}`, undefined, `user:${req.caller!.id}`);
    return {
      org,
      members: members.map((u) => ({
        id: u.id,
        email: u.email,
        role: u.role,
        isAdmin: u.isAdmin,
        disabledAt: u.disabledAt,
        createdAt: u.createdAt,
      })),
      servers: servers.map((s) => ({ id: s.id, name: s.name, engine: s.engine, env: s.env })),
      databases: dbs.map((d) => ({ key: d.key, database: d.database, status: d.status })),
      usage: { servers: servers.length, databases: dbs.length, members: members.length },
      payments: payments.map((p) => ({
        id: p.id,
        amount: p.amount,
        currency: p.currency,
        method: p.method,
        periodEndsAt: p.periodEndsAt,
        status: paymentStatus(p),
        plan: p.plan,
        note: p.note,
        createdAt: p.createdAt,
      })),
    };
  }

  @Patch("admin/orgs/:id")
  async updateOrg(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    requireAdmin(req);
    const input = z
      .object({
        plan: z.enum(PLANS).optional(),
        name: z.string().min(1).max(80).optional(),
        trialEndsAt: z.string().max(40).nullable().optional(),
      })
      .refine((v) => v.plan !== undefined || v.name !== undefined || v.trialEndsAt !== undefined, {
        message: "nothing to update",
      })
      .parse(body);
    const [org] = await db.select().from(schema.orgs).where(eq(schema.orgs.id, id));
    if (!org) throw new ApiError(404, "VALIDATION_ERROR", "org not found");
    let trialEndsAt: Date | null | undefined;
    if (input.trialEndsAt !== undefined) {
      if (input.trialEndsAt === null) trialEndsAt = null;
      else {
        const d = new Date(input.trialEndsAt);
        if (Number.isNaN(d.getTime())) throw new ApiError(422, "VALIDATION_ERROR", "invalid trialEndsAt date");
        trialEndsAt = d;
      }
    }
    await db
      .update(schema.orgs)
      .set({
        ...(input.plan !== undefined ? { plan: input.plan } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(trialEndsAt !== undefined ? { trialEndsAt } : {}),
      })
      .where(eq(schema.orgs.id, id));
    await this.audit.log(
      req.caller!.orgId,
      "admin.org.update",
      `org:${id}`,
      { plan: input.plan, name: input.name, trialEndsAt: input.trialEndsAt },
      `user:${req.caller!.id}`,
    );
    return { ok: true };
  }

  @Post("admin/orgs/:id/payments")
  async recordPayment(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    requireAdmin(req);
    const input = z
      .object({
        amount: z.number().int().positive(),
        currency: z.enum(["USD", "KHR"]),
        method: z.enum(["aba", "wing", "bakong", "cash", "other"]),
        periodDays: z.number().int().positive().max(3700),
        note: z.string().max(500).optional(),
      })
      .parse(body);
    const [org] = await db.select().from(schema.orgs).where(eq(schema.orgs.id, id));
    if (!org) throw new ApiError(404, "VALIDATION_ERROR", "org not found");
    const now = new Date();
    const row = {
      id: randomUUID(),
      orgId: id,
      amount: input.amount,
      currency: input.currency,
      method: input.method,
      periodEndsAt: new Date(now.getTime() + input.periodDays * 86400_000),
      note: input.note ?? null,
      createdBy: req.caller!.id,
      createdAt: now,
    };
    await db.insert(schema.payments).values(row);
    await this.audit.log(
      req.caller!.orgId,
      "admin.payment.record",
      `org:${id}`,
      { amount: input.amount, currency: input.currency, method: input.method, periodDays: input.periodDays },
      `user:${req.caller!.id}`,
    );
    return row;
  }

  @Post("admin/orgs/:id/subscribe")
  async subscribeOrg(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    requireAdmin(req);
    const input = z
      .object({
        plan: z.enum(PLANS),
        amount: z.number().int().min(0).optional(),
        currency: z.enum(["USD", "KHR"]).default("USD"),
        method: z.enum(["aba", "wing", "bakong", "cash", "comp", "other"]).default("other"),
        periodDays: z.number().int().positive().max(3700).default(30),
        note: z.string().max(500).optional(),
      })
      .parse(body);
    const [org] = await db.select().from(schema.orgs).where(eq(schema.orgs.id, id));
    if (!org) throw new ApiError(404, "VALIDATION_ERROR", "org not found");
    const now = new Date();
    const amount = input.amount ?? Math.max(0, PLAN_PRICES[input.plan]) * 100;
    let payment = null;
    if (input.plan !== "free" && amount > 0) {
      payment = {
        id: randomUUID(),
        orgId: id,
        amount,
        currency: input.currency,
        method: input.method,
        periodEndsAt: new Date(now.getTime() + input.periodDays * 86400_000),
        note: input.note ?? `subscribe ${input.plan}`,
        createdBy: req.caller!.id,
        createdAt: now,
      };
      await db.insert(schema.payments).values(payment);
    }
    await db
      .update(schema.orgs)
      .set({ plan: input.plan, trialEndsAt: null })
      .where(eq(schema.orgs.id, id));
    await this.audit.log(
      req.caller!.orgId,
      "admin.org.subscribe",
      `org:${id}`,
      { plan: input.plan, amount, currency: input.currency, method: input.method, periodDays: input.periodDays },
      `user:${req.caller!.id}`,
    );
    return { ok: true, plan: input.plan, payment };
  }

  @Get("admin/payments")
  async adminPayments(@Req() req: Request, @Query("limit") limit?: string) {
    requireAdmin(req);
    const [rows, orgs] = await Promise.all([
      db
        .select()
        .from(schema.payments)
        .orderBy(desc(schema.payments.createdAt))
        .limit(Math.min(Number(limit) || 100, 500)),
      db.select().from(schema.orgs),
    ]);
    const orgName = new Map(orgs.map((o) => [o.id, o.name]));
    return rows.map((p) => ({
      id: p.id,
      orgId: p.orgId,
      orgName: orgName.get(p.orgId) ?? p.orgId,
      amount: p.amount,
      currency: p.currency,
      method: p.method,
      periodEndsAt: p.periodEndsAt,
      status: paymentStatus(p),
      plan: p.plan,
      note: p.note,
      createdAt: p.createdAt,
    }));
  }

  @Post("admin/payments/:id/confirm")
  async confirmPayment(@Req() req: Request, @Param("id") id: string) {
    requireAdmin(req);
    const [payment] = await db.select().from(schema.payments).where(eq(schema.payments.id, id));
    if (!payment) throw new ApiError(404, "VALIDATION_ERROR", "payment not found");
    if (paymentStatus(payment) !== "pending")
      return { ok: true, status: paymentStatus(payment) };
    const actor = `user:${req.caller!.id}`;
    const periodEndsAt = await activatePayment(payment, this.notifications, this.audit, actor);
    await this.audit.log(
      req.caller!.orgId,
      "admin.payment.confirm",
      `payment:${id}`,
      { orgId: payment.orgId, plan: payment.plan, amount: payment.amount, currency: payment.currency },
      actor,
    );
    return { ok: true, status: "paid", periodEndsAt };
  }

  @Patch("admin/payments/:id")
  async updatePayment(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    requireAdmin(req);
    const input = z
      .object({
        amount: z.number().int().positive().optional(),
        currency: z.enum(["USD", "KHR"]).optional(),
        method: z.enum(["aba", "wing", "bakong", "cash", "other"]).optional(),
        periodEndsAt: z.string().max(40).nullable().optional(),
        note: z.string().max(500).nullable().optional(),
      })
      .refine((v) => Object.values(v).some((x) => x !== undefined), { message: "nothing to update" })
      .parse(body);
    const [payment] = await db.select().from(schema.payments).where(eq(schema.payments.id, id));
    if (!payment) throw new ApiError(404, "VALIDATION_ERROR", "payment not found");
    let periodEndsAt: Date | undefined;
    if (typeof input.periodEndsAt === "string") {
      const d = new Date(input.periodEndsAt);
      if (Number.isNaN(d.getTime())) throw new ApiError(422, "VALIDATION_ERROR", "invalid periodEndsAt date");
      periodEndsAt = d;
    }
    await db
      .update(schema.payments)
      .set({
        ...(input.amount !== undefined ? { amount: input.amount } : {}),
        ...(input.currency !== undefined ? { currency: input.currency } : {}),
        ...(input.method !== undefined ? { method: input.method } : {}),
        ...(periodEndsAt !== undefined ? { periodEndsAt } : {}),
        ...(input.note !== undefined ? { note: input.note } : {}),
      })
      .where(eq(schema.payments.id, id));
    await this.audit.log(
      req.caller!.orgId,
      "admin.payment.update",
      `payment:${id}`,
      { orgId: payment.orgId, ...input },
      `user:${req.caller!.id}`,
    );
    return { ok: true };
  }

  @Delete("admin/payments/:id")
  async deletePayment(@Req() req: Request, @Param("id") id: string) {
    requireAdmin(req);
    const [payment] = await db.select().from(schema.payments).where(eq(schema.payments.id, id));
    if (!payment) throw new ApiError(404, "VALIDATION_ERROR", "payment not found");
    await db.delete(schema.payments).where(eq(schema.payments.id, id));
    await this.audit.log(
      req.caller!.orgId,
      "admin.payment.delete",
      `payment:${id}`,
      { orgId: payment.orgId, amount: payment.amount, currency: payment.currency },
      `user:${req.caller!.id}`,
    );
    return { ok: true };
  }

  @Get("admin/billing")
  async adminBilling(@Req() req: Request) {
    requireAdmin(req);
    const [orgs, payments, members, servers, dbs] = await Promise.all([
      db.select().from(schema.orgs),
      db.select().from(schema.payments),
      db
        .select({ orgId: schema.users.orgId, n: count() })
        .from(schema.users)
        .where(isNull(schema.users.disabledAt))
        .groupBy(schema.users.orgId),
      db.select({ orgId: schema.servers.orgId, n: count() }).from(schema.servers).groupBy(schema.servers.orgId),
      db.select({ orgId: schema.databases.orgId, n: count() }).from(schema.databases).groupBy(schema.databases.orgId),
    ]);
    const pick = (rows: { orgId: string; n: number }[], id: string) => rows.find((r) => r.orgId === id)?.n ?? 0;
    const paidUntil = new Map<string, Date>();
    for (const p of payments) {
      if (paymentStatus(p) !== "paid") continue;
      const cur = paidUntil.get(p.orgId);
      if (!cur || p.periodEndsAt > cur) paidUntil.set(p.orgId, p.periodEndsAt);
    }
    const now = Date.now();
    const planCounts: Record<string, number> = {};
    let paidOrgs = 0;
    let trialOrgs = 0;
    const rows = orgs.map((o) => {
      planCounts[o.plan] = (planCounts[o.plan] ?? 0) + 1;
      const paid = paidUntil.get(o.id);
      if (paid && paid.getTime() > now) paidOrgs++;
      if (o.trialEndsAt && o.trialEndsAt.getTime() > now) trialOrgs++;
      return {
        id: o.id,
        name: o.name,
        plan: o.plan,
        paidUntil: paid ?? null,
        trialEndsAt: o.trialEndsAt,
        members: pick(members, o.id),
        servers: pick(servers, o.id),
        databases: pick(dbs, o.id),
      };
    });
    await this.audit.log(req.caller!.orgId, "admin.billing", "platform", undefined, `user:${req.caller!.id}`);
    return { orgs: rows, summary: { totalOrgs: orgs.length, paidOrgs, trialOrgs, planCounts } };
  }

  @Get("admin/plans")
  async adminPlans(@Req() req: Request) {
    requireAdmin(req);
    const overrides = await db.select().from(schema.planLimits);
    const overridden = new Set(overrides.map((r) => r.plan));
    await this.audit.log(req.caller!.orgId, "admin.plans", "platform", undefined, `user:${req.caller!.id}`);
    return Promise.all(
      PLANS.map(async (plan) => ({
        plan,
        limits: await planLimits(plan),
        overridden: overridden.has(plan),
      })),
    );
  }

  @Put("admin/plans/:plan")
  async updatePlan(@Req() req: Request, @Param("plan") plan: string, @Body() body: unknown) {
    requireAdmin(req);
    if (!PLANS.includes(plan as Plan)) throw new ApiError(404, "VALIDATION_ERROR", "unknown plan");
    const limitsSchema: z.ZodType<PlanLimits> = z.object({
      maxServers: z.number().int().min(0),
      maxDatabases: z.number().int().min(0),
      maxSeats: z.number().int().min(0),
      maxApiClients: z.number().int().min(0),
      maxImportsPerMonth: z.number().int().min(0),
      auditRetentionDays: z.number().int().min(0),
      maxConcurrentImports: z.number().int().min(0),
      features: z.object({
        imports: z.boolean(),
        perServerScoping: z.boolean(),
        ssoOidc: z.boolean(),
        ssoSaml: z.boolean(),
        auditExport: z.boolean(),
        webhooks: z.boolean(),
      }),
    });
    const input = z
      .object({ limits: limitsSchema.optional(), reset: z.boolean().optional() })
      .parse(body ?? {});
    if (input.reset || !input.limits) {
      await db.delete(schema.planLimits).where(eq(schema.planLimits.plan, plan));
      await this.audit.log(
        req.caller!.orgId,
        "admin.plan.update",
        `plan:${plan}`,
        { reset: true },
        `user:${req.caller!.id}`,
      );
      return { plan, limits: await planLimits(plan as Plan), overridden: false };
    }
    await db
      .insert(schema.planLimits)
      .values({ plan, limitsJson: JSON.stringify(input.limits) })
      .onConflictDoUpdate({ target: schema.planLimits.plan, set: { limitsJson: JSON.stringify(input.limits) } });
    await this.audit.log(
      req.caller!.orgId,
      "admin.plan.update",
      `plan:${plan}`,
      { limits: input.limits },
      `user:${req.caller!.id}`,
    );
    return { plan, limits: await planLimits(plan as Plan), overridden: true };
  }

  @Post("admin/broadcast")
  async broadcast(@Req() req: Request, @Body() body: unknown) {
    requireAdmin(req);
    const input = z
      .object({
        title: z.string().min(1).max(200),
        body: z.string().max(2000).optional(),
        link: z.string().max(500).optional(),
      })
      .parse(body);
    const orgs = await db.select({ id: schema.orgs.id }).from(schema.orgs);
    let sent = 0;
    for (const o of orgs) {
      const r = await this.notifications.notify(o.id, {
        kind: "announcement",
        title: input.title,
        body: input.body,
        link: input.link,
      });
      if (r) sent++;
    }
    await this.audit.log(
      req.caller!.orgId,
      "admin.broadcast",
      "platform",
      { title: input.title, orgs: sent },
      `user:${req.caller!.id}`,
    );
    return { ok: true, sent };
  }

  @Get("admin/system")
  async system(@Req() req: Request) {
    requireAdmin(req);
    const [[o], [u], [s], [d], [a]] = await Promise.all([
      db.select({ n: count() }).from(schema.orgs),
      db.select({ n: count() }).from(schema.users),
      db.select({ n: count() }).from(schema.servers),
      db.select({ n: count() }).from(schema.databases),
      db.select({ n: count() }).from(schema.auditLogs),
    ]);
    let sqliteDbSizeBytes: number | null = null;
    try {
      sqliteDbSizeBytes = statSync(config.sqlitePath).size;
    } catch {}
    const version = APP_VERSION;
    const mem = process.memoryUsage();
    await this.audit.log(req.caller!.orgId, "admin.system", "platform", undefined, `user:${req.caller!.id}`);
    return {
      nodeVersion: process.version,
      uptimeSec: Math.floor(process.uptime()),
      pid: process.pid,
      memory: { rss: mem.rss, heapUsed: mem.heapUsed },
      platform: process.platform,
      sqliteDbSizeBytes,
      counts: { orgs: o.n, users: u.n, servers: s.n, databases: d.n, auditLogs: a.n },
      version,
    };
  }

  @Get("admin/users/:id/sessions")
  async userSessions(@Req() req: Request, @Param("id") id: string) {
    requireAdmin(req);
    const rows = await db
      .select()
      .from(schema.sessions)
      .where(and(eq(schema.sessions.userId, id), gt(schema.sessions.expiresAt, new Date())))
      .orderBy(desc(schema.sessions.createdAt));
    return rows.map((s) => ({ id: s.token.slice(0, 10), createdAt: s.createdAt, expiresAt: s.expiresAt }));
  }

  @Delete("admin/users/:id/sessions")
  async revokeUserSessions(@Req() req: Request, @Param("id") id: string) {
    requireAdmin(req);
    const [target] = await db.select().from(schema.users).where(eq(schema.users.id, id));
    if (!target) throw new ApiError(404, "VALIDATION_ERROR", "user not found");
    await db.delete(schema.sessions).where(eq(schema.sessions.userId, id));
    await this.audit.log(req.caller!.orgId, "admin.user.sessions_revoke", `user:${id}`, undefined, `user:${req.caller!.id}`);
    return { ok: true };
  }

  @Get("admin/audit")
  async adminAudit(@Req() req: Request, @Query("limit") limit?: string, @Query("page") page?: string, @Query("q") q?: string) {
    requireAdmin(req);
    const per = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const pg = Math.max(Number(page) || 1, 1);
    const term = q?.trim();
    const where = term
      ? or(
          like(schema.auditLogs.action, `%${term}%`),
          like(schema.auditLogs.target, `%${term}%`),
          like(schema.auditLogs.actor, `%${term}%`),
        )
      : undefined;
    const [{ n: total }] = await db.select({ n: count() }).from(schema.auditLogs).where(where);
    const rows = await db
      .select()
      .from(schema.auditLogs)
      .where(where)
      .orderBy(desc(schema.auditLogs.createdAt))
      .limit(per)
      .offset((pg - 1) * per);
    return {
      rows: rows.map((r) => ({
        id: r.id,
        action: r.action,
        target: r.target,
        actor: r.actor,
        orgId: r.orgId,
        detail: r.detailJson ? (JSON.parse(r.detailJson) as unknown) : null,
        createdAt: r.createdAt,
      })),
      total,
      page: pg,
      pages: Math.max(Math.ceil(total / per), 1),
    };
  }
}
