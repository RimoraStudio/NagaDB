import { beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

process.env.SQLITE_PATH = join(mkdtempSync(join(tmpdir(), "nagadb-test-")), "test.db");

let db: typeof import("../src/registry/db").db;
let schema: typeof import("../src/registry/db").schema;
let migrate: typeof import("../src/registry/db").migrate;
let DatabasesService: typeof import("../src/modules/databases/databases.service").DatabasesService;
let NotificationsService: typeof import("../src/modules/notifications/notifications.service").NotificationsService;
let encrypt: typeof import("../src/common/crypto").encrypt;

const orgA = randomUUID();
const orgB = randomUUID();
const serverId = randomUUID();
const dbA = randomUUID();
const dbB = randomUUID();
const snapA = randomUUID();
const snapB = randomUUID();

beforeAll(async () => {
  ({ db, schema, migrate } = await import("../src/registry/db"));
  ({ DatabasesService } = await import("../src/modules/databases/databases.service"));
  ({ NotificationsService } = await import("../src/modules/notifications/notifications.service"));
  ({ encrypt } = await import("../src/common/crypto"));
  await migrate();

  await db.insert(schema.orgs).values([
    { id: orgA, name: "Org A", slug: "org-a", plan: "free", createdAt: new Date() },
    { id: orgB, name: "Org B", slug: "org-b", plan: "free", createdAt: new Date() },
  ]);
  await db.insert(schema.servers).values({
    id: serverId,
    orgId: orgA,
    name: "pg",
    engine: "postgres",
    host: "127.0.0.1",
    port: 1,
    adminUser: "postgres",
    adminPasswordEnc: encrypt("pw"),
    ssl: "disable",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await db.insert(schema.databases).values([
    {
      id: dbA,
      orgId: orgA,
      key: "appdb",
      nameKey: "appdb",
      serverId,
      database: "ndb_appdb_db",
      dbUser: "ndb_appdb_user",
      dbPasswordEnc: "x",
      status: "active",
      createdAt: new Date(),
    },
    {
      id: dbB,
      orgId: orgB,
      key: "appdb",
      nameKey: "appdb",
      serverId,
      database: "ndb_appdb_db",
      dbUser: "ndb_appdb_user",
      dbPasswordEnc: "x",
      status: "active",
      createdAt: new Date(),
    },
  ]);
  await db.insert(schema.snapshots).values([
    { id: snapA, orgId: orgA, serverId, databaseId: dbA, label: "before migration", physicalName: "ndb_snap_aaa", sizeBytes: 1024, createdAt: new Date() },
    { id: snapB, orgId: orgB, serverId, databaseId: dbB, label: "foreign", physicalName: "ndb_snap_bbb", sizeBytes: 2048, createdAt: new Date() },
  ]);
});

describe("snapshots", () => {
  it("lists snapshots scoped to the org's database", async () => {
    const svc = new DatabasesService(new NotificationsService());
    const rows = await svc.listSnapshots(orgA, "appdb");
    expect(rows.map((r: any) => r.id)).toEqual([snapA]);
    expect(rows[0].sizeBytes).toBe(1024);
  });

  it("does not leak snapshots across orgs with the same db key", async () => {
    const svc = new DatabasesService(new NotificationsService());
    const rows = await svc.listSnapshots(orgB, "appdb");
    expect(rows.map((r: any) => r.id)).toEqual([snapB]);
  });

  it("rejects delete of a snapshot owned by another org", async () => {
    const svc = new DatabasesService(new NotificationsService());
    await expect(svc.deleteSnapshot(orgA, "appdb", snapB)).rejects.toMatchObject({ status: 404 });
    const [still] = await db.select().from(schema.snapshots);
    expect(still.id).toBeTruthy();
  });

  it("deleteSnapshot removes the registry row even when the physical drop fails", async () => {
    const svc = new DatabasesService(new NotificationsService());
    await svc.deleteSnapshot(orgA, "appdb", snapA);
    const rows = await db.select().from(schema.snapshots);
    expect(rows.map((r) => r.id)).toEqual([snapB]);
  });
});
