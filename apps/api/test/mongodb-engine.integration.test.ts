import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MongoClient } from "mongodb";
import { randomUUID } from "node:crypto";

const uri = process.env.TEST_MONGODB_URI;
const parsed = uri ? new URL(uri) : undefined;
if (process.env.REQUIRE_ADAPTER_INTEGRATION === "1" && !uri)
  throw new Error("REQUIRE_ADAPTER_INTEGRATION=1 requires TEST_MONGODB_URI");

describe.skipIf(!parsed)("MongoDB engine integration", () => {
  const database = `ndb_it_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const provisionDatabase = `ndb_prov_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const cloneDatabase = `ndb_clone_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const collection = "adapter_smoke";
  const conn = {
    host: parsed?.hostname ?? "localhost",
    port: Number(parsed?.port || 27017),
    adminUser: decodeURIComponent(parsed?.username ?? ""),
    adminPassword: decodeURIComponent(parsed?.password ?? ""),
    ssl: parsed?.searchParams.get("tls") === "true" || parsed?.searchParams.get("ssl") === "true" ? "require" : "disable",
    mongoOptions: {
      hosts: [parsed?.host ?? "localhost:27017"],
      authSource: parsed?.searchParams.get("authSource") ?? "admin",
      ...(parsed?.searchParams.get("replicaSet") ? { replicaSet: parsed.searchParams.get("replicaSet")! } : {}),
    },
  };
  let engine: typeof import("../src/engine/mongodb");

  beforeAll(async () => {
    engine = await import("../src/engine/mongodb");
  });

  afterAll(async () => {
    if (!parsed) return;
    const client = new MongoClient(uri!);
    try {
      await client.connect();
      await client.db(database).dropDatabase();
      await client.db(provisionDatabase).dropDatabase();
      await client.db(cloneDatabase).dropDatabase();
    } catch {
      // The integration endpoint may have become unavailable during cleanup.
    } finally {
      await client.close().catch(() => {});
    }
  });

  it("connects, inventories collections and creates, reads, replaces and deletes documents", async () => {
    const connection = await engine.testConnection(conn);
    expect(connection.ok).toBe(true);
    expect(connection.version).toBeTruthy();
    const info = await engine.serverInfo(conn);
    expect(info.xacts.deadlocks).toBe(0);
    expect(info.topDatabases).toBeInstanceOf(Array);

    const inserted = await engine.insertDocument(conn, database, collection, '{"_id":"smoke","value":"before"}');
    expect(inserted.id).toContain("smoke");
    expect((await engine.listCollections(conn, database)).map((entry) => entry.name)).toContain(collection);
    const page = await engine.listDocuments(conn, database, collection, { limit: 10 });
    expect(page.documents).toHaveLength(1);
    expect(page.documents[0].document).toContain("before");

    await engine.replaceDocument(conn, database, collection, inserted.id, '{"_id":"smoke","value":"after"}');
    expect((await engine.listDocuments(conn, database, collection, { limit: 10 })).documents[0].document).toContain("after");
    await engine.deleteDocument(conn, database, collection, inserted.id);
    expect((await engine.listDocuments(conn, database, collection, { limit: 10 })).documents).toHaveLength(0);
  });

  it("materializes a database by creating its initial collection", async () => {
    await engine.createDatabase(conn, provisionDatabase, "initial_collection");
    expect((await engine.listCollections(conn, provisionDatabase)).map((entry) => entry.name)).toContain("initial_collection");
    expect((await engine.listDatabases(conn)).map((entry) => entry.name)).toContain(provisionDatabase);
    await expect(engine.createDatabase(conn, provisionDatabase, "another_collection")).rejects.toMatchObject({ code: "DB_EXISTS" });
  });

  it("manages MongoDB collections, indexes, and collection statistics", async () => {
    const managedCollection = "management_source";
    const renamedCollection = "management_renamed";
    await engine.createCollection(conn, database, managedCollection);
    await expect(engine.createCollection(conn, database, managedCollection))
      .rejects.toMatchObject({ code: "MONGODB_COLLECTION_EXISTS" });

    await engine.insertDocument(conn, database, managedCollection, '{"_id":"managed-doc","email":"db@example.test"}');
    const databaseStats = await engine.databaseStats(conn, database);
    expect(databaseStats.collections).toBeGreaterThanOrEqual(1);
    expect(databaseStats.documents).toBeGreaterThanOrEqual(1);
    const stats = await engine.collectionStats(conn, database, managedCollection);
    expect(stats.documentCount).toBe(1);
    expect(stats.indexCount).toBeGreaterThanOrEqual(1);

    const createdIndex = await engine.createIndex(conn, database, {
      collection: managedCollection,
      keys: [{ field: "email", direction: "asc" }],
      unique: true,
    });
    expect((await engine.listIndexes(conn, database, managedCollection)).map((index) => index.name)).toContain(createdIndex.name);
    await expect(engine.dropIndex(conn, database, managedCollection, "_id_"))
      .rejects.toMatchObject({ code: "FEATURE_GATED" });
    await engine.dropIndex(conn, database, managedCollection, createdIndex.name);
    expect((await engine.listIndexes(conn, database, managedCollection)).map((index) => index.name)).not.toContain(createdIndex.name);

    await engine.renameCollection(conn, database, managedCollection, renamedCollection);
    expect((await engine.listCollections(conn, database)).map((entry) => entry.name)).toContain(renamedCollection);
    await engine.dropCollection(conn, database, renamedCollection);
    expect((await engine.listCollections(conn, database)).map((entry) => entry.name)).not.toContain(renamedCollection);
  });

  it("creates database-scoped users and supports read/write role changes", async () => {
    const username = "ndb_it_scoped_user";
    const password = "integration-secret";
    await engine.createUser(conn, provisionDatabase, username, password, "readwrite");
    const scopedClient = new MongoClient(`mongodb://${parsed!.host}/${provisionDatabase}`, {
      auth: { username, password },
      authSource: provisionDatabase,
      tls: conn.ssl !== "disable",
      tlsAllowInvalidCertificates: conn.ssl === "require",
      ...(conn.mongoOptions.replicaSet ? { replicaSet: conn.mongoOptions.replicaSet } : {}),
    });
    try {
      await scopedClient.connect();
      await scopedClient.db(provisionDatabase).collection("initial_collection").insertOne({ value: "allowed" });
      await expect(scopedClient.db("admin").command({ serverStatus: 1 })).rejects.toMatchObject({ code: 13 });
      await engine.setUserRoles(conn, provisionDatabase, username, "read");
      await expect(scopedClient.db(provisionDatabase).collection("initial_collection").insertOne({ value: "denied" }))
        .rejects.toMatchObject({ code: 13 });
    } finally {
      await scopedClient.close();
      await engine.dropUser(conn, provisionDatabase, username);
    }
  });

  it("copies MongoDB collections, documents, and ordinary indexes into a branch", async () => {
    await engine.insertDocument(conn, database, collection, '{"_id":"branch-copy","value":"copied"}');
    const admin = new MongoClient(uri!);
    try {
      await admin.connect();
      await admin.db(database).collection(collection).createIndex({ value: 1 }, { name: "value_lookup" });
    } finally {
      await admin.close();
    }

    const result = await engine.cloneDatabase(conn, database, cloneDatabase);
    expect(result.collectionsCopied).toBeGreaterThan(0);
    expect((await engine.listDocuments(conn, cloneDatabase, collection, { limit: 10 })).documents[0].document).toContain("copied");
    await expect(engine.cloneDatabase(conn, database, cloneDatabase)).rejects.toMatchObject({ code: "DB_EXISTS" });
    expect((await engine.listDocuments(conn, cloneDatabase, collection, { limit: 10 })).documents[0].document).toContain("copied");
    const clonedAdmin = new MongoClient(uri!);
    try {
      await clonedAdmin.connect();
      const names = (await clonedAdmin.db(cloneDatabase).collection(collection).listIndexes().toArray()).map((index) => index.name);
      expect(names).toContain("value_lookup");
    } finally {
      await clonedAdmin.close();
    }
  });
});
