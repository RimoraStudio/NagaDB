import { Body, Controller, Get, Param, Patch, Post, Put, Req } from "@nestjs/common";
import type { Request } from "express";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { ApiError, canAssignRole, canDelegateScope, createUserSchema, isValidScope, scopeAllows } from "@nagadb/shared";
import { z } from "zod";
import { db, schema } from "../../registry/db.js";
import { hashPassword } from "../../common/crypto.js";
import { PlanService } from "../plans/plan.service.js";
import { AuditService } from "../audit/audit.service.js";
import { accessSummary } from "./access-summary.js";
import { RequireScope } from "../auth/scopes.decorator.js";
import { scopesForRole } from "../../common/request-context.js";

const teamsByUser = async (orgId: string, userIds: string[]) => {
  if (!userIds.length) return new Map<string, { id: string; name: string }[]>();
  const memberships = await db.select().from(schema.teamMembers).where(inArray(schema.teamMembers.userId, userIds));
  const teamIds = [...new Set(memberships.map((membership) => membership.teamId))];
  const teams = teamIds.length
    ? await db.select({ id: schema.teams.id, name: schema.teams.name }).from(schema.teams).where(and(eq(schema.teams.orgId, orgId), inArray(schema.teams.id, teamIds)))
    : [];
  const byId = new Map(teams.map((team) => [team.id, team]));
  return new Map(userIds.map((userId) => [userId, memberships.flatMap((membership) => {
    const team = byId.get(membership.teamId);
    return membership.userId === userId && team ? [team] : [];
  })]));
};

const pub = (u: typeof schema.users.$inferSelect) => ({
  id: u.id,
  email: u.email,
  role: u.role,
  extraScopes: u.extraScopes ? (JSON.parse(u.extraScopes) as string[]).filter((scope) => scope !== "*" && isValidScope(scope)) : [],
  createdAt: u.createdAt,
  disabledAt: u.disabledAt,
});

function requirePermission(req: Request, permission: "users:roles" | "users:admin" | "users:scopes") {
  if (!scopeAllows(req.caller!.scopes, permission)) throw new ApiError(403, "FORBIDDEN", `${permission} permission required`);
}

@Controller("v1/users")
export class UsersController {
  constructor(
    private plans: PlanService,
    private audit: AuditService,
  ) {}

  @Get()
  @RequireScope("users:read")
  async list(@Req() req: Request) {
    const rows = await db.select().from(schema.users).where(eq(schema.users.orgId, req.caller!.orgId));
    const teams = await teamsByUser(req.caller!.orgId, rows.map((user) => user.id));
    return rows.map((user) => ({ ...pub(user), isPlatformAdmin: user.isAdmin, teams: teams.get(user.id) ?? [] }));
  }

  @Get(":id")
  @RequireScope("users:read")
  async detail(@Req() req: Request, @Param("id") id: string) {
    const [user] = await db.select().from(schema.users).where(and(eq(schema.users.id, id), eq(schema.users.orgId, req.caller!.orgId)));
    if (!user) throw new ApiError(404, "VALIDATION_ERROR", "user not found");
    const teams = await teamsByUser(req.caller!.orgId, [id]);
    const teamRows = teams.get(id) ?? [];
    const teamIds = teamRows.map((team) => team.id);
    const teamGrants = teamIds.length
      ? (await db.select({ scope: schema.teamScopes.scope }).from(schema.teamScopes).where(inArray(schema.teamScopes.teamId, teamIds))).map((row) => row.scope)
      : [];
    const ownGrants = user.extraScopes ? (JSON.parse(user.extraScopes) as string[]) : [];
    const effectiveScopes = scopesForRole(user.role, [...ownGrants, ...teamGrants]);
    return {
      ...pub(user),
      isPlatformAdmin: user.isAdmin,
      teams: teamRows,
      baseScopes: scopesForRole(user.role, teamGrants),
      effectiveScopes,
      resources: await accessSummary(req.caller!.orgId, effectiveScopes),
    };
  }

  @Post()
  @RequireScope("users:write")
  async create(@Req() req: Request, @Body() body: unknown) {
    await this.plans.assertCan(req.caller!.orgId, "seats");
    const input = createUserSchema.parse(body);
    if (!canAssignRole(req.caller!.scopes, input.role))
      throw new ApiError(403, "FORBIDDEN", "you cannot grant permissions you do not hold");
    const [u] = await db
      .insert(schema.users)
      .values({
        id: randomUUID(),
        orgId: req.caller!.orgId,
        email: input.email,
        passwordHash: hashPassword(input.password),
        role: input.role,
        createdAt: new Date(),
      })
      .returning();
    await this.audit.log(req.caller!.orgId, "user.create", `user:${u.id}`, { role: u.role }, `${req.caller!.kind}:${req.caller!.id}`);
    return pub(u);
  }

  @Put(":id/teams")
  @RequireScope("users:roles")
  async setTeams(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const { teamIds } = z.object({ teamIds: z.array(z.string().uuid()).max(100) }).parse(body);
    if (new Set(teamIds).size !== teamIds.length) throw new ApiError(422, "VALIDATION_ERROR", "duplicate team id");
    const [target] = await db.select().from(schema.users).where(and(eq(schema.users.id, id), eq(schema.users.orgId, req.caller!.orgId)));
    if (!target) throw new ApiError(404, "VALIDATION_ERROR", "user not found");
    if ((target.isAdmin || target.role === "owner" || target.role === "admin") && !scopeAllows(req.caller!.scopes, "users:admin"))
      throw new ApiError(403, "FORBIDDEN", "users:admin permission required for organization administrators");
    if (req.caller!.kind === "user" && req.caller!.id === id)
      throw new ApiError(403, "FORBIDDEN", "you cannot change your own team access");
    const teams = teamIds.length
      ? await db.select().from(schema.teams).where(and(eq(schema.teams.orgId, req.caller!.orgId), inArray(schema.teams.id, teamIds)))
      : [];
    if (teams.length !== teamIds.length) throw new ApiError(404, "VALIDATION_ERROR", "team not found");
    const teamGrants = teamIds.length
      ? (await db.select({ scope: schema.teamScopes.scope }).from(schema.teamScopes).where(inArray(schema.teamScopes.teamId, teamIds))).map((row) => row.scope)
      : [];
    if (!teamGrants.every((scope) => canDelegateScope(req.caller!.scopes, scope)))
      throw new ApiError(403, "FORBIDDEN", "you cannot grant team permissions you do not hold");
    await db.transaction(async (tx) => {
      await tx.delete(schema.teamMembers).where(eq(schema.teamMembers.userId, id));
      if (teamIds.length)
        await tx.insert(schema.teamMembers).values(teamIds.map((teamId) => ({ id: randomUUID(), teamId, userId: id, createdAt: new Date() })));
    });
    await this.audit.log(req.caller!.orgId, "user.teams.update", `user:${id}`, { teamIds }, `${req.caller!.kind}:${req.caller!.id}`);
    return { ok: true };
  }

  @Patch(":id")
  @RequireScope("users:write")
  async update(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const input = z
      .object({
        role: z.enum(["owner", "admin", "member", "viewer", "billing"]).optional(),
        disabled: z.boolean().optional(),
        password: z.string().min(8).max(200).optional(),
        extraScopes: z.array(z.string().refine((scope) => scope !== "*" && isValidScope(scope))).max(50).optional(),
      })
      .refine((value) => Object.values(value).some((item) => item !== undefined), { message: "nothing to update" })
      .parse(body);
    const [u] = await db
      .select()
      .from(schema.users)
      .where(and(eq(schema.users.id, id), eq(schema.users.orgId, req.caller!.orgId)));
    if (!u) throw new ApiError(404, "VALIDATION_ERROR", "user not found");
    if (u.isAdmin) throw new ApiError(403, "FORBIDDEN", "platform administrators are managed in the platform console");
    const caller = req.caller!;
    const changesAuthorization = input.role !== undefined || input.disabled !== undefined || input.extraScopes !== undefined;
    if (input.password && !scopeAllows(caller.scopes, "users:credentials"))
      throw new ApiError(403, "FORBIDDEN", "users:credentials permission required");
    if (input.role !== undefined && !canAssignRole(caller.scopes, input.role))
      throw new ApiError(403, "FORBIDDEN", "you cannot grant permissions you do not hold");
    if (input.extraScopes !== undefined) {
      requirePermission(req, "users:scopes");
      if (!input.extraScopes.every((scope) => canDelegateScope(caller.scopes, scope)))
        throw new ApiError(403, "FORBIDDEN", "custom scopes must be within your own permissions");
    }
    if ((u.role === "owner" || u.role === "admin") && changesAuthorization && !scopeAllows(caller.scopes, "users:admin"))
      throw new ApiError(403, "FORBIDDEN", "users:admin permission required for organization administrators");
    if (caller.id === id && (input.disabled === true || input.role !== undefined || input.extraScopes !== undefined))
      throw new ApiError(403, "FORBIDDEN", "you cannot change your own access or disable yourself");
    const row = await db.transaction(async (tx) => {
      if (u.role === "owner" && ((input.role && input.role !== "owner") || input.disabled === true)) {
        const activeOwners = await tx
          .select({ id: schema.users.id })
          .from(schema.users)
          .where(and(eq(schema.users.orgId, caller.orgId), eq(schema.users.role, "owner"), isNull(schema.users.disabledAt)));
        if (activeOwners.length <= 1) throw new ApiError(403, "LAST_ADMIN", "the organization must retain an active owner");
      }
      const [updated] = await tx
        .update(schema.users)
        .set({
          role: input.role ?? u.role,
          disabledAt: input.disabled === undefined ? u.disabledAt : input.disabled ? new Date() : null,
          passwordHash: input.password ? hashPassword(input.password) : u.passwordHash,
          extraScopes: input.extraScopes === undefined ? u.extraScopes : JSON.stringify(input.extraScopes),
        })
        .where(and(
          eq(schema.users.id, id),
          eq(schema.users.orgId, caller.orgId),
          eq(schema.users.role, u.role),
          u.disabledAt ? eq(schema.users.disabledAt, u.disabledAt) : isNull(schema.users.disabledAt),
          u.extraScopes ? eq(schema.users.extraScopes, u.extraScopes) : isNull(schema.users.extraScopes),
          eq(schema.users.passwordHash, u.passwordHash),
        ))
        .returning();
      if (!updated) throw new ApiError(409, "VALIDATION_ERROR", "member changed during update; reload and retry");
      if (input.password) await tx.delete(schema.sessions).where(eq(schema.sessions.userId, id));
      return updated;
    });
    await this.audit.log(caller.orgId, "user.update", `user:${id}`, {
      role: input.role,
      disabled: input.disabled,
      extraScopes: input.extraScopes,
      passwordReset: !!input.password,
    }, `${caller.kind}:${caller.id}`);
    return pub(row);
  }
}
