import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";

const url = process.env.TEST_MYSQL_URL;
const parsed = url ? new URL(url) : undefined;
if (process.env.REQUIRE_ADAPTER_INTEGRATION === "1" && !url)
  throw new Error("REQUIRE_ADAPTER_INTEGRATION=1 requires TEST_MYSQL_URL");

describe.skipIf(!parsed)("MySQL engine integration", () => {
  const conn = {
    host: parsed?.hostname ?? "localhost",
    port: Number(parsed?.port || 3306),
    adminUser: decodeURIComponent(parsed?.username ?? "root"),
    adminPassword: decodeURIComponent(parsed?.password ?? ""),
    ssl: "disable",
  };
  const database = `ndb_it_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const table = "adapter_smoke";
  let engine: typeof import("../src/engine/mysql");

  beforeAll(async () => {
    engine = await import("../src/engine/mysql");
    await engine.createDatabase(conn, database);
  });

  afterAll(async () => {
    if (engine) await engine.dropDatabase(conn, database).catch(() => {});
  });

  it("connects, provisions, inventories and round-trips table rows", async () => {
    const connection = await engine.testConnection(conn);
    expect(connection.ok).toBe(true);
    expect(connection.version).toBeTruthy();
    expect((await engine.listDatabases(conn)).map((entry) => entry.name)).toContain(database);

    await engine.createTable(conn, database, database, table, [
      { name: "id", type: "int", pk: true },
      { name: "value", type: "varchar(100)" },
    ]);
    expect(await engine.databaseIsEmpty(conn, database)).toBe(false);
    expect(await engine.insertRows(conn, database, database, table, [{ id: 1, value: "adapter-ok" }])).toEqual({ inserted: 1 });
    const result = await engine.listRows(conn, database, database, table, { limit: 10 });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ id: 1, value: "adapter-ok" });
  });

  it("fetches bounded pages without counting the table unless requested", async () => {
    await engine.insertRows(conn, database, database, table, [
      { id: 2, value: "two" },
      { id: 3, value: "three" },
    ]);
    const page = await engine.listRows(conn, database, database, table, { limit: 2, sort: "id" });
    expect(page.rows).toHaveLength(2);
    expect(page.hasMore).toBe(true);
    expect(page.total).toBeUndefined();

    const counted = await engine.listRows(conn, database, database, table, {
      limit: 2,
      sort: "id",
      includeTotal: true,
    });
    expect(counted.total).toBe(3);
  });
});
