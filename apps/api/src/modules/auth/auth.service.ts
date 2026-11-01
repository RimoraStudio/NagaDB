import { Injectable, UnauthorizedException } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import { eq, and, inArray, isNull, lt, gt, sql } from "drizzle-orm";
import { ApiError } from "@nagadb/shared";
import { db, schema } from "../../registry/db.js";
import { Caller, scopesForRole } from "../../common/request-context.js";
import { verifyPassword } from "../../common/crypto.js";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

@Injectable()
export class AuthService {
  newApiKey() {
    const key = `ndb_${randomBytes(24).toString("base64url")}`;
    return { key, hash: sha256(key), prefix: key.slice(0, 11) };
  }

  async resolveApiKey(raw: string): Promise<Caller | null> {
    if (!raw.startsWith("ndb_")) return null;
    const hash = sha256(raw);
    const [client] = await db
      .select()
      .from(schema.apiClients)
      .where(and(eq(schema.apiClients.keyHash, hash), isNull(schema.apiClients.revokedAt)));
    if (!client) return null;
    await db.update(schema.apiClients).set({ lastUsedAt: new Date() }).where(eq(schema.apiClients.id, client.id));
    return {
      kind: "client",
      id: client.id,
      orgId: client.orgId,
      scopes: JSON.parse(client.scopes),
    };
  }

  async login(email: string, password: string) {
    // Accounts are represented by one user row per organization. Match credentials
    // across those rows, then prefer the platform-admin membership when applicable.
    const accounts = await db
      .select()
      .from(schema.users)
      .where(sql`lower(${schema.users.email}) = ${email.trim().toLowerCase()}`);
    const matching = accounts.filter((account) => verifyPassword(password, account.passwordHash));
    const user = matching
      .filter((account) => !account.disabledAt)
      .sort((a, b) => Number(b.isAdmin) - Number(a.isAdmin))[0];
    if (!user && matching.length) throw new ApiError(403, "ACCOUNT_DISABLED", "account disabled");
    if (!user)
      throw new UnauthorizedException({ error: "Invalid credentials", code: "UNAUTHORIZED" });
    return { token: await this.createSession(user.id), user: { id: user.id, email: user.email, role: user.role, orgId: user.orgId } };
  }

  private async createSession(userId: string) {
    const token = randomBytes(32).toString("base64url");
    await db.insert(schema.sessions).values({
      token,
      userId,
      expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 7),
      createdAt: new Date(),
    });
    return token;
  }

  async listOrgs(userId: string) {
    const [me] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
    if (!me) return [];
    const siblings = await db.select().from(schema.users).where(and(eq(schema.users.email, me.email), isNull(schema.users.disabledAt)));
    const orgs = await db.select().from(schema.orgs);
    return siblings.map((u) => {
      const o = orgs.find((o) => o.id === u.orgId);
      return { id: o!.id, name: o!.name, slug: o!.slug, plan: o!.plan, role: u.role, current: u.id === me.id };
    });
  }

  async switchOrg(userId: string, orgId: string) {
    const [me] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
    if (!me || me.disabledAt) throw new UnauthorizedException({ error: "user not found", code: "UNAUTHORIZED" });
    const [target] = await db
      .select()
      .from(schema.users)
      .where(and(eq(schema.users.email, me.email), eq(schema.users.orgId, orgId), isNull(schema.users.disabledAt)));
    if (!target) throw new UnauthorizedException({ error: "no membership in that org", code: "FORBIDDEN" });
    return { token: await this.createSession(target.id), user: { id: target.id, email: target.email, role: target.role, orgId: target.orgId } };
  }

  async resolveSession(token: string): Promise<Caller | null> {
    const [s] = await db
      .select()
      .from(schema.sessions)
      .where(and(eq(schema.sessions.token, token), gt(schema.sessions.expiresAt, new Date())));
    if (!s) return null;
    const [user] = await db.select().from(schema.users).where(eq(schema.users.id, s.userId));
    if (!user || user.disabledAt) return null;
    const extra = user.extraScopes ? (JSON.parse(user.extraScopes) as string[]) : [];
    const memberships = await db.select({ teamId: schema.teamMembers.teamId }).from(schema.teamMembers).where(eq(schema.teamMembers.userId, user.id));
    const teamIds = memberships.map((m) => m.teamId);
    const teams = teamIds.length
      ? await db.select({ id: schema.teams.id }).from(schema.teams).where(and(eq(schema.teams.orgId, user.orgId), inArray(schema.teams.id, teamIds)))
      : [];
    const teamIdsInOrg = teams.map((t) => t.id);
    const teamGrants = teamIdsInOrg.length
      ? (await db.select({ scope: schema.teamScopes.scope }).from(schema.teamScopes).where(inArray(schema.teamScopes.teamId, teamIdsInOrg))).map((x) => x.scope)
      : [];
    return {
      kind: "user",
      id: user.id,
      orgId: user.orgId,
      role: user.role,
      email: user.email,
      isAdmin: user.isAdmin,
      scopes: scopesForRole(user.role, [...extra, ...teamGrants]),
    };
  }

  async logout(token: string) {
    await db.delete(schema.sessions).where(eq(schema.sessions.token, token));
  }

  async pruneExpired() {
    await db.delete(schema.sessions).where(lt(schema.sessions.expiresAt, new Date()));
  }
}
