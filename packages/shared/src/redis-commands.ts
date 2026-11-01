export type RedisCommandScope = "database" | "server-read" | "server-write";

export interface RedisCommandPolicy {
  command: string;
  allowed: boolean;
  scope: RedisCommandScope;
  writes: boolean;
  confirm: boolean;
  reason?: string;
}

const READ_COMMANDS = new Set([
  "PING", "ECHO", "GET", "MGET", "GETRANGE", "STRLEN",
  "HGET", "HMGET", "HGETALL", "HKEYS", "HVALS", "HEXISTS", "HLEN", "HRANDFIELD",
  "LRANGE", "LLEN", "LINDEX", "LPOS", "SCARD", "SISMEMBER", "SMEMBERS", "SRANDMEMBER",
  "ZRANGE", "ZREVRANGE", "ZRANGEBYSCORE", "ZREVRANGEBYSCORE", "ZCARD", "ZSCORE", "ZMSCORE",
  "TYPE", "TTL", "PTTL", "EXISTS", "DUMP", "OBJECT", "STRALGO", "BITCOUNT", "BITPOS",
  "SCAN", "DBSIZE", "RANDOMKEY", "TIME", "LASTSAVE", "INFO", "COMMAND", "MEMORY",
  "XLEN", "XRANGE", "XREVRANGE", "XPENDING", "XINFO", "GEOSEARCH", "GEODIST", "GEOHASH",
  "PFCOUNT", "PUBSUB",
]);

const CONNECTION_COMMANDS = new Set(["SELECT", "AUTH", "HELLO", "QUIT", "RESET", "MONITOR", "SYNC", "PSYNC"]);
const SERVER_WRITE_COMMANDS = new Set([
  "ACL", "CONFIG", "CLUSTER", "CLIENT", "SHUTDOWN", "REPLICAOF", "SLAVEOF", "SAVE", "BGSAVE",
  "BGREWRITEAOF", "SWAPDB", "MIGRATE", "SCRIPT", "FUNCTION", "FLUSHALL", "DEBUG", "MODULE",
  "SLOWLOG", "LATENCY", "SENTINEL", "FAILOVER", "EVAL", "EVALSHA", "FCALL",
]);
const SERVER_READ_COMMANDS = new Set(["INFO", "COMMAND", "TIME", "LASTSAVE", "PUBSUB"]);
const CONFIRM_COMMANDS = new Set([
  "DEL", "UNLINK", "FLUSHDB", "FLUSHALL", "RENAME", "RENAMENX", "MOVE", "RESTORE", "KEYS",
  "EVAL", "EVALSHA", "FCALL", "SCRIPT", "FUNCTION", "MIGRATE", "SWAPDB", "ACL", "CONFIG", "GETDEL",
  "CLUSTER", "CLIENT", "SHUTDOWN", "REPLICAOF", "SLAVEOF", "SAVE", "BGSAVE", "BGREWRITEAOF", "DEBUG",
  "MODULE", "SLOWLOG", "LATENCY", "SENTINEL", "FAILOVER",
]);

/**
 * NagaDB CLI policy: unknown commands are writes. Server-wide commands need
 * server scope, while SELECT and commands that replace/stream the connection
 * are blocked so a registered database cannot escape its selected DB index.
 */
export function redisCommandPolicy(args: string[], databaseIndex?: number): RedisCommandPolicy {
  const command = String(args[0] ?? "").trim().toUpperCase();
  if (!command) return { command, allowed: false, scope: "database", writes: false, confirm: false, reason: "enter a Redis command" };
  if (CONNECTION_COMMANDS.has(command))
    return { command, allowed: false, scope: "database", writes: false, confirm: false, reason: `${command} is disabled to keep execution inside the registered logical database` };
  if (["BLPOP", "BRPOP", "BRPOPLPUSH", "BLMOVE", "BLMPOP", "BZPOPMIN", "BZPOPMAX", "BZMPOP", "XREAD", "XREADGROUP", "WAIT", "WAITAOF", "SUBSCRIBE", "PSUBSCRIBE", "SSUBSCRIBE"].includes(command))
    return { command, allowed: false, scope: "database", writes: false, confirm: false, reason: `${command} may block or stream indefinitely and is disabled in the request/response console` };
  if (command === "MOVE" && databaseIndex !== undefined && Number(args[2]) !== databaseIndex)
    return { command, allowed: false, scope: "database", writes: false, confirm: false, reason: "MOVE cannot target a different logical database from this registered resource" };
  if (command === "COPY") {
    const dbOption = args.findIndex((arg) => arg.toUpperCase() === "DB");
    if (dbOption >= 0 && databaseIndex !== undefined && Number(args[dbOption + 1]) !== databaseIndex)
      return { command, allowed: false, scope: "database", writes: false, confirm: false, reason: "COPY cannot target a different logical database from this registered resource" };
  }
  if (SERVER_WRITE_COMMANDS.has(command) || command === "MEMORY" && args[1]?.toUpperCase() === "PURGE")
    return { command, allowed: true, scope: "server-write", writes: true, confirm: CONFIRM_COMMANDS.has(command) || command === "MEMORY" && args[1]?.toUpperCase() === "PURGE" };
  if (SERVER_READ_COMMANDS.has(command) || command === "MEMORY" && ["STATS", "DOCTOR", "MALLOC-STATS", "HELP"].includes(args[1]?.toUpperCase() ?? ""))
    return { command, allowed: true, scope: "server-read", writes: false, confirm: false };
  const writes = !READ_COMMANDS.has(command) || command === "GETDEL" || command === "GETEX";
  return {
    command,
    allowed: true,
    scope: "database",
    writes,
    confirm: CONFIRM_COMMANDS.has(command),
  };
}
