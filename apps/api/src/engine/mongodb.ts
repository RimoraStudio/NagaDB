import { BSON, MongoClient, type Document, type IndexSpecification } from "mongodb";
import { ApiError, type MongoCreateIndexInput, type ServerCapabilities } from "@nagadb/shared";
import type { ServerConn } from "./postgres.js";

const MAX_DOCUMENT_BYTES = 100_000;
const MAX_FILTER_BYTES = 8_000;
const MAX_FILTER_DEPTH = 8;
const MAX_FILTER_NODES = 300;
const INTERNAL_DATABASES = new Set(["admin", "config", "local"]);
const EJSON = BSON.EJSON;

function mongoUri(conn: ServerConn) {
  if (conn.mongoOptions?.srv) return `mongodb+srv://${conn.host}`;
  const seeds = conn.mongoOptions?.hosts?.length
    ? conn.mongoOptions.hosts
    : [`${conn.host.includes(":") && !conn.host.startsWith("[") ? `[${conn.host}]` : conn.host}:${conn.port}`];
  return `mongodb://${seeds.join(",")}`;
}

function mapMongoError(error: any): ApiError {
  if (error instanceof ApiError) return error;
  const code = error?.code;
  const message = String(error?.message ?? "").toLowerCase();
  if (code === 48 || error?.codeName === "NamespaceExists")
    return new ApiError(409, "MONGODB_COLLECTION_EXISTS", "a MongoDB collection with this name already exists");
  if (code === 26 || error?.codeName === "NamespaceNotFound")
    return new ApiError(404, "MONGODB_COLLECTION_NOT_FOUND", "MongoDB collection not found");
  if (code === 27 || error?.codeName === "IndexNotFound")
    return new ApiError(404, "MONGODB_INDEX_NOT_FOUND", "MongoDB index not found");
  if ([68, 85, 86].includes(code) || ["IndexAlreadyExists", "IndexOptionsConflict", "IndexKeySpecsConflict"].includes(error?.codeName))
    return new ApiError(409, "MONGODB_INDEX_EXISTS", "an index with conflicting keys or options already exists");
  if (
    code === 18 ||
    error?.codeName === "AuthenticationFailed" ||
    (error?.codeName === "AtlasError" && /bad auth|authentication failed/.test(message))
  )
    return new ApiError(422, "AUTH_FAILED", "MongoDB credentials were rejected");
  if (code === 13 || error?.codeName === "Unauthorized")
    return new ApiError(422, "INSUFFICIENT_PRIVILEGE", "MongoDB credentials lack the privileges required for this operation");
  if (["EAI_AGAIN", "ENOTFOUND"].includes(code))
    return new ApiError(422, "SERVER_UNREACHABLE", "server hostname could not be resolved from the API runtime");
  if (
    error?.name === "MongoServerSelectionError" ||
    error?.name === "MongoNetworkError" ||
    error?.name === "MongoNetworkTimeoutError" ||
    ["ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "ECONNRESET", "EHOSTUNREACH"].includes(code)
  ) return new ApiError(422, "SERVER_UNREACHABLE", "cannot connect to MongoDB server");
  if (error?.name === "MongoServerError" && typeof code === "number")
    return new ApiError(422, "MONGODB_ERROR", `MongoDB operation failed (code ${code})`);
  if (error?.message?.toLowerCase().includes("tls") || error?.message?.toLowerCase().includes("ssl"))
    return new ApiError(422, "SSL_ERROR", "MongoDB TLS connection failed");
  return new ApiError(500, "INTERNAL", "MongoDB operation failed");
}

async function withMongo<T>(conn: ServerConn, fn: (client: MongoClient) => Promise<T>): Promise<T> {
  const client = new MongoClient(mongoUri(conn), {
    ...(conn.adminUser ? {
      auth: { username: conn.adminUser, password: conn.adminPassword },
      authSource: conn.mongoOptions?.authSource ?? "admin",
    } : {}),
    ...(conn.mongoOptions?.replicaSet ? { replicaSet: conn.mongoOptions.replicaSet } : {}),
    tls: conn.ssl !== "disable",
    tlsAllowInvalidCertificates: conn.ssl === "require",
    connectTimeoutMS: 5_000,
    serverSelectionTimeoutMS: 5_000,
    socketTimeoutMS: 15_000,
    maxPoolSize: 3,
  });
  try {
    await client.connect();
    return await fn(client);
  } catch (error) {
    throw mapMongoError(error);
  } finally {
    await client.close().catch(() => {});
  }
}

function mongoCapabilities(): ServerCapabilities {
  return {
    superuser: false,
    // MongoDB has no CREATE DATABASE command. Creating a collection materializes the DB;
    // whether the configured account can do so is confirmed by the actual operation.
    createDatabase: true,
    dropDatabase: true,
    renameDatabase: false,
    // These are supported workflows; MongoDB itself verifies the registered account's actions.
    manageRoles: true,
    cloneDatabase: true,
    terminateBackends: false,
  };
}

export async function createDatabase(conn: ServerConn, database: string, initialCollection = "documents") {
  return withMongo(conn, async (client) => {
    const databases = await listDatabaseStats(client);
    if (databases.some((entry) => entry.name === database))
      throw new ApiError(409, "DB_EXISTS", "this MongoDB database already exists; adopt it instead");
    await client.db(database).createCollection(initialCollection);
  });
}

export async function dropDatabase(conn: ServerConn, database: string) {
  return withMongo(conn, async (client) => {
    await client.db(database).dropDatabase();
  });
}

type MongoAccessLevel = "read" | "readwrite" | "all";

function mongoRoles(database: string, level: MongoAccessLevel) {
  const role = level === "read" ? "read" : level === "all" ? "dbOwner" : "readWrite";
  return [{ role, db: database }];
}

export async function createUser(conn: ServerConn, database: string, user: string, password: string, level: MongoAccessLevel = "readwrite") {
  return withMongo(conn, async (client) => {
    await client.db(database).command({ createUser: user, pwd: password, roles: mongoRoles(database, level) });
  });
}

export async function ensureUser(conn: ServerConn, database: string, user: string, password: string, level: MongoAccessLevel = "readwrite") {
  return withMongo(conn, async (client) => {
    try {
      await client.db(database).command({ createUser: user, pwd: password, roles: mongoRoles(database, level) });
    } catch (error: any) {
      if (error?.code !== 51003 && error?.codeName !== "UserAlreadyExists") throw error;
      await client.db(database).command({ updateUser: user, pwd: password, roles: mongoRoles(database, level) });
    }
  });
}

export async function setUserPassword(conn: ServerConn, database: string, user: string, password: string) {
  return withMongo(conn, async (client) => {
    await client.db(database).command({ updateUser: user, pwd: password });
  });
}

export async function setUserRoles(conn: ServerConn, database: string, user: string, level: MongoAccessLevel) {
  return withMongo(conn, async (client) => {
    await client.db(database).command({ updateUser: user, roles: mongoRoles(database, level) });
  });
}

export async function dropUser(conn: ServerConn, database: string, user: string) {
  return withMongo(conn, async (client) => {
    try {
      await client.db(database).command({ dropUser: user });
    } catch (error: any) {
      if (error?.code !== 11 && error?.codeName !== "UserNotFound") throw error;
    }
  });
}

export async function assertCloneable(conn: ServerConn, sourceName: string) {
  return withMongo(conn, async (client) => {
    const collections = await client.db(sourceName).listCollections({}, { nameOnly: false }).toArray();
    const unsupported = collections.find((entry) => !entry.name.startsWith("system.") && (
      entry.type !== "collection" || entry.options?.capped || entry.options?.timeseries || entry.options?.clusteredIndex
    ));
    if (unsupported)
      throw new ApiError(422, "FEATURE_GATED", `MongoDB branching cannot copy special collection "${unsupported.name}" (${unsupported.type})`);
  });
}

export async function cloneDatabase(conn: ServerConn, sourceName: string, targetName: string) {
  return withMongo(conn, async (client) => {
    const existingDatabases = await listDatabaseStats(client);
    if (existingDatabases.some((entry) => entry.name === targetName))
      throw new ApiError(409, "DB_EXISTS", "the target MongoDB database already exists");
    const source = client.db(sourceName);
    const target = client.db(targetName);
    const collections = await source.listCollections({}, { nameOnly: false }).toArray();
    const copyable = collections.filter((entry) => !entry.name.startsWith("system."));
    const unsupported = copyable.find((entry) =>
      entry.type !== "collection" || entry.options?.capped || entry.options?.timeseries || entry.options?.clusteredIndex,
    );
    if (unsupported)
      throw new ApiError(422, "FEATURE_GATED", `MongoDB branching cannot copy special collection "${unsupported.name}" (${unsupported.type})`);

    let targetCreated = false;
    try {
      for (const entry of copyable) {
        const sourceCollection = source.collection(entry.name);
        const targetCollection = await target.createCollection(entry.name, entry.options ?? {});
        targetCreated = true;
        const cursor = sourceCollection.find({}).batchSize(500);
        let batch: Document[] = [];
        let batchBytes = 0;
        const flushBatch = async () => {
          if (!batch.length) return;
          await targetCollection.insertMany(batch, { ordered: true });
          batch = [];
          batchBytes = 0;
        };
        for await (const document of cursor) {
          const documentBytes = BSON.calculateObjectSize(document);
          if (batch.length && batchBytes + documentBytes > 8 * 1024 * 1024) await flushBatch();
          batch.push(document);
          batchBytes += documentBytes;
          if (batch.length >= 500 || batchBytes >= 8 * 1024 * 1024) await flushBatch();
        }
        await flushBatch();

        const indexes = await sourceCollection.listIndexes().toArray();
        for (const index of indexes) {
          if (index.name === "_id_" || !index.key) continue;
          const { key: _key, v: _version, ns: _namespace, name, ...options } = index;
          await targetCollection.createIndex(index.key, { ...options, name } as any);
        }
      }
      if (!copyable.length) {
        await target.createCollection("documents");
        targetCreated = true;
      }
      return { collectionsCopied: copyable.length };
    } catch (error) {
      if (targetCreated) await target.dropDatabase().catch(() => {});
      throw error;
    }
  });
}

async function listDatabaseStats(client: MongoClient) {
  const response = await client.db("admin").admin().listDatabases({ authorizedDatabases: true });
  return response.databases
    .filter((database) => !INTERNAL_DATABASES.has(database.name))
    .map((database) => ({ name: database.name, sizeBytes: Math.max(0, Number(database.sizeOnDisk) || 0) }));
}

async function getServerStatus(client: MongoClient): Promise<any | null> {
  try {
    return await client.db("admin").command({ serverStatus: 1 });
  } catch (error: any) {
    if (error?.code === 13 || error?.codeName === "Unauthorized") return null;
    throw error;
  }
}

export async function testConnection(conn: ServerConn) {
  const startedAt = Date.now();
  return withMongo(conn, async (client) => {
    await client.db("admin").command({ ping: 1 });
    const databases = await listDatabaseStats(client);
    const status = await getServerStatus(client);
    return {
      ok: true as const,
      version: status?.version ?? "MongoDB",
      latencyMs: Date.now() - startedAt,
      databaseCount: databases.length,
      userCount: 0,
      capabilities: mongoCapabilities(),
    };
  });
}

export async function listDatabases(conn: ServerConn) {
  return withMongo(conn, async (client) => {
    const databases = await listDatabaseStats(client);
    return databases.map((database) => ({
      name: database.name,
      owner: "—",
      sizeBytes: database.sizeBytes,
      connections: 0,
      xactCommit: 0,
      xactRollback: 0,
      allowConnections: true,
      connectionLimit: -1,
      tablespace: "—",
      encoding: "BSON",
      collate: "—",
      deadlocks: 0,
      tempBytes: 0,
      cacheHitPct: null,
      tuples: { returned: 0, inserted: 0, updated: 0, deleted: 0 },
      statsResetAt: null,
      xidAge: 0,
    }));
  });
}

export async function serverStats(conn: ServerConn) {
  return withMongo(conn, async (client) => {
    const [databases, status] = await Promise.all([listDatabaseStats(client), getServerStatus(client)]);
    const connections = status?.connections ?? {};
    const current = Math.max(0, Number(connections.current) || 0);
    const available = Math.max(0, Number(connections.available) || 0);
    return {
      databaseCount: databases.length,
      totalSizeBytes: databases.reduce((sum, database) => sum + database.sizeBytes, 0),
      activeConnections: current,
      busyConnections: current,
      maxConnections: current + available,
      version: status?.version ?? "MongoDB",
      uptimeSeconds: Math.max(0, Number(status?.uptime) || 0),
      topDatabases: databases.sort((a, b) => b.sizeBytes - a.sizeBytes).slice(0, 3),
    };
  });
}

export async function serverInfo(conn: ServerConn) {
  return withMongo(conn, async (client) => {
    const [databases, status] = await Promise.all([listDatabaseStats(client), getServerStatus(client)]);
    const connections = status?.connections ?? {};
    const operations = status?.opcounters ?? {};
    const memory = status?.mem ?? {};
    const wtCache = status?.wiredTiger?.cache ?? {};
    const committed = [operations.insert, operations.update, operations.delete, operations.query, operations.getmore]
      .reduce((sum: number, value: unknown) => sum + (Number(value) || 0), 0);
    const current = Math.max(0, Number(connections.current) || 0);
    const available = Math.max(0, Number(connections.available) || 0);
    return {
      version: status?.version ?? "MongoDB",
      timezone: "—",
      encoding: "BSON",
      locale: "—",
      maxConnections: current + available,
      activeConnections: current,
      databaseCount: databases.length,
      totalSizeBytes: databases.reduce((sum, database) => sum + database.sizeBytes, 0),
      topDatabases: [...databases]
        .sort((a, b) => b.sizeBytes - a.sizeBytes)
        .slice(0, 8)
        .map((database) => ({ ...database, connections: 0 })),
      mongoMetrics: {
        process: status?.process ?? null,
        host: status?.host ?? null,
        storageEngine: status?.storageEngine?.name ?? null,
        connectionsTotalCreated: Math.max(0, Number(connections.totalCreated) || 0),
        memoryResidentBytes: memory.resident == null ? null : Math.max(0, Number(memory.resident) || 0) * 1024 * 1024,
        memoryVirtualBytes: memory.virtual == null ? null : Math.max(0, Number(memory.virtual) || 0) * 1024 * 1024,
        operations: Object.fromEntries(["insert", "query", "update", "delete", "getmore", "command"].map((key) => [key, Math.max(0, Number(operations[key]) || 0)])),
        wiredTigerCache: {
          bytesInCache: wtCache["bytes currently in the cache"] == null ? null : Math.max(0, Number(wtCache["bytes currently in the cache"]) || 0),
          maxBytes: wtCache["maximum bytes configured"] == null ? null : Math.max(0, Number(wtCache["maximum bytes configured"]) || 0),
          pagesRead: wtCache["pages read into cache"] == null ? null : Math.max(0, Number(wtCache["pages read into cache"]) || 0),
          pagesWritten: wtCache["pages written from cache"] == null ? null : Math.max(0, Number(wtCache["pages written from cache"]) || 0),
        },
      },
      uptimeSeconds: Math.max(0, Number(status?.uptime) || 0),
      xacts: { committed, rolledBack: 0, deadlocks: 0 },
      host: null,
      sslEnabled: conn.ssl !== "disable",
    };
  });
}

export async function dbStats(conn: ServerConn) {
  return withMongo(conn, async (client) => {
    const databases = await listDatabaseStats(client);
    return databases.map((database) => ({ name: database.name, connections: 0, commits: 0, sizeBytes: database.sizeBytes }));
  });
}

export async function listCollections(conn: ServerConn, database: string) {
  return withMongo(conn, async (client) => {
    const rows = await client.db(database).listCollections({}, { nameOnly: false }).toArray();
    return rows
      .filter((collection) => !collection.name.startsWith("system."))
      .map((collection) => ({ name: collection.name, type: collection.type, options: collection.options ?? {} }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });
}

export async function databaseStats(conn: ServerConn, database: string) {
  return withMongo(conn, async (client) => {
    const stats = await client.db(database).command({ dbStats: 1, scale: 1 });
    const count = (value: unknown) => Math.max(0, Math.trunc(Number(value) || 0));
    const bytes = (value: unknown) => Math.max(0, Number(value) || 0);
    return {
      collections: count(stats.collections),
      views: count(stats.views),
      documents: count(stats.objects),
      dataSizeBytes: bytes(stats.dataSize),
      storageSizeBytes: bytes(stats.storageSize),
      indexCount: count(stats.indexes),
      indexSizeBytes: bytes(stats.indexSize),
      averageDocumentSizeBytes: bytes(stats.avgObjSize),
    };
  });
}

async function collectionInfo(client: MongoClient, database: string, name: string) {
  const [info] = await client.db(database).listCollections({ name }, { nameOnly: false }).toArray();
  if (!info) throw new ApiError(404, "MONGODB_COLLECTION_NOT_FOUND", "MongoDB collection not found");
  return info;
}

export async function createCollection(conn: ServerConn, database: string, name: string) {
  validateCollectionName(name);
  return withMongo(conn, async (client) => {
    const db = client.db(database);
    const [existing] = await db.listCollections({ name }, { nameOnly: true }).toArray();
    if (existing) throw new ApiError(409, "MONGODB_COLLECTION_EXISTS", "a MongoDB collection with this name already exists");
    await db.createCollection(name);
    return { name, type: "collection" as const };
  });
}

export async function renameCollection(conn: ServerConn, database: string, name: string, nextName: string) {
  validateCollectionName(name);
  validateCollectionName(nextName);
  if (name === nextName) return { name, renamed: false };
  return withMongo(conn, async (client) => {
    const db = client.db(database);
    const source = await collectionInfo(client, database, name);
    if (source.type === "view") throw new ApiError(422, "FEATURE_GATED", "MongoDB views cannot be renamed from NagaDB");
    const [target] = await db.listCollections({ name: nextName }, { nameOnly: true }).toArray();
    if (target) throw new ApiError(409, "MONGODB_COLLECTION_EXISTS", "a MongoDB collection with this name already exists");
    await db.collection(name).rename(nextName);
    return { name: nextName, renamed: true };
  });
}

export async function dropCollection(conn: ServerConn, database: string, name: string) {
  validateCollectionName(name);
  return withMongo(conn, async (client) => {
    const info = await collectionInfo(client, database, name);
    if (info.type === "view") throw new ApiError(422, "FEATURE_GATED", "MongoDB views cannot be dropped from NagaDB");
    const dropped = await client.db(database).dropCollection(name);
    if (!dropped) throw new ApiError(404, "MONGODB_COLLECTION_NOT_FOUND", "MongoDB collection not found");
    return { name, dropped: true };
  });
}

export async function collectionStats(conn: ServerConn, database: string, name: string) {
  validateCollectionName(name);
  return withMongo(conn, async (client) => {
    const info = await collectionInfo(client, database, name);
    if (info.type === "view") throw new ApiError(422, "FEATURE_GATED", "MongoDB views do not expose collection storage statistics");
    const stats = await client.db(database).command({ collStats: name });
    const number = (value: unknown) => Math.max(0, Number.isFinite(Number(value)) ? Number(value) : 0);
    return {
      collection: name,
      documentCount: number(stats.count),
      dataSizeBytes: number(stats.size),
      storageSizeBytes: number(stats.storageSize),
      indexSizeBytes: number(stats.totalIndexSize),
      indexCount: number(stats.nindexes),
    };
  });
}

export async function listIndexes(conn: ServerConn, database: string, name: string) {
  validateCollectionName(name);
  return withMongo(conn, async (client) => {
    const info = await collectionInfo(client, database, name);
    if (info.type === "view") return [];
    const indexes = await client.db(database).collection(name).listIndexes().toArray();
    return indexes.map((index) => ({
      name: index.name,
      key: index.key as Record<string, string | number>,
      unique: index.unique === true,
      sparse: index.sparse === true,
      ...(typeof index.expireAfterSeconds === "number" ? { expireAfterSeconds: index.expireAfterSeconds } : {}),
    }));
  });
}

export async function createIndex(conn: ServerConn, database: string, input: MongoCreateIndexInput) {
  validateCollectionName(input.collection);
  if (input.keys.length < 1 || input.keys.length > 16)
    throw new ApiError(422, "VALIDATION_ERROR", "MongoDB indexes must contain 1 to 16 fields");
  const seenFields = new Set<string>();
  for (const { field } of input.keys) {
    if (!field || field.length > 200 || field.includes("\0") || field.split(".").some((part) => !part || part.startsWith("$")))
      throw new ApiError(422, "VALIDATION_ERROR", "invalid MongoDB index field");
    if (seenFields.has(field)) throw new ApiError(422, "VALIDATION_ERROR", "MongoDB index fields must be unique");
    seenFields.add(field);
  }
  if (input.name && (!input.name.trim() || input.name.length > 120 || input.name.includes("\0")))
    throw new ApiError(422, "VALIDATION_ERROR", "invalid MongoDB index name");

  const keys = Object.fromEntries(input.keys.map(({ field, direction }) => [field, direction === "asc" ? 1 : -1])) as IndexSpecification;
  return withMongo(conn, async (client) => {
    const info = await collectionInfo(client, database, input.collection);
    if (info.type === "view") throw new ApiError(422, "FEATURE_GATED", "MongoDB views cannot have indexes");
    const indexName = await client.db(database).collection(input.collection).createIndex(keys, {
      ...(input.name ? { name: input.name } : {}),
      unique: input.unique,
      sparse: input.sparse,
    });
    return { collection: input.collection, name: indexName, key: keys, unique: input.unique, sparse: input.sparse };
  });
}

export async function dropIndex(conn: ServerConn, database: string, collectionName: string, name: string) {
  validateCollectionName(collectionName);
  if (!name || name.length > 120 || name.includes("\0"))
    throw new ApiError(422, "VALIDATION_ERROR", "invalid MongoDB index name");
  if (name === "_id_") throw new ApiError(422, "FEATURE_GATED", "the MongoDB _id index cannot be removed");
  return withMongo(conn, async (client) => {
    const info = await collectionInfo(client, database, collectionName);
    if (info.type === "view") throw new ApiError(422, "FEATURE_GATED", "MongoDB views do not support indexes");
    await client.db(database).collection(collectionName).dropIndex(name);
    return { collection: collectionName, name, dropped: true };
  });
}

function validateFilterValue(value: unknown, path: string, depth: number, count: { value: number }) {
  if (++count.value > MAX_FILTER_NODES || depth > MAX_FILTER_DEPTH)
    throw new ApiError(422, "VALIDATION_ERROR", "MongoDB filter is too complex");
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number" && Number.isFinite(value)) return;
  if (Array.isArray(value)) {
    if (value.length > 100) throw new ApiError(422, "VALIDATION_ERROR", "MongoDB filter arrays are limited to 100 values");
    for (const child of value) validateFilterValue(child, path, depth + 1, count);
    return;
  }
  if (typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (!key || key.includes("$") || key.includes("\0") || key.length > 200)
        throw new ApiError(422, "VALIDATION_ERROR", `unsafe MongoDB filter field "${key.slice(0, 40)}"`);
      validateFilterValue(child, `${path}.${key}`, depth + 1, count);
    }
    return;
  }
  throw new ApiError(422, "VALIDATION_ERROR", `unsupported MongoDB filter value at ${path}`);
}

function parseFilter(input: string | undefined): Document {
  if (!input?.trim()) return {};
  if (Buffer.byteLength(input, "utf8") > MAX_FILTER_BYTES)
    throw new ApiError(422, "VALIDATION_ERROR", "MongoDB filter exceeds 8 KB");
  let filter: unknown;
  try {
    filter = JSON.parse(input);
  } catch {
    throw new ApiError(422, "VALIDATION_ERROR", "MongoDB filter must be valid JSON");
  }
  if (!filter || typeof filter !== "object" || Array.isArray(filter))
    throw new ApiError(422, "VALIDATION_ERROR", "MongoDB filter must be a JSON object");
  validateFilterValue(filter, "$", 0, { value: 0 });
  return filter as Document;
}

function validateCollectionName(name: string) {
  if (!name || !name.trim() || name === "." || name === ".." || name.length > 120 || name.includes("\0") || name.includes("/") || name.startsWith("system."))
    throw new ApiError(422, "VALIDATION_ERROR", "invalid MongoDB collection name");
}

function parseEjsonDocument(input: string) {
  if (Buffer.byteLength(input, "utf8") > MAX_DOCUMENT_BYTES)
    throw new ApiError(422, "VALIDATION_ERROR", "MongoDB documents are limited to 100 KB in the editor");
  let document: unknown;
  try {
    document = EJSON.parse(input, { relaxed: false });
  } catch {
    throw new ApiError(422, "VALIDATION_ERROR", "document must be valid MongoDB Extended JSON");
  }
  if (!document || typeof document !== "object" || Array.isArray(document))
    throw new ApiError(422, "VALIDATION_ERROR", "document must be a JSON object");
  return document as Document;
}

function idFromEjson(input: string) {
  if (!input || Buffer.byteLength(input, "utf8") > 4096)
    throw new ApiError(422, "VALIDATION_ERROR", "invalid MongoDB document id");
  try {
    return EJSON.parse(input, { relaxed: false });
  } catch {
    throw new ApiError(422, "VALIDATION_ERROR", "invalid MongoDB document id");
  }
}

export async function listDocuments(
  conn: ServerConn,
  database: string,
  collectionName: string,
  options: { limit?: number; offset?: number; filter?: string },
) {
  validateCollectionName(collectionName);
  const limitInput = Number.isFinite(options.limit) ? Math.trunc(options.limit!) : 25;
  const offsetInput = Number.isFinite(options.offset) ? Math.trunc(options.offset!) : 0;
  const limit = Math.min(100, Math.max(1, limitInput));
  const offset = Math.min(10_000, Math.max(0, offsetInput));
  const filter = parseFilter(options.filter);
  return withMongo(conn, async (client) => {
    const collection = client.db(database).collection(collectionName);
    const rows = await collection
      .find(filter, { maxTimeMS: 5_000 })
      .sort({ _id: 1 })
      .skip(offset)
      .limit(limit + 1)
      .toArray();
    const hasMore = rows.length > limit;
    const documents = rows.slice(0, limit).map((document) => ({
      id: EJSON.stringify(document._id, { relaxed: false }),
      document: EJSON.stringify(document, { relaxed: false }),
    }));
    return { documents, limit, offset, hasMore };
  });
}

export async function insertDocument(conn: ServerConn, database: string, collectionName: string, rawDocument: string) {
  validateCollectionName(collectionName);
  const document = parseEjsonDocument(rawDocument);
  return withMongo(conn, async (client) => {
    const result = await client.db(database).collection(collectionName).insertOne(document);
    return { id: EJSON.stringify(result.insertedId, { relaxed: false }) };
  });
}

export async function replaceDocument(
  conn: ServerConn,
  database: string,
  collectionName: string,
  rawId: string,
  rawDocument: string,
) {
  validateCollectionName(collectionName);
  const id = idFromEjson(rawId);
  const replacement = parseEjsonDocument(rawDocument);
  if (!Object.prototype.hasOwnProperty.call(replacement, "_id"))
    throw new ApiError(422, "VALIDATION_ERROR", "document _id is required and cannot be changed");
  const originalId = EJSON.stringify(id, { relaxed: false });
  const replacementId = EJSON.stringify(replacement._id, { relaxed: false });
  if (originalId !== replacementId)
    throw new ApiError(422, "VALIDATION_ERROR", "document _id is immutable");
  return withMongo(conn, async (client) => {
    const result = await client.db(database).collection(collectionName).replaceOne({ _id: id }, replacement, { upsert: false });
    if (!result.matchedCount) throw new ApiError(404, "DATABASE_NOT_FOUND", "MongoDB document not found");
    return { ok: true, modified: result.modifiedCount > 0 };
  });
}

export async function deleteDocument(conn: ServerConn, database: string, collectionName: string, rawId: string) {
  validateCollectionName(collectionName);
  const id = idFromEjson(rawId);
  return withMongo(conn, async (client) => {
    const result = await client.db(database).collection(collectionName).deleteOne({ _id: id });
    if (!result.deletedCount) throw new ApiError(404, "DATABASE_NOT_FOUND", "MongoDB document not found");
    return { ok: true };
  });
}
