import { beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

process.env.SQLITE_PATH = join(mkdtempSync(join(tmpdir(), "nagadb-test-")), "test.db");

let db: typeof import("../src/registry/db").db;
let schema: typeof import("../src/registry/db").schema;
let migrate: typeof import("../src/registry/db").migrate;
let AuthService: typeof import("../src/modules/auth/auth.service").AuthService;

const orgA = randomUUID();
const orgB = randomUUID();
const serverId = randomUUID();
const userId = randomUUID();
const sessionToken = "test-session-token";

beforeAll(async () => {
  ({ db, schema, migrate } = await import("../src/registry/db"));
  ({ AuthService } = await import("../src/modules/auth/auth.service"));
  await migrate();

  await db.insert(schema.orgs).values([
    { id: orgA, name: "Org A", slug: "org-a", plan: "free", createdAt: new Date() },
    { id: orgB, name: "Org B", slug: "org-b", plan: "free", createdAt: new Date() },
  ]);
  await db.insert(schema.users).values({
    id: userId,
    orgId: orgA,
    email: "member@a.dev",
    passwordHash: "unused",
    role: "member",
    extraScopes: JSON.stringify(["databases:write@db:directdb"]),
    createdAt: new Date(),
  });
  const teamId = randomUUID();
  await db.insert(schema.teams).values({ id: teamId, orgId: orgA, name: "Engineering", createdAt: new Date() });
  await db.insert(schema.teamMembers).values({ id: randomUUID(), teamId, userId, createdAt: new Date() });
  await db.insert(schema.teamScopes).values({ id: randomUUID(), teamId, scope: `servers:read@server:${serverId}`, createdAt: new Date() });

  const foreignTeam = randomUUID();
  await db.insert(schema.teams).values({ id: foreignTeam, orgId: orgB, name: "Other Org", createdAt: new Date() });
  await db.insert(schema.teamMembers).values({ id: randomUUID(), teamId: foreignTeam, userId, createdAt: new Date() });
  await db.insert(schema.teamScopes).values({ id: randomUUID(), teamId: foreignTeam, scope: "billing:write", createdAt: new Date() });

  await db.insert(schema.sessions).values({
    token: sessionToken,
    userId,
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
  });
});

describe("resolveSession team scopes", () => {
  it("unions role, direct, and team scopes", async () => {
    const caller = await new AuthService().resolveSession(sessionToken);
    expect(caller).not.toBeNull();
    expect(caller!.orgId).toBe(orgA);
    expect(caller!.scopes).toContain("servers:create");
    expect(caller!.scopes).toContain("databases:write@db:directdb");
    expect(caller!.scopes).toContain(`servers:read@server:${serverId}`);
  });

  it("ignores teams belonging to a different org", async () => {
    const caller = await new AuthService().resolveSession(sessionToken);
    expect(caller!.scopes).not.toContain("billing:write");
  });

  it("server team grant cascades to databases on that server only", async () => {
    const caller = await new AuthService().resolveSession(sessionToken);
    const { scopeAllows } = await import("@nagadb/shared");
    expect(scopeAllows(caller!.scopes, "databases:read", { serverId, dbKey: "anything" })).toBe(true);
    expect(scopeAllows(caller!.scopes, "databases:write", { serverId, dbKey: "anything" })).toBe(false);
    expect(scopeAllows(caller!.scopes, "servers:read", { serverId: randomUUID() })).toBe(false);
    expect(scopeAllows(caller!.scopes, "databases:write", { serverId, dbKey: "directdb" })).toBe(true);
  });

  it("rejects expired and unknown sessions", async () => {
    const auth = new AuthService();
    expect(await auth.resolveSession("nonexistent")).toBeNull();
    await db.insert(schema.sessions).values({
      token: "expired-token",
      userId,
      expiresAt: new Date(Date.now() - 60_000),
      createdAt: new Date(),
    });
    expect(await auth.resolveSession("expired-token")).toBeNull();
  });
});
