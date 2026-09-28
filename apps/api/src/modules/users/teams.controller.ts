import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Req } from "@nestjs/common";
import type { Request } from "express";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { ApiError, canDelegateScope, isValidScope, scopeAllows } from "@nagadb/shared";
import { z } from "zod";
import { db, schema } from "../../registry/db.js";
import { AuditService } from "../audit/audit.service.js";
import { RequireScope } from "../auth/scopes.decorator.js";
import { accessSummary } from "./access-summary.js";

const inputSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).optional(),
});

function requirePermission(req: Request, permission: "users:roles" | "users:scopes") {
  if (!scopeAllows(req.caller!.scopes, permission)) throw new ApiError(403, "FORBIDDEN", `${permission} permission required`);
}

@Controller("v1/teams")
export class TeamsController {
  constructor(private audit: AuditService) {}

  @Get()
  @RequireScope("users:read")
  async list(@Req() req: Request) {
    const teams = await db.select().from(schema.teams).where(eq(schema.teams.orgId, req.caller!.orgId));
    if (!teams.length) return [];
    const ids = teams.map((team) => team.id);
    const [members, scopes] = await Promise.all([
      db.select({ teamId: schema.teamMembers.teamId }).from(schema.teamMembers).where(inArray(schema.teamMembers.teamId, ids)),
      db.select({ teamId: schema.teamScopes.teamId }).from(schema.teamScopes).where(inArray(schema.teamScopes.teamId, ids)),
    ]);
    return teams.map((team) => ({
      ...team,
      memberCount: members.filter((member) => member.teamId === team.id).length,
      scopeCount: scopes.filter((scope) => scope.teamId === team.id).length,
    }));
  }

  @Post()
  @RequireScope("users:write")
  async create(@Req() req: Request, @Body() body: unknown) {
    const input = inputSchema.parse(body);
    const [existing] = await db.select({ id: schema.teams.id }).from(schema.teams).where(and(eq(schema.teams.orgId, req.caller!.orgId), eq(schema.teams.name, input.name)));
    if (existing) throw new ApiError(409, "VALIDATION_ERROR", "team name already exists");
    const [team] = await db.insert(schema.teams).values({
      id: randomUUID(),
      orgId: req.caller!.orgId,
      name: input.name,
      description: input.description ?? null,
      createdAt: new Date(),
    }).returning();
    await this.audit.log(req.caller!.orgId, "team.create", `team:${team.id}`, { name: team.name }, `${req.caller!.kind}:${req.caller!.id}`);
    return { ...team, members: [], scopes: [] };
  }

  @Get(":id")
  @RequireScope("users:read")
  async detail(@Req() req: Request, @Param("id") id: string) {
    const [team] = await db.select().from(schema.teams).where(and(eq(schema.teams.id, id), eq(schema.teams.orgId, req.caller!.orgId)));
    if (!team) throw new ApiError(404, "VALIDATION_ERROR", "team not found");
    const [memberships, scopes] = await Promise.all([
      db.select({ userId: schema.teamMembers.userId }).from(schema.teamMembers).where(eq(schema.teamMembers.teamId, id)),
      db.select({ scope: schema.teamScopes.scope }).from(schema.teamScopes).where(eq(schema.teamScopes.teamId, id)),
    ]);
    const memberIds = memberships.map((membership) => membership.userId);
    const members = memberIds.length
      ? await db.select().from(schema.users).where(and(eq(schema.users.orgId, req.caller!.orgId), inArray(schema.users.id, memberIds)))
      : [];
    const teamScopes = scopes.map((row) => row.scope).filter((scope) => scope !== "*" && isValidScope(scope));
    return {
      ...team,
      scopes: teamScopes,
      members: members.map((user) => ({ id: user.id, email: user.email, role: user.role, disabledAt: user.disabledAt })),
      resources: await accessSummary(req.caller!.orgId, teamScopes),
    };
  }

  @Patch(":id")
  @RequireScope("users:write")
  async update(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const input = inputSchema.partial().refine((value) => Object.values(value).some((item) => item !== undefined), { message: "nothing to update" }).parse(body);
    const [team] = await db.select().from(schema.teams).where(and(eq(schema.teams.id, id), eq(schema.teams.orgId, req.caller!.orgId)));
    if (!team) throw new ApiError(404, "VALIDATION_ERROR", "team not found");
    if (input.name && input.name !== team.name) {
      const [existing] = await db.select({ id: schema.teams.id }).from(schema.teams).where(and(eq(schema.teams.orgId, req.caller!.orgId), eq(schema.teams.name, input.name)));
      if (existing) throw new ApiError(409, "VALIDATION_ERROR", "team name already exists");
    }
    await db.update(schema.teams).set(input).where(and(eq(schema.teams.id, id), eq(schema.teams.orgId, req.caller!.orgId)));
    await this.audit.log(req.caller!.orgId, "team.update", `team:${id}`, input, `${req.caller!.kind}:${req.caller!.id}`);
    return { ok: true };
  }

  @Delete(":id")
  @RequireScope("users:write")
  async remove(@Req() req: Request, @Param("id") id: string) {
    const [team] = await db.select({ id: schema.teams.id }).from(schema.teams).where(and(eq(schema.teams.id, id), eq(schema.teams.orgId, req.caller!.orgId)));
    if (!team) throw new ApiError(404, "VALIDATION_ERROR", "team not found");
    await db.transaction(async (tx) => {
      await tx.delete(schema.teamMembers).where(eq(schema.teamMembers.teamId, id));
      await tx.delete(schema.teamScopes).where(eq(schema.teamScopes.teamId, id));
      await tx.delete(schema.teams).where(and(eq(schema.teams.id, id), eq(schema.teams.orgId, req.caller!.orgId)));
    });
    await this.audit.log(req.caller!.orgId, "team.delete", `team:${id}`, undefined, `${req.caller!.kind}:${req.caller!.id}`);
    return { ok: true };
  }

  @Put(":id/scopes")
  @RequireScope("users:write")
  async setScopes(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    requirePermission(req, "users:scopes");
    const { scopes } = z.object({ scopes: z.array(z.string().refine((scope) => scope !== "*" && isValidScope(scope))).max(50) }).parse(body);
    if (new Set(scopes).size !== scopes.length) throw new ApiError(422, "VALIDATION_ERROR", "duplicate scope");
    if (!scopes.every((scope) => canDelegateScope(req.caller!.scopes, scope)))
      throw new ApiError(403, "FORBIDDEN", "team scopes must be within your own permissions");
    const [team] = await db.select({ id: schema.teams.id }).from(schema.teams).where(and(eq(schema.teams.id, id), eq(schema.teams.orgId, req.caller!.orgId)));
    if (!team) throw new ApiError(404, "VALIDATION_ERROR", "team not found");
    await db.transaction(async (tx) => {
      await tx.delete(schema.teamScopes).where(eq(schema.teamScopes.teamId, id));
      if (scopes.length) await tx.insert(schema.teamScopes).values(scopes.map((scope) => ({ id: randomUUID(), teamId: id, scope, createdAt: new Date() })));
    });
    await this.audit.log(req.caller!.orgId, "team.scopes.update", `team:${id}`, { scopes }, `${req.caller!.kind}:${req.caller!.id}`);
    return { ok: true, scopes };
  }

  @Post(":id/members")
  @RequireScope("users:roles")
  async addMember(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const { userId } = z.object({ userId: z.string().uuid() }).parse(body);
    const [team] = await db.select({ id: schema.teams.id }).from(schema.teams).where(and(eq(schema.teams.id, id), eq(schema.teams.orgId, req.caller!.orgId)));
    const [user] = await db.select().from(schema.users).where(and(eq(schema.users.id, userId), eq(schema.users.orgId, req.caller!.orgId)));
    if (!team || !user) throw new ApiError(404, "VALIDATION_ERROR", "team or user not found");
    if (user.disabledAt) throw new ApiError(403, "ACCOUNT_DISABLED", "cannot add a disabled member to a team");
    if ((user.isAdmin || user.role === "owner" || user.role === "admin") && !scopeAllows(req.caller!.scopes, "users:admin"))
      throw new ApiError(403, "FORBIDDEN", "users:admin permission required for organization administrators");
    if (req.caller!.kind === "user" && req.caller!.id === userId)
      throw new ApiError(403, "FORBIDDEN", "you cannot grant team access to yourself");
    const scopes = await db.select({ scope: schema.teamScopes.scope }).from(schema.teamScopes).where(eq(schema.teamScopes.teamId, id));
    if (!scopes.every((row) => canDelegateScope(req.caller!.scopes, row.scope)))
      throw new ApiError(403, "FORBIDDEN", "you cannot grant team permissions you do not hold");
    await db.insert(schema.teamMembers).values({ id: randomUUID(), teamId: id, userId, createdAt: new Date() }).onConflictDoNothing();
    await this.audit.log(req.caller!.orgId, "team.member.add", `team:${id}`, { userId }, `${req.caller!.kind}:${req.caller!.id}`);
    return { ok: true };
  }

  @Delete(":id/members/:userId")
  @RequireScope("users:roles")
  async removeMember(@Req() req: Request, @Param("id") id: string, @Param("userId") userId: string) {
    const [team] = await db.select({ id: schema.teams.id }).from(schema.teams).where(and(eq(schema.teams.id, id), eq(schema.teams.orgId, req.caller!.orgId)));
    if (!team) throw new ApiError(404, "VALIDATION_ERROR", "team not found");
    await db.delete(schema.teamMembers).where(and(eq(schema.teamMembers.teamId, id), eq(schema.teamMembers.userId, userId)));
    await this.audit.log(req.caller!.orgId, "team.member.remove", `team:${id}`, { userId }, `${req.caller!.kind}:${req.caller!.id}`);
    return { ok: true };
  }
}
