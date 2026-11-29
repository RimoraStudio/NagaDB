import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { randomUUID } from "node:crypto";

const testUrl = process.env.TEST_POSTGRES_URL;
const parsed = testUrl ? new URL(testUrl) : undefined;
if (process.env.REQUIRE_ADAPTER_INTEGRATION === "1" && !testUrl)
  throw new Error("REQUIRE_ADAPTER_INTEGRATION=1 requires TEST_POSTGRES_URL");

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
  const existingTable = `managed_permissions_existing_${suffix}`;
  const existingSequence = `managed_permissions_existing_seq_${suffix}`;
  const futureTable = `managed_permissions_future_${suffix}`;
  const futureSequence = `managed_permissions_future_seq_${suffix}`;
  const paginationTable = `table_rows_pagination_${suffix}`;
  let ownerClient: Client | undefined;
  let migrationClient: Client | undefined;
  let engine: typeof import("../src/engine/postgres");

  beforeAll(async () => {
    engine = await import("../src/engine/postgres");
    await engine.createRole(conn!, role, password);
    await engine.createDatabase(conn!, database, role);
    await engine.grantDb(conn!, database, role);
    await engine.createDatabase(conn!, internalDatabase);
    migrationClient = new Client({
      host: conn!.host,
      port: conn!.port,
      user: conn!.adminUser,
      password: conn!.adminPassword,
      database,
      ssl: false,
    });
    await migrationClient.connect();
    await migrationClient.query(`CREATE TABLE public.${existingTable} (id integer, value text)`);
    await migrationClient.query(`CREATE SEQUENCE public.${existingSequence}`);
    await engine.grantTablePrivileges(conn!, database, role, "all");
    await migrationClient.query(`CREATE TABLE public.${futureTable} (id integer, value text)`);
    await migrationClient.query(`CREATE SEQUENCE public.${futureSequence}`);
    await migrationClient.query(`CREATE TABLE public.${paginationTable} (id integer PRIMARY KEY, value text)`);
    await migrationClient.query(`INSERT INTO public.${paginationTable} VALUES (1, 'one'), (2, 'two'), (3, 'three')`);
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
    await migrationClient?.end().catch(() => {});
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

  it("fetches a bounded page without counting the table unless requested", async () => {
    const page = await engine.listRows(conn!, database, "public", paginationTable, {
      limit: 2,
      sort: "id",
      dir: "asc",
    });
    expect(page.rows.map((row: any) => row.id)).toEqual([1, 2]);
    expect(page.hasMore).toBe(true);
    expect(page.total).toBeUndefined();

    const counted = await engine.listRows(conn!, database, "public", paginationTable, {
      limit: 2,
      sort: "id",
      dir: "asc",
      includeTotal: true,
    });
    expect(counted.total).toBe(3);
  });

  it("allows the generated role to create, alter, and drop its own objects", async () => {
    await ownerClient!.query("CREATE TABLE managed_permissions_test (id integer)");
    await ownerClient!.query("ALTER TABLE managed_permissions_test ADD COLUMN value text");
    await ownerClient!.query("DROP TABLE managed_permissions_test");
  });

  it("grants DML and sequence privileges on existing objects", async () => {
    await ownerClient!.query(`INSERT INTO public.${existingTable} (id, value) VALUES (1, 'before')`);
    await ownerClient!.query(`UPDATE public.${existingTable} SET value = 'updated' WHERE id = 1`);
    const rows = await ownerClient!.query(`SELECT value FROM public.${existingTable} WHERE id = 1`);
    expect(rows.rows[0]?.value).toBe("updated");
    await ownerClient!.query(`DELETE FROM public.${existingTable} WHERE id = 1`);
    await ownerClient!.query(`SELECT nextval('public.${existingSequence}')`);
    await ownerClient!.query(`SELECT currval('public.${existingSequence}')`);
    await ownerClient!.query(`SELECT setval('public.${existingSequence}', 20)`);
  });

  it("applies postgres default privileges to objects created after the grants", async () => {
    await ownerClient!.query(`INSERT INTO public.${futureTable} (id, value) VALUES (1, 'before')`);
    await ownerClient!.query(`UPDATE public.${futureTable} SET value = 'updated' WHERE id = 1`);
    const rows = await ownerClient!.query(`SELECT value FROM public.${futureTable} WHERE id = 1`);
    expect(rows.rows[0]?.value).toBe("updated");
    await ownerClient!.query(`DELETE FROM public.${futureTable} WHERE id = 1`);
    await ownerClient!.query(`SELECT nextval('public.${futureSequence}')`);
    await ownerClient!.query(`SELECT currval('public.${futureSequence}')`);
    await ownerClient!.query(`SELECT setval('public.${futureSequence}', 20)`);
  });

  it("omits the maintenance database and NagaDB physical databases from user inventory", async () => {
    const databases = await engine.listDatabases(conn!);
    const names = databases.map((entry) => entry.name);
    expect(names).not.toContain("postgres");
    expect(names).not.toContain(internalDatabase);
    expect(names).toContain(database);
  });
});
