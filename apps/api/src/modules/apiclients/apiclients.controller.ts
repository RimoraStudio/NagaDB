import { Body, Controller, Delete, Get, Param, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { ApiError, canDelegateScope, createApiClientSchema } from "@nagadb/shared";
import { db, schema } from "../../registry/db.js";
import { AuthService } from "../auth/auth.service.js";
import { PlanService } from "../plans/plan.service.js";
import { AuditService } from "../audit/audit.service.js";
import { RequireScope } from "../auth/scopes.decorator.js";
import { actor } from "../servers/servers.controller.js";

@Controller("v1/apiclients")
export class ApiClientsController {
  constructor(
    private auth: AuthService,
    private plans: PlanService,
    private audit: AuditService,
  ) {}

  @Get()
  @RequireScope("clients:read")
  async list(@Req() req: Request) {
    const rows = await db
      .select()
      .from(schema.apiClients)
      .where(eq(schema.apiClients.orgId, req.caller!.orgId));
    return rows.map((c) => ({
      id: c.id,
      name: c.name,
      keyPrefix: c.keyPrefix,
      scopes: JSON.parse(c.scopes),
      createdAt: c.createdAt,
      revokedAt: c.revokedAt,
      lastUsedAt: c.lastUsedAt,
    }));
  }

  @Post()
  @RequireScope("clients:write")
  async create(@Req() req: Request, @Body() body: unknown) {
    await this.plans.assertCan(req.caller!.orgId, "apiClients");
    const input = createApiClientSchema.parse(body);
    if (!input.scopes.every((scope) => scope === "*" ? req.caller!.scopes.includes("*") : canDelegateScope(req.caller!.scopes, scope)))
      throw new ApiError(403, "FORBIDDEN", "API keys cannot receive permissions you do not hold");
    const { key, hash, prefix } = this.auth.newApiKey();
    const [c] = await db
      .insert(schema.apiClients)
      .values({
        id: randomUUID(),
        orgId: req.caller!.orgId,
        name: input.name,
        keyHash: hash,
        keyPrefix: prefix,
        scopes: JSON.stringify(input.scopes),
        createdAt: new Date(),
      })
      .returning();
    await this.audit.log(req.caller!.orgId, "apiclient.create", c.id, { name: c.name }, actor(req));
    return { id: c.id, name: c.name, key, scopes: input.scopes };
  }

  @Delete(":id")
  @RequireScope("clients:write")
  async revoke(@Req() req: Request, @Param("id") id: string) {
    const [c] = await db
      .select()
      .from(schema.apiClients)
      .where(and(eq(schema.apiClients.id, id), eq(schema.apiClients.orgId, req.caller!.orgId)));
    if (!c) throw new ApiError(404, "VALIDATION_ERROR", "client not found");
    await db.update(schema.apiClients).set({ revokedAt: new Date() }).where(eq(schema.apiClients.id, id));
    await this.audit.log(req.caller!.orgId, "apiclient.revoke", id, undefined, actor(req));
    return { ok: true };
  }
}
