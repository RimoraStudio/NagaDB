import { Body, Controller, Get, Param, Patch, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { ApiError, createUserSchema, SCOPES } from "@nagadb/shared";
import { z } from "zod";
import { db, schema } from "../../registry/db.js";
import { hashPassword } from "../../common/crypto.js";
import { PlanService } from "../plans/plan.service.js";
import { RequireScope } from "../auth/scopes.decorator.js";

const SCOPE_RE = new RegExp(
  `^(${SCOPES.map((s) => s.replace("*", "\\*")).join("|")})(@server:[a-f0-9-]{36}|@db:[a-z][a-z0-9_-]{1,30})?$`,
);

const pub = (u: typeof schema.users.$inferSelect) => ({
  id: u.id,
  email: u.email,
  role: u.role,
  extraScopes: u.extraScopes ? (JSON.parse(u.extraScopes) as string[]) : [],
  createdAt: u.createdAt,
  disabledAt: u.disabledAt,
});

@Controller("v1/users")
export class UsersController {
  constructor(private plans: PlanService) {}

  @Get()
  @RequireScope("users:read")
  async list(@Req() req: Request) {
    const rows = await db.select().from(schema.users).where(eq(schema.users.orgId, req.caller!.orgId));
    return rows.map(pub);
  }

  @Post()
  @RequireScope("users:write")
  async create(@Req() req: Request, @Body() body: unknown) {
    await this.plans.assertCan(req.caller!.orgId, "seats");
    const input = createUserSchema.parse(body);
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
    return pub(u);
  }

  @Patch(":id")
  @RequireScope("users:write")
  async update(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const input = z
      .object({
        role: z.enum(["owner", "admin", "member", "viewer", "billing"]).optional(),
        disabled: z.boolean().optional(),
        password: z.string().min(8).optional(),
        extraScopes: z.array(z.string().regex(SCOPE_RE)).max(50).optional(),
      })
      .parse(body);
    const [u] = await db
      .select()
      .from(schema.users)
      .where(and(eq(schema.users.id, id), eq(schema.users.orgId, req.caller!.orgId)));
    if (!u) throw new ApiError(404, "VALIDATION_ERROR", "user not found");
    const [row] = await db
      .update(schema.users)
      .set({
        role: input.role ?? u.role,
        disabledAt: input.disabled === undefined ? u.disabledAt : input.disabled ? new Date() : null,
        passwordHash: input.password ? hashPassword(input.password) : u.passwordHash,
        extraScopes: input.extraScopes === undefined ? u.extraScopes : JSON.stringify(input.extraScopes),
      })
      .where(eq(schema.users.id, id))
      .returning();
    return pub(row);
  }
}
