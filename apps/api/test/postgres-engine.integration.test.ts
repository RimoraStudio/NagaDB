import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { randomUUID } from "node:crypto";

const testUrl = process.env.TEST_POSTGRES_URL;
const parsed = testUrl ? new URL(testUrl) : undefined;

describe.skipIf(!testUrl)("PostgreSQL engine integration", () => {
  const conn = parsed ? {
    host: parsed.hostname,
    port: Number(parsed.port || 5432),
    adminUser: decodeURIComponent(parsed.username),
    adminPassword: decodeURIComponent(parsed.password),
    ssl: "disable" as const,
  } : null;
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  const database = `ndb_it_${suffix}`;
  const internalDatabase = `ndb_snap_it_${suffix}`;
  const role = `ndb_it_${suffix}_user`;
  const password = `test-${randomUUID()}`;
  let ownerClient: Client | undefined;
  let engine: typeof import("../src/engine/postgres");

  beforeAll(async () => {
    engine = await import("../src/engine/postgres");
    await engine.createRole(conn!, role, password);
    await engine.createDatabase(conn!, database, role);
    await engine.grantDb(conn!, database, role);
    await engine.createDatabase(conn!, internalDatabase);
    ownerClient = new Client({
      host: conn!.host,
      port: conn!.port,
      user: role,
      password,
      database,
      ssl: false,
    });
    await ownerClient.connect();
  });

  afterAll(async () => {
    await ownerClient?.end().catch(() => {});
    if (engine) {
      await engine.dropDatabase(conn!, internalDatabase).catch(() => {});
      await engine.dropDatabase(conn!, database).catch(() => {});
      await engine.dropRole(conn!, role).catch(() => {});
    }
  });

  it("sets the generated role as database owner", async () => {
    const admin = new Client({
      host: conn!.host,
      port: conn!.port,
      user: conn!.adminUser,
      password: conn!.adminPassword,
      database: "postgres",
      ssl: false,
    });
    await admin.connect();
    try {
      const result = await admin.query("SELECT pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = $1", [database]);
      expect(result.rows[0]?.owner).toBe(role);
    } finally {
      await admin.end();
    }
  });

  it("allows the generated role to create, alter, and drop its own objects", async () => {
    await ownerClient!.query("CREATE TABLE managed_permissions_test (id integer)");
    await ownerClient!.query("ALTER TABLE managed_permissions_test ADD COLUMN value text");
    await ownerClient!.query("DROP TABLE managed_permissions_test");
  });

  it("omits the maintenance database and NagaDB physical databases from user inventory", async () => {
    const databases = await engine.listDatabases(conn!);
    const names = databases.map((entry) => entry.name);
    expect(names).not.toContain("postgres");
    expect(names).not.toContain(internalDatabase);
    expect(names).toContain(database);
  });
});
