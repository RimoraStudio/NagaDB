import { createClient } from "redis";
import { ApiError, type ServerCapabilities, redisCommandPolicy } from "@nagadb/shared";
import type { ServerConn } from "./postgres.js";

type RedisConn = ServerConn;

function clientFor(conn: RedisConn, database = 0) {
  return createClient({
    username: conn.adminUser || undefined,
    password: conn.adminPassword || undefined,
    ...(database > 0 ? { database } : {}),
    socket: {
      host: conn.host,
      port: conn.port,
      ...(conn.ssl !== "disable" ? { tls: true as const, rejectUnauthorized: conn.ssl === "verify-full" } : {}),
      connectTimeout: 5_000,
    },
  });
}

function mapRedisError(error: any): ApiError {
  if (error instanceof ApiError) return error;
  const message = String(error?.message ?? "");
  const code = error?.code;
  if (/WRONGPASS|NOAUTH/i.test(message)) return new ApiError(422, "AUTH_FAILED", "Redis credentials were rejected");
  if (/NOPERM|permission denied/i.test(message)) return new ApiError(422, "INSUFFICIENT_PRIVILEGE", "Redis credentials lack the required permission");
  if (/DB index is out of range|SELECT is not allowed in cluster mode/i.test(message))
    return new ApiError(422, "VALIDATION_ERROR", "Redis logical database index is not available on this server");
  if (["EAI_AGAIN", "ENOTFOUND"].includes(code))
    return new ApiError(422, "SERVER_UNREACHABLE", "server hostname could not be resolved from the API runtime");
  if (["ECONNREFUSED", "ETIMEDOUT", "ECONNRESET", "EHOSTUNREACH"].includes(code) || /timeout/i.test(message))
    return new ApiError(422, "SERVER_UNREACHABLE", "cannot connect to Redis server");
  return new ApiError(500, "INTERNAL", "Redis operation failed");
}

async function withRedis<T>(conn: RedisConn, fn: (client: ReturnType<typeof clientFor>) => Promise<T>, database = 0): Promise<T> {
  const client = clientFor(conn, database);
  client.on("error", () => {});
  try {
    await client.connect();
    return await fn(client);
  } catch (error) {
    throw mapRedisError(error);
  } finally {
    await client.quit().catch(() => client.disconnect());
  }
}

function infoFields(raw: string) {
  return Object.fromEntries(
    raw.split(/\r?\n/).flatMap((line) => {
      const colon = line.indexOf(":");
      return colon > 0 ? [[line.slice(0, colon), line.slice(colon + 1)]] : [];
    }),
  );
}

function keyspaces(raw: string) {
  const parsed = [...raw.matchAll(/^db(\d+):keys=(\d+),expires=(\d+),avg_ttl=(\d+)/gm)];
  const entries = parsed.map(([, db, keys, expires, avgTtl]) => ({
    index: Number(db),
    keys: Number(keys),
    expires: Number(expires),
    avgTtlMs: Number(avgTtl),
  }));
  if (!entries.some((entry) => entry.index === 0)) entries.unshift({ index: 0, keys: 0, expires: 0, avgTtlMs: 0 });
  return entries.sort((a, b) => a.index - b.index);
}

function capabilities(): ServerCapabilities {
  return {
    superuser: false,
    createDatabase: false,
    dropDatabase: false,
    renameDatabase: false,
    manageRoles: false,
    cloneDatabase: false,
    terminateBackends: false,
  };
}

export async function testConnection(conn: RedisConn) {
  const startedAt = Date.now();
  return withRedis(conn, async (client) => {
    await client.ping();
    const [server, keyspace] = await Promise.all([client.info("server"), client.info("keyspace")]);
    const info = infoFields(server);
    return {
      ok: true as const,
      version: info.redis_version ?? "Redis",
      latencyMs: Date.now() - startedAt,
      databaseCount: keyspaces(keyspace).length,
      userCount: 0,
      capabilities: capabilities(),
    };
  });
}

export async function listDatabases(conn: RedisConn) {
  return withRedis(conn, async (client) => {
    const stats = keyspaces(await client.info("keyspace"));
    return stats.map((entry) => ({
      name: String(entry.index),
      owner: "—",
      sizeBytes: entry.keys,
      connections: 0,
      xactCommit: 0,
      xactRollback: 0,
      allowConnections: true,
      connectionLimit: -1,
      tablespace: "—",
      encoding: "Redis keyspace",
      keys: entry.keys,
      expires: entry.expires,
      avgTtlMs: entry.avgTtlMs,
    }));
  });
}

export async function databaseCatalog(conn: RedisConn) {
  return withRedis(conn, async (client) => {
    const [cluster, rawKeyspace] = await Promise.all([client.info("cluster"), client.info("keyspace")]);
    const clusterMode = infoFields(cluster).cluster_enabled === "1";
    let count = clusterMode ? 1 : 16;
    if (!clusterMode) {
      try {
        const config = await client.sendCommand(["CONFIG", "GET", "databases"]) as string[];
        const configured = Number(config[1]);
        if (Number.isSafeInteger(configured) && configured > 0 && configured <= 256) count = configured;
      } catch {
        // Redis ACLs may deny CONFIG; the protocol default is 16 logical databases.
      }
    }
    const stats = new Map(keyspaces(rawKeyspace).map((space) => [space.index, space]));
    return {
      clusterMode,
      databases: Array.from({ length: count }, (_, index) => {
        const space = stats.get(index);
        return { index, keys: space?.keys ?? 0, expires: space?.expires ?? 0, avgTtlMs: space?.avgTtlMs ?? 0 };
      }),
    };
  });
}

export async function inspectDatabase(conn: RedisConn, index: number) {
  if (!Number.isInteger(index) || index < 0 || index > 255)
    throw new ApiError(422, "VALIDATION_ERROR", "Redis logical database index must be between 0 and 255");
  const catalog = await databaseCatalog(conn);
  if (catalog.clusterMode && index !== 0)
    throw new ApiError(422, "FEATURE_GATED", "Redis Cluster supports only logical database 0");
  const entry = catalog.databases.find((database) => database.index === index);
  if (!entry) throw new ApiError(422, "VALIDATION_ERROR", `Redis logical database ${index} is not configured on this server`);
  // Force Redis to validate the index as well; this catches CONFIG ACL and config drift.
  await withRedis(conn, async (client) => client.dbSize(), index);
  return entry;
}

export async function databaseSummary(conn: RedisConn, index: number) {
  if (!Number.isInteger(index) || index < 0 || index > 255)
    throw new ApiError(422, "VALIDATION_ERROR", "Redis logical database index must be between 0 and 255");
  return withRedis(conn, async (client) => {
    const [rawKeyspace, keys] = await Promise.all([client.info("keyspace"), client.dbSize()]);
    const entry = keyspaces(rawKeyspace).find((space) => space.index === index);
    return {
      index,
      keys,
      expires: entry?.expires ?? 0,
      avgTtlMs: entry?.avgTtlMs ?? 0,
    };
  }, index);
}

export async function dbStats(conn: RedisConn) {
  const dbs = await listDatabases(conn);
  return dbs.map((db) => ({ name: db.name, connections: 0, commits: 0, sizeBytes: db.sizeBytes }));
}

export async function serverInfo(conn: RedisConn) {
  return withRedis(conn, async (client) => {
    const [server, clients, stats, memory, keyspace] = await Promise.all([
      client.info("server"), client.info("clients"), client.info("stats"), client.info("memory"), client.info("keyspace"),
    ]);
    const s = infoFields(server);
    const c = infoFields(clients);
    const st = infoFields(stats);
    const m = infoFields(memory);
    const connectedClients = Number(c.connected_clients ?? 0);
    const operationsPerSecond = Number(st.instantaneous_ops_per_sec ?? 0);
    const spaces = keyspaces(keyspace);
    const keyspaceHits = Number(st.keyspace_hits ?? 0);
    const keyspaceMisses = Number(st.keyspace_misses ?? 0);
    return {
      version: s.redis_version ?? "Redis",
      uptimeSeconds: Number(s.uptime_in_seconds ?? 0),
      maxConnections: Number(c.maxclients ?? connectedClients),
      databaseCount: spaces.length,
      totalSizeBytes: Number(m.used_memory ?? 0),
      maxMemoryBytes: Number(m.maxmemory ?? 0),
      totalKeys: spaces.reduce((sum, space) => sum + space.keys, 0),
      expiringKeys: spaces.reduce((sum, space) => sum + space.expires, 0),
      cacheHitRatio: keyspaceHits + keyspaceMisses === 0 ? null : keyspaceHits / (keyspaceHits + keyspaceMisses),
      mode: s.redis_mode ?? "standalone",
      topDatabases: spaces
        .map((space) => ({
          name: `DB ${space.index}`,
          sizeBytes: space.keys,
          keys: space.keys,
          expires: space.expires,
          connections: 0,
        }))
        .sort((a, b) => b.keys - a.keys)
        .slice(0, 3),
      activeConnections: connectedClients,
      connectionsByState: [{ state: "connected", count: connectedClients }],
      xacts: {
        committed: Number(st.total_commands_processed ?? 0),
        rolledBack: 0,
        deadlocks: 0,
        avgCommitsPerSec: operationsPerSecond,
      },
      host: null,
      sslEnabled: conn.ssl !== "disable",
      usedMemoryBytes: Number(m.used_memory ?? 0),
      opsPerSecond: operationsPerSecond,
      timezone: "—",
      encoding: "Redis",
      locale: "—",
      sharedBuffers: "—",
      workMem: "—",
      effectiveCacheSize: "—",
      maintenanceWorkMem: "—",
      walLevel: "—",
      maxWalSize: "—",
      checkpointTimeout: "—",
      hotStandby: false,
      maxWorkers: 0,
      maxParallelWorkers: 0,
      autovacuum: false,
    };
  });
}

export async function serverStats(conn: RedisConn) {
  const [dbs, info] = await Promise.all([dbStats(conn), serverInfo(conn)]);
  return {
    databaseCount: dbs.length,
    totalSizeBytes: dbs.reduce((sum, db) => sum + db.sizeBytes, 0),
    activeConnections: info.activeConnections,
    commits: info.xacts.committed,
  };
}

export async function scanKeys(conn: RedisConn, database: number, cursor: string, match: string, count: number) {
  if (!Number.isInteger(database) || database < 0 || database > 255) throw new ApiError(422, "VALIDATION_ERROR", "invalid Redis database index");
  if (!/^\d{1,20}$/.test(cursor) || !Number.isFinite(count) || !Number.isInteger(count))
    throw new ApiError(422, "VALIDATION_ERROR", "invalid Redis scan cursor or count");
  if (match.length > 256) throw new ApiError(422, "VALIDATION_ERROR", "Redis match pattern is too long");
  return withRedis(conn, async (client) => {
    const result = await client.scan(cursor, { MATCH: match || "*", COUNT: Math.max(1, Math.min(count, 100)) });
    const keys = await Promise.all(result.keys.map(async (key) => {
      const [type, ttl] = await Promise.all([
        client.sendCommand(["TYPE", key]) as Promise<string>,
        client.sendCommand(["TTL", key]) as Promise<string>,
      ]);
      const value = await previewValue(client, key, type);
      return { key, type, ttlSeconds: Number(ttl), value };
    }));
    return { cursor: result.cursor, keys };
  }, database);
}

async function previewValue(client: ReturnType<typeof clientFor>, key: string, type: string) {
  let value: unknown = null;
  switch (type) {
    case "string": value = await client.sendCommand(["GETRANGE", key, "0", "511"]); break;
    case "list": value = await client.sendCommand(["LRANGE", key, "0", "4"]); break;
    case "set": value = await client.sendCommand(["SRANDMEMBER", key, "5"]); break;
    case "zset": value = await client.sendCommand(["ZRANGE", key, "0", "4", "WITHSCORES"]); break;
    case "hash": value = await client.sendCommand(["HSCAN", key, "0", "COUNT", "5"]); break;
    case "stream": value = await client.sendCommand(["XRANGE", key, "-", "+", "COUNT", "3"]); break;
  }
  const json = JSON.stringify(value ?? null);
  if (Buffer.byteLength(json) > 2_048) return `${json.slice(0, 2_048)}… (truncated)`;
  return value;
}

export async function executeCommand(conn: RedisConn, database: number, args: string[]) {
  if (!Number.isInteger(database) || database < 0 || database > 255)
    throw new ApiError(422, "VALIDATION_ERROR", "invalid Redis database index");
  if (!Array.isArray(args) || args.length < 1 || args.length > 64 || args.some((arg) => typeof arg !== "string" || arg.length > 4_096))
    throw new ApiError(422, "VALIDATION_ERROR", "Redis command must contain 1–64 string arguments, each at most 4096 characters");
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(args[0]))
    throw new ApiError(422, "VALIDATION_ERROR", "invalid Redis command name");
  const bytes = args.reduce((sum, arg) => sum + Buffer.byteLength(arg), 0);
  if (bytes > 16_384) throw new ApiError(422, "VALIDATION_ERROR", "Redis command arguments exceed 16 KB");
  const policy = redisCommandPolicy(args, database);
  if (!policy.allowed) throw new ApiError(403, "FORBIDDEN", policy.reason ?? "Redis command is not allowed");
  return withRedis(conn, async (client) => {
    const result = await client.sendCommand(args);
    const encoded = JSON.stringify(result ?? null);
    if (Buffer.byteLength(encoded) > 64_000)
      return { command: policy.command, result: `${encoded.slice(0, 64_000)}… (output truncated at 64 KB)`, truncated: true };
    return { command: policy.command, result: result ?? null, truncated: false };
  }, database);
}

export async function readKey(conn: RedisConn, database: number, key: string) {
  if (!Number.isInteger(database) || database < 0 || database > 255) throw new ApiError(422, "VALIDATION_ERROR", "invalid Redis database index");
  if (!key || key.length > 16_384) throw new ApiError(422, "VALIDATION_ERROR", "invalid Redis key");
  return withRedis(conn, async (client) => {
    const [type, ttl] = await Promise.all([
      client.sendCommand(["TYPE", key]) as Promise<string>,
      client.sendCommand(["TTL", key]) as Promise<string>,
    ]);
    let value: unknown = null;
    let valueTruncated = false;
    switch (type) {
      case "string": {
        const [preview, length] = await Promise.all([
          client.sendCommand(["GETRANGE", key, "0", "65535"]) as Promise<string>,
          client.sendCommand(["STRLEN", key]) as Promise<string>,
        ]);
        value = preview;
        valueTruncated = Number(length) > 65_536;
        break;
      }
      case "list": value = await client.sendCommand(["LRANGE", key, "0", "49"]); break;
      case "set": value = await client.sendCommand(["SSCAN", key, "0", "COUNT", "50"]); break;
      case "zset": value = await client.sendCommand(["ZSCAN", key, "0", "COUNT", "50"]); break;
      case "hash": value = await client.sendCommand(["HSCAN", key, "0", "COUNT", "50"]); break;
      case "stream": value = await client.sendCommand(["XRANGE", key, "-", "+", "COUNT", "50"]); break;
    }
    return { key, type, ttlSeconds: Number(ttl), value, valueTruncated };
  }, database);
}

export async function updateStringKey(conn: RedisConn, database: number, key: string, value: string) {
  if (!Number.isInteger(database) || database < 0 || database > 255)
    throw new ApiError(422, "VALIDATION_ERROR", "invalid Redis database index");
  if (!key || key.length > 16_384 || Buffer.byteLength(key) > 16_384)
    throw new ApiError(422, "VALIDATION_ERROR", "invalid Redis key");
  if (typeof value !== "string" || Buffer.byteLength(value) > 65_536)
    throw new ApiError(422, "VALIDATION_ERROR", "string value must be at most 64 KB");
  return withRedis(conn, async (client) => {
    const script = "local t=redis.call('TYPE',KEYS[1]); if t.ok=='none' then return -1 end; if t.ok~='string' then return 0 end; redis.call('SET',KEYS[1],ARGV[1],'KEEPTTL'); return 1";
    const result = Number(await client.sendCommand(["EVAL", script, "1", key, value]));
    if (result === -1) throw new ApiError(404, "DATABASE_NOT_FOUND", "Redis key no longer exists");
    if (result === 0) throw new ApiError(422, "VALIDATION_ERROR", "inline editing is available only for string keys");
    const ttl = Number(await client.sendCommand(["TTL", key]));
    return { key, type: "string", ttlSeconds: ttl, preservedTtl: true };
  }, database);
}

export async function createStringKey(conn: RedisConn, database: number, key: string, value: string) {
  if (!Number.isInteger(database) || database < 0 || database > 255)
    throw new ApiError(422, "VALIDATION_ERROR", "invalid Redis database index");
  if (!key || key.length > 16_384 || Buffer.byteLength(key) > 16_384)
    throw new ApiError(422, "VALIDATION_ERROR", "invalid Redis key");
  if (typeof value !== "string" || Buffer.byteLength(value) > 65_536)
    throw new ApiError(422, "VALIDATION_ERROR", "string value must be at most 64 KB");
  return withRedis(conn, async (client) => {
    const result = await client.sendCommand(["SET", key, value, "NX"]);
    if (String(result) !== "OK") throw new ApiError(409, "DATABASE_EXISTS", "Redis key already exists");
    return { key, type: "string", ttlSeconds: -1 };
  }, database);
}

export async function renameKey(conn: RedisConn, database: number, key: string, nextKey: string) {
  if (!Number.isInteger(database) || database < 0 || database > 255)
    throw new ApiError(422, "VALIDATION_ERROR", "invalid Redis database index");
  for (const value of [key, nextKey]) {
    if (!value || value.length > 16_384 || Buffer.byteLength(value) > 16_384)
      throw new ApiError(422, "VALIDATION_ERROR", "invalid Redis key name");
  }
  if (key === nextKey) return { key, renamed: false };
  return withRedis(conn, async (client) => {
    const type = await client.sendCommand(["TYPE", key]);
    if (String(type) === "none") throw new ApiError(404, "DATABASE_NOT_FOUND", "Redis key no longer exists");
    const result = Number(await client.sendCommand(["RENAMENX", key, nextKey]));
    if (result === 0) throw new ApiError(409, "DATABASE_EXISTS", "a Redis key with that name already exists");
    return { key: nextKey, renamed: true };
  }, database);
}
