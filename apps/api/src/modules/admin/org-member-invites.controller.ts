import { Body, Controller, Delete, Get, Param, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, count, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { ApiError } from "@nagadb/shared";
import { db, schema } from "../../registry/db.js";
import { hashPassword, verifyPassword } from "../../common/crypto.js";
import { AuditService } from "../audit/audit.service.js";
import { PlanService } from "../plans/plan.service.js";
import { Public } from "../auth/public.decorator.js";
import { isCommunity } from "../../common/edition.js";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const normalizeEmail = (value: string) => value.trim().toLowerCase();
const inviteRole = z.enum(["admin", "member", "viewer", "billing"]);

function requirePlatformAdmin(req: Request) {
  if (!req.caller?.isAdmin) throw new ApiError(403, "FORBIDDEN", "platform admin required");
}

const activeInviteWhere = (tokenHash: string, now: Date) =>
  and(
    eq(schema.orgMemberInvites.tokenHash, tokenHash),
    isNull(schema.orgMemberInvites.acceptedAt),
    isNull(schema.orgMemberInvites.revokedAt),
    gt(schema.orgMemberInvites.expiresAt, now),
  );

@Controller("v1")
export class OrgMemberInvitesController {
  constructor(
    private plans: PlanService,
    private audit: AuditService,
  ) {}

  @Get("admin/orgs/:id/member-invites")
  async list(@Req() req: Request, @Param("id") id: string) {
    requirePlatformAdmin(req);
    const orgId = z.string().uuid().parse(id);
    const [org] = await db.select({ id: schema.orgs.id }).from(schema.orgs).where(eq(schema.orgs.id, orgId));
    if (!org) throw new ApiError(404, "VALIDATION_ERROR", "organization not found");
    const now = new Date();
    const rows = await db
      .select()
      .from(schema.orgMemberInvites)
      .where(
        and(
          eq(schema.orgMemberInvites.orgId, orgId),
          isNull(schema.orgMemberInvites.acceptedAt),
          isNull(schema.orgMemberInvites.revokedAt),
          gt(schema.orgMemberInvites.expiresAt, now),
        ),
      )
      .orderBy(desc(schema.orgMemberInvites.createdAt))
      .limit(100);
    return rows.map(({ id: inviteId, email, role, expiresAt, createdAt }) => ({ id: inviteId, email, role, expiresAt, createdAt }));
  }

  @Post("admin/orgs/:id/member-invites")
  async create(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    requirePlatformAdmin(req);
    const orgId = z.string().uuid().parse(id);
    const input = z
      .object({
        email: z.string().trim().email().max(254).transform(normalizeEmail),
        role: inviteRole.default("member"),
        expiresInHours: z.number().int().min(1).max(24 * 30).default(24 * 7),
      })
      .parse(body);
    const [org] = await db.select({ id: schema.orgs.id }).from(schema.orgs).where(eq(schema.orgs.id, orgId));
    if (!org) throw new ApiError(404, "VALIDATION_ERROR", "organization not found");

    const normalizedEmail = sql`lower(${schema.users.email}) = ${input.email}`;
    const [existingMember] = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(and(eq(schema.users.orgId, orgId), normalizedEmail));
    if (existingMember) throw new ApiError(409, "MEMBER_EXISTS", "this email already has an account in the organization");

    await this.plans.assertCan(orgId, "seats");
    const token = randomBytes(32).toString("base64url");
    const now = new Date();
    const expiresAt = new Date(now.getTime() + input.expiresInHours * 60 * 60_000);
    const inviteId = randomUUID();

    await db.transaction(async (tx) => {
      // Keep only one live link per organization and email. The token is never stored in plaintext.
      await tx
        .update(schema.orgMemberInvites)
        .set({ revokedAt: now })
        .where(
          and(
            eq(schema.orgMemberInvites.orgId, orgId),
            eq(schema.orgMemberInvites.email, input.email),
            isNull(schema.orgMemberInvites.acceptedAt),
            isNull(schema.orgMemberInvites.revokedAt),
          ),
        );
      await tx.insert(schema.orgMemberInvites).values({
        id: inviteId,
        orgId,
        email: input.email,
        role: input.role,
        tokenHash: sha256(token),
        createdBy: req.caller!.id,
        expiresAt,
        createdAt: now,
      });
    });

    await this.audit.log(
      req.caller!.orgId,
      "admin.member_invite.create",
      `org:${orgId}`,
      { inviteId, email: input.email, role: input.role, expiresAt },
      `user:${req.caller!.id}`,
    );
    return { id: inviteId, email: input.email, role: input.role, expiresAt, token };
  }

  @Delete("admin/orgs/:id/member-invites/:inviteId")
  async revoke(@Req() req: Request, @Param("id") id: string, @Param("inviteId") inviteId: string) {
    requirePlatformAdmin(req);
    const orgId = z.string().uuid().parse(id);
    const [invite] = await db
      .select()
      .from(schema.orgMemberInvites)
      .where(and(eq(schema.orgMemberInvites.id, inviteId), eq(schema.orgMemberInvites.orgId, orgId)));
    if (!invite) throw new ApiError(404, "INVALID_INVITE", "invite not found");
    if (invite.acceptedAt) throw new ApiError(409, "INVALID_INVITE", "accepted invites cannot be revoked");
    if (invite.revokedAt) throw new ApiError(409, "INVALID_INVITE", "invite is already revoked");
    const now = new Date();
    const [revoked] = await db
      .update(schema.orgMemberInvites)
      .set({ revokedAt: now })
      .where(
        and(
          eq(schema.orgMemberInvites.id, inviteId),
          eq(schema.orgMemberInvites.orgId, orgId),
          isNull(schema.orgMemberInvites.acceptedAt),
          isNull(schema.orgMemberInvites.revokedAt),
          gt(schema.orgMemberInvites.expiresAt, now),
        ),
      )
      .returning({ id: schema.orgMemberInvites.id });
    if (!revoked) throw new ApiError(409, "INVALID_INVITE", "invite is no longer active");
    await this.audit.log(
      req.caller!.orgId,
      "admin.member_invite.revoke",
      `org:${orgId}`,
      { inviteId, email: invite.email },
      `user:${req.caller!.id}`,
    );
    return { ok: true };
  }

  @Get("member-invites/:token")
  @Public()
  async preview(@Req() req: Request, @Param("token") rawToken: string) {
    const token = z.string().min(32).max(128).parse(rawToken);
    const [invite] = await db
      .select()
      .from(schema.orgMemberInvites)
      .where(activeInviteWhere(sha256(token), new Date()));
    if (!invite) throw new ApiError(404, "INVALID_INVITE", "invite is invalid, expired, or already used");
    const [org] = await db.select({ name: schema.orgs.name }).from(schema.orgs).where(eq(schema.orgs.id, invite.orgId));
    if (!org) throw new ApiError(404, "INVALID_INVITE", "invite is invalid, expired, or already used");
    return {
      email: invite.email,
      role: invite.role,
      orgName: org.name,
      expiresAt: invite.expiresAt,
      signedInEmail: req.caller?.kind === "user" ? req.caller.email : null,
    };
  }

  @Post("member-invites/accept")
  @Public()
  async accept(@Req() req: Request, @Body() body: unknown) {
    const input = z
      .object({
        token: z.string().min(32).max(128),
        password: z.string().min(8).max(200).optional(),
      })
      .parse(body);
    const tokenHash = sha256(input.token);
    const now = new Date();
    const [preview] = await db.select().from(schema.orgMemberInvites).where(activeInviteWhere(tokenHash, now));
    if (!preview) throw new ApiError(404, "INVALID_INVITE", "invite is invalid, expired, or already used");
    await this.plans.assertCan(preview.orgId, "seats");
    const seatLimits = isCommunity ? undefined : (await this.plans.limits(preview.orgId)).limits;

    const member = await db.transaction(async (tx) => {
      const [invite] = await tx.select().from(schema.orgMemberInvites).where(activeInviteWhere(tokenHash, new Date()));
      if (!invite) throw new ApiError(404, "INVALID_INVITE", "invite is invalid, expired, or already used");

      // Claim the invite before creating a membership. The transaction rolls this back if
      // validation or insertion fails, while a concurrent acceptance can no longer pass.
      const [claimed] = await tx
        .update(schema.orgMemberInvites)
        .set({ acceptedAt: now })
        .where(activeInviteWhere(tokenHash, now))
        .returning({ id: schema.orgMemberInvites.id });
      if (!claimed) throw new ApiError(409, "INVALID_INVITE", "invite is no longer available");

      // The claim write serializes competing SQLite acceptance transactions. Recheck
      // the seat limit in this transaction so two valid invites cannot exceed the plan.
      if (seatLimits) {
        const [seats] = await tx
          .select({ n: count() })
          .from(schema.users)
          .where(and(eq(schema.users.orgId, invite.orgId), isNull(schema.users.disabledAt)));
        if (seats.n >= seatLimits.maxSeats)
          throw new ApiError(402, "PLAN_LIMIT", `plan limit reached: seats (${seats.n}/${seatLimits.maxSeats})`);
      }

      const normalizedEmail = sql`lower(${schema.users.email}) = ${invite.email}`;
      const [existingMember] = await tx
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(and(eq(schema.users.orgId, invite.orgId), normalizedEmail));
      if (existingMember) throw new ApiError(409, "MEMBER_EXISTS", "this email already has an account in the organization");

      const accounts = await tx.select().from(schema.users).where(normalizedEmail);
      const activeAccounts = accounts.filter((account) => !account.disabledAt);
      if (accounts.length && !activeAccounts.length) throw new ApiError(403, "ACCOUNT_DISABLED", "this account is disabled");

      let existingAccount = req.caller?.kind === "user"
        ? activeAccounts.find((account) => account.id === req.caller!.id)
        : undefined;
      if (req.caller?.kind === "user" && !existingAccount)
        throw new ApiError(403, "FORBIDDEN", "sign in with the email address this invite was sent to");
      if (!existingAccount && activeAccounts.length && input.password)
        existingAccount = activeAccounts.find((account) => verifyPassword(input.password!, account.passwordHash));
      if (!existingAccount && activeAccounts.length)
        throw new ApiError(401, "UNAUTHORIZED", "sign in to your existing NagaDB account to accept this invite");
      if (!existingAccount && !input.password)
        throw new ApiError(400, "VALIDATION_ERROR", "choose a password to create your NagaDB account");

      const [created] = await tx
        .insert(schema.users)
        .values({
          id: randomUUID(),
          orgId: invite.orgId,
          email: existingAccount?.email ?? invite.email,
          passwordHash: existingAccount ? existingAccount.passwordHash : hashPassword(input.password!),
          role: invite.role,
          // Instance admin privilege is never granted through an organization invite.
          isAdmin: false,
          createdAt: now,
        })
        .onConflictDoNothing()
        .returning({ id: schema.users.id, email: schema.users.email, role: schema.users.role, orgId: schema.users.orgId });
      if (!created) throw new ApiError(409, "MEMBER_EXISTS", "this email already has an account in the organization");
      return created;
    });

    await this.audit.log(member.orgId, "member.invite.accepted", `user:${member.id}`, { email: member.email }, `user:${member.id}`);
    return { ok: true, email: member.email, role: member.role };
  }
}
