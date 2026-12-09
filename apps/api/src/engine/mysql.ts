import * as mysql from "mysql2/promise";
import { IDENT_RE, ApiError } from "@nagadb/shared";
import type { ServerCapabilities } from "@nagadb/shared";
import type { Op, OpClient } from "./postgres.js";

export interface ServerConn {
  host: string;
  port: number;
  adminUser: string;
  adminPassword: string;
  ssl: string;
}

const SYSTEM_SCHEMAS = ["mysql", "information_schema", "performance_schema", "sys"];

function qi(name: string): string {
  if (!IDENT_RE.test(name)) throw new ApiError(422, "VALIDATION_ERROR", `invalid identifier "${name}"`);
  return `\`${name.replaceAll("`", "``")}\``;
}

function qUser(name: string): string {
  if (!IDENT_RE.test(name)) throw new ApiError(422, "VALIDATION_ERROR", `invalid user "${name}"`);
  return `'${name.replaceAll("'", "''")}'@'%'`;
}

function mysqlConfig(c: ServerConn, database?: string): mysql.ConnectionOptions {
  return {
    host: c.host,
    port: c.port,
    user: c.adminUser,
    password: c.adminPassword,
    database,
    ssl:
      c.ssl === "disable" || c.ssl === "prefer"
        ? undefined
        : c.ssl === "verify-full"
          ? { rejectUnauthorized: true }
          : { rejectUnauthorized: false },
    connectTimeout: 5000,
    multipleStatements: false,
    bigNumberStrings: true,
  };
}

export async function withAdmin<T>(conn: ServerConn, fn: (c: mysql.Connection) => Promise<T>, database?: string): Promise<T> {
  const client = await mysql.createConnection(mysqlConfig(conn, database)).catch((e) => {
    throw mapMyError(e);
  });
  try {
    return await fn(client);
  } catch (e: any) {
    throw mapMyError(e);
  } finally {
    await client.end().catch(() => {});
  }
}

function mapMyError(e: any): ApiError {
  if (e instanceof ApiError) return e;
  const code = e?.code;
  const errno = e?.errno;
  if (code === "ER_ACCESS_DENIED_ERROR" || errno === 1045)
    return new ApiError(422, "AUTH_FAILED", "server admin credentials rejected");
  if (code === "ER_DBACCESS_DENIED_ERROR" || code === "ER_ACCESS_DENIED_NO_PASSWORD_ERROR" || errno === 1044 || errno === 1142 || errno === 1227)
    return new ApiError(422, "INSUFFICIENT_PRIVILEGE", "admin credentials lack required privileges");
  if (code === "ER_DB_CREATE_EXISTS" || errno === 1007) return new ApiError(409, "DB_EXISTS", "database already exists");
  if (code === "ER_CANNOT_USER" || errno === 1396) return new ApiError(409, "ROLE_EXISTS", "user already exists or operation failed");
  if (code === "ER_BAD_DB_ERROR" || errno === 1049) return new ApiError(404, "VALIDATION_ERROR", "database not found");
  if (code === "ER_NO_SUCH_TABLE" || errno === 1146) return new ApiError(404, "VALIDATION_ERROR", "table not found");
  if (e?.message?.includes("SSL") || e?.message?.includes("ssl") || code === "HANDSHAKE_SSL_ERROR")
    return new ApiError(422, "SSL_ERROR", "SSL connection failed");
  if (["EAI_AGAIN", "ENOTFOUND"].includes(code))
    return new ApiError(422, "SERVER_UNREACHABLE", "server hostname could not be resolved from the API runtime");
  if (["ECONNREFUSED", "ETIMEDOUT", "ECONNRESET", "EHOSTUNREACH"].includes(code) || e?.message?.includes("timeout"))
    return new ApiError(422, "SERVER_UNREACHABLE", "cannot connect to server");
  return new ApiError(500, "INTERNAL", e?.message ?? "mysql error");
}

const q = async (c: mysql.Connection, sql: string, args: unknown[] = []) => (await c.query(sql, args))[0] as any[];

/** pg-style "schema" args map to the database itself ("public" or empty → current db) */
function effSchema(schema: string | undefined, database: string): string {
  return !schema || schema === "public" ? database : schema;
}

export async function testConnection(conn: ServerConn) {
  const start = Date.now();
  return withAdmin(conn, async (c) => {
    const [v] = await c.query("SELECT VERSION() v");
    const dbs = await q(c, `SELECT count(*) n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME NOT IN (${SYSTEM_SCHEMAS.map(() => "?").join(",")})`, SYSTEM_SCHEMAS);
    const users = await q(c, `SELECT count(DISTINCT user) n FROM mysql.user`).catch(() => [{ n: 0 }]);
    const capabilities = await probeCapabilities(c).catch(() => null);
    return {
      ok: true as const,
      version: (v as any[])[0].v,
      latencyMs: Date.now() - start,
      databaseCount: Number(dbs[0].n),
      userCount: Number(users[0].n),
      capabilities,
    };
  });
}

/** Global grants say what's allowed in principle; the scratch database proves CREATE/DROP for real. */
async function probeCapabilities(c: mysql.Connection): Promise<ServerCapabilities> {
  const grantRows = await q(c, "SHOW GRANTS FOR CURRENT_USER").catch(() => [] as any[]);
  const privs = new Set<string>();
  for (const row of grantRows) {
    const line = String(Object.values(row)[0] ?? "");
    const m = /^GRANT (.+?) ON \*\.\*/i.exec(line.trim());
    if (m) for (const p of m[1].split(",")) privs.add(p.trim().toUpperCase());
  }
  const all = privs.has("ALL PRIVILEGES");
  const has = (p: string) => all || privs.has(p);
  const caps: ServerCapabilities = {
    superuser: all,
    createDatabase: has("CREATE"),
    dropDatabase: has("DROP"),
    renameDatabase: false, // rename is unsupported on mysql regardless of privileges
    manageRoles: has("CREATE USER") || has("ROLE_ADMIN"),
    cloneDatabase: has("CREATE"),
    terminateBackends: has("CONNECTION_ADMIN") || has("SUPER"),
  };
  const probe = `ndb_snap_cap_${Date.now().toString(36)}`;
  try {
    await c.query(`CREATE DATABASE ${qi(probe)}`);
    caps.createDatabase = true;
    caps.cloneDatabase = true;
    try {
      await c.query(`DROP DATABASE ${qi(probe)}`);
    } catch {
      caps.dropDatabase = false;
    }
  } catch {
    caps.createDatabase = caps.dropDatabase = caps.cloneDatabase = false;
  }
  return caps;
}

async function copyTables(c: mysql.Connection, template: string, name: string, withData: boolean) {
  const tables = await q(
    c,
    `SELECT TABLE_NAME name, TABLE_TYPE kind FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'`,
    [template],
  );
  await c.query("SET FOREIGN_KEY_CHECKS = 0");
  try {
    for (const t of tables) {
      await c.query(`CREATE TABLE ${qi(name)}.${qi(t.name)} LIKE ${qi(template)}.${qi(t.name)}`);
      if (withData) await c.query(`INSERT INTO ${qi(name)}.${qi(t.name)} SELECT * FROM ${qi(template)}.${qi(t.name)}`);
    }
  } finally {
    await c.query("SET FOREIGN_KEY_CHECKS = 1");
  }
}

export async function cloneDatabase(conn: ServerConn, template: string, name: string) {
  return withAdmin(conn, async (c) => {
    await c.query(`CREATE DATABASE ${qi(name)}`);
    try {
      await copyTables(c, template, name, true);
    } catch (e) {
      await c.query(`DROP DATABASE IF EXISTS ${qi(name)}`).catch(() => {});
      throw e;
    }
  });
}

export async function cloneSchema(conn: ServerConn, template: string, name: string) {
  return withAdmin(conn, async (c) => {
    await c.query(`CREATE DATABASE ${qi(name)}`);
    try {
      await copyTables(c, template, name, false);
    } catch (e) {
      await c.query(`DROP DATABASE IF EXISTS ${qi(name)}`).catch(() => {});
      throw e;
    }
  });
}

export async function createDatabase(conn: ServerConn, name: string, owner?: string) {
  await withAdmin(conn, async (c) => {
    await c.query(`CREATE DATABASE ${qi(name)}`);
    if (owner) await c.query(`GRANT ALL PRIVILEGES ON ${qi(name)}.* TO ${qUser(owner)}`);
  });
}

export async function dropDatabase(conn: ServerConn, name: string) {
  await withAdmin(conn, async (c) => {
    await c.query(`DROP DATABASE IF EXISTS ${qi(name)}`);
  });
}

export async function createRole(conn: ServerConn, name: string, password: string) {
  const pw = password.replaceAll("'", "''");
  await withAdmin(conn, async (c) => {
    await c.query(`CREATE USER ${qUser(name)} IDENTIFIED BY '${pw}'`);
  });
}

export async function setRolePassword(conn: ServerConn, name: string, password: string) {
  const pw = password.replaceAll("'", "''");
  await withAdmin(conn, async (c) => {
    await c.query(`ALTER USER ${qUser(name)} IDENTIFIED BY '${pw}'`);
    await c.query("FLUSH PRIVILEGES");
  });
}

export async function dropRole(conn: ServerConn, name: string) {
  await withAdmin(conn, async (c) => {
    await c.query(`DROP USER IF EXISTS ${qUser(name)}`);
  });
}

export async function grantConnect(conn: ServerConn, _database: string, role: string) {
  await withAdmin(conn, async (c) => {
    await c.query(`GRANT USAGE ON *.* TO ${qUser(role)}`);
    await c.query("FLUSH PRIVILEGES");
  });
}

export async function grantDb(conn: ServerConn, database: string, role: string) {
  await withAdmin(conn, async (c) => {
    await c.query(`GRANT ALL PRIVILEGES ON ${qi(database)}.* TO ${qUser(role)}`);
    await c.query("FLUSH PRIVILEGES");
  });
}

/** MySQL has no object ownership; this is the same privilege grant as grantDb. */
export async function grantDbPrivileges(conn: ServerConn, database: string, role: string) {
  return grantDb(conn, database, role);
}

const LEVEL_PRIVS: Record<string, string> = {
  read: "SELECT",
  readwrite: "SELECT, INSERT, UPDATE, DELETE",
  all: "ALL PRIVILEGES",
};

export async function grantTablePrivileges(conn: ServerConn, database: string, role: string, level: "read" | "readwrite" | "all") {
  const grants = LEVEL_PRIVS[level] ?? "SELECT";
  await withAdmin(conn, async (c) => {
    await c.query(`GRANT ${grants} ON ${qi(database)}.* TO ${qUser(role)}`);
    await c.query("FLUSH PRIVILEGES");
  });
}

export async function revokeDbPrivileges(conn: ServerConn, database: string, role: string) {
  await withAdmin(conn, async (c) => {
    await c.query(`REVOKE ALL PRIVILEGES ON ${qi(database)}.* FROM ${qUser(role)}`);
    await c.query("FLUSH PRIVILEGES");
  });
}

async function dbSize(c: mysql.Connection, database: string): Promise<number> {
  const r = await q(
    c,
    `SELECT coalesce(sum(DATA_LENGTH + INDEX_LENGTH), 0) s FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?`,
    [database],
  );
  return Number(r[0].s);
}

export async function clearDatabase(conn: ServerConn, database: string, _ownerRole: string, mode: "all" | "data") {
  return withAdmin(conn, async (c) => {
    const before = await dbSize(c, database);
    let rowsCleared: number | undefined;
    if (mode === "all") {
      const views = await q(c, `SELECT TABLE_NAME n FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ?`, [database]);
      for (const v of views) await c.query(`DROP VIEW IF EXISTS ${qi(database)}.${qi(v.n)}`);
      const tables = await q(
        c,
        `SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'`,
        [database],
      );
      await c.query("SET FOREIGN_KEY_CHECKS = 0");
      try {
        for (const t of tables) await c.query(`DROP TABLE ${qi(database)}.${qi(t.n)}`);
      } finally {
        await c.query("SET FOREIGN_KEY_CHECKS = 1");
      }
      const routines = await q(
        c,
        `SELECT ROUTINE_NAME n, ROUTINE_TYPE t FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ?`,
        [database],
      );
      for (const r of routines) await c.query(`DROP ${r.t === "PROCEDURE" ? "PROCEDURE" : "FUNCTION"} IF EXISTS ${qi(database)}.${qi(r.n)}`);
    } else {
      const r = await q(
        c,
        `SELECT coalesce(sum(TABLE_ROWS), 0) n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'`,
        [database],
      );
      rowsCleared = Number(r[0].n);
      const tables = await q(
        c,
        `SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'`,
        [database],
      );
      await c.query("SET FOREIGN_KEY_CHECKS = 0");
      try {
        for (const t of tables) await c.query(`TRUNCATE TABLE ${qi(database)}.${qi(t.n)}`);
      } finally {
        await c.query("SET FOREIGN_KEY_CHECKS = 1");
      }
    }
    const after = await dbSize(c, database);
    return { freedBytes: Math.max(0, before - after), rowsCleared };
  });
}

export async function listDatabases(conn: ServerConn) {
  return withAdmin(conn, async (c) => {
    const r = await q(
      c,
      `SELECT s.SCHEMA_NAME AS name, s.DEFAULT_CHARACTER_SET_NAME AS encoding,
              s.DEFAULT_COLLATION_NAME AS \`collate\`,
              coalesce(t.size, 0) AS size, coalesce(t.tables, 0) AS tables,
              coalesce(p.conns, 0) AS conns
       FROM information_schema.SCHEMATA s
       LEFT JOIN (
         SELECT TABLE_SCHEMA, sum(DATA_LENGTH + INDEX_LENGTH) size, count(*) tables
         FROM information_schema.TABLES GROUP BY TABLE_SCHEMA
       ) t ON t.TABLE_SCHEMA = s.SCHEMA_NAME
       LEFT JOIN (
         SELECT DB, count(*) conns FROM information_schema.PROCESSLIST WHERE DB IS NOT NULL GROUP BY DB
       ) p ON p.DB = s.SCHEMA_NAME
       WHERE s.SCHEMA_NAME NOT IN (${SYSTEM_SCHEMAS.map(() => "?").join(",")})
       ORDER BY size DESC`,
      SYSTEM_SCHEMAS,
    );
    return r.map((x: any) => ({
      name: x.name,
      owner: null,
      sizeBytes: Number(x.size),
      connections: Number(x.conns),
      xactCommit: 0,
      xactRollback: 0,
      allowConnections: true,
      connectionLimit: 0,
      tablespace: null,
      encoding: x.encoding,
      collate: x.collate,
      deadlocks: 0,
      tempBytes: 0,
      cacheHitPct: null,
      tuples: { returned: 0, inserted: 0, updated: 0, deleted: 0 },
      statsResetAt: null,
      xidAge: 0,
    }));
  });
}

/** Per-database samples for the metrics history; MySQL has no commit counters here. */
export async function dbStats(conn: ServerConn) {
  const dbs = await listDatabases(conn);
  return dbs.map((d) => ({ name: d.name, connections: d.connections, commits: 0, sizeBytes: d.sizeBytes }));
}

export async function listRoles(conn: ServerConn) {
  return withAdmin(conn, async (c) => {
    const r = await q(
      c,
      `SELECT user name, max(Super_priv = 'Y') super, count(*) hosts FROM mysql.user GROUP BY user ORDER BY 1`,
    );
    return r.map((x: any) => ({ name: x.name, isSuperuser: !!Number(x.super), canLogin: true }));
  });
}

export async function databaseIsEmpty(conn: ServerConn, database: string) {
  return withAdmin(conn, async (c) => {
    const r = await q(c, `SELECT count(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?`, [database]);
    return Number(r[0].n) === 0;
  });
}

export async function serverInfo(conn: ServerConn) {
  return withAdmin(conn, async (c) => {
    const vars = await q(
      c,
      `SELECT VARIABLE_NAME name, VARIABLE_VALUE val FROM information_schema.GLOBAL_VARIABLES
       WHERE VARIABLE_NAME IN ('version','version_comment','max_connections','innodb_buffer_pool_size','time_zone','character_set_server','collation_server','datadir','socket','port','log_bin','have_ssl')`,
    ).catch(async () => {
      const [r] = await c.query(`SHOW GLOBAL VARIABLES WHERE Variable_name IN ('version','version_comment','max_connections','innodb_buffer_pool_size','time_zone','character_set_server','collation_server','datadir','socket','port','log_bin','have_ssl')`);
      return (r as any[]).map((x: any) => ({ name: x.Variable_name, val: x.Value }));
    });
    const v = Object.fromEntries(vars.map((x: any) => [String(x.name).toLowerCase(), String(x.val ?? "")]));
    const status = await q(c, `SHOW GLOBAL STATUS`);
    const st = Object.fromEntries(status.map((x: any) => [x.Variable_name ?? x.VARIABLE_NAME, x.Value ?? x.VARIABLE_VALUE]));
    const stats = await q(
      c,
      `SELECT count(DISTINCT SCHEMA_NAME) n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME NOT IN (${SYSTEM_SCHEMAS.map(() => "?").join(",")})`,
      SYSTEM_SCHEMAS,
    );
    const size = await q(
      c,
      `SELECT coalesce(sum(DATA_LENGTH + INDEX_LENGTH), 0) size FROM information_schema.TABLES WHERE TABLE_SCHEMA NOT IN (${SYSTEM_SCHEMAS.map(() => "?").join(",")})`,
      SYSTEM_SCHEMAS,
    );
    const connStates = await q(c, `SELECT COMMAND state, count(*) n FROM information_schema.PROCESSLIST GROUP BY 1`);
    const topDbs = await q(
      c,
      `SELECT TABLE_SCHEMA name, sum(DATA_LENGTH + INDEX_LENGTH) size FROM information_schema.TABLES
       WHERE TABLE_SCHEMA NOT IN (${SYSTEM_SCHEMAS.map(() => "?").join(",")})
       GROUP BY 1 ORDER BY size DESC LIMIT 8`,
      SYSTEM_SCHEMAS,
    );
    return {
      version: v.version,
      timezone: v.time_zone,
      encoding: v.character_set_server,
      locale: v.collation_server,
      maxConnections: Number(v.max_connections),
      sharedBuffers: v.innodb_buffer_pool_size,
      workMem: null,
      effectiveCacheSize: null,
      maintenanceWorkMem: null,
      maxWalSize: null,
      checkpointTimeout: null,
      walLevel: v.log_bin === "ON" || v.log_bin === "1" ? "binlog" : "off",
      hotStandby: false,
      autovacuum: false,
      maxWorkers: null,
      maxParallelWorkers: null,
      sslEnabled: v.have_ssl === "YES" || v.have_ssl === "1",
      uptimeSeconds: Number(st.Uptime ?? 0),
      databaseCount: Number(stats[0].n),
      totalSizeBytes: Number(size[0].size),
      activeConnections: Number(st.Threads_connected ?? 0),
      connectionsByState: connStates.map((x: any) => ({ state: String(x.state), count: Number(x.n) })),
      topDatabases: topDbs.map((d: any) => ({ name: d.name, sizeBytes: Number(d.size), connections: 0 })),
      xacts: {
        committed: Number(st.Com_commit ?? st.Com_xa_commit ?? 0),
        rolledBack: Number(st.Com_rollback ?? 0),
        deadlocks: Number(st.Innodb_deadlocks ?? 0),
        avgCommitsPerSec: Math.max(0, Number(st.Questions ?? st.Queries ?? 0) / Math.max(1, Number(st.Uptime ?? 1))),
      },
      host: null,
      extensions: [],
      flavor: v.version_comment,
    };
  });
}

export async function listTables(conn: ServerConn, database: string) {
  return withAdmin(conn, async (c) => {
    const r = await q(
      c,
      `SELECT t.TABLE_SCHEMA \`schema\`, t.TABLE_NAME name,
              CASE t.TABLE_TYPE WHEN 'VIEW' THEN 'view' ELSE 'table' END kind,
              t.TABLE_ROWS \`rows\`, coalesce(t.DATA_LENGTH + t.INDEX_LENGTH, 0) size,
              (SELECT count(DISTINCT INDEX_NAME) FROM information_schema.STATISTICS s
                WHERE s.TABLE_SCHEMA = t.TABLE_SCHEMA AND s.TABLE_NAME = t.TABLE_NAME) idx,
              t.ENGINE engine, t.CREATE_TIME created, t.UPDATE_TIME updated
       FROM information_schema.TABLES t
       WHERE t.TABLE_SCHEMA = ?
       ORDER BY size DESC`,
      [database],
    );
    return r.map((t: any) => ({
      schema: t.schema,
      name: t.name,
      kind: t.kind,
      rows: t.rows === null ? null : Number(t.rows),
      sizeBytes: Number(t.size),
      indexes: Number(t.idx),
      seqScans: 0,
      idxScans: 0,
      lastVacuumAt: null,
      lastAnalyzeAt: null,
      engine: t.engine,
    }));
  });
}

const COL_TYPE_RE = /^[a-zA-Z0-9_]+(\s*\(\s*[0-9,\s]+\))?(\s+unsigned)?$/;

export async function createTable(
  conn: ServerConn,
  database: string,
  schema: string,
  table: string,
  columns: { name: string; type: string; notNull?: boolean; pk?: boolean }[],
  _owner?: string,
) {
  if (!IDENT_RE.test(table)) throw new ApiError(422, "VALIDATION_ERROR", "invalid table name");
  const sch = effSchema(schema, database);
  if (!IDENT_RE.test(sch)) throw new ApiError(422, "VALIDATION_ERROR", "invalid schema name");
  if (!columns.length) throw new ApiError(422, "VALIDATION_ERROR", "at least one column required");
  const seen = new Set<string>();
  const defs = columns.map((col) => {
    if (!IDENT_RE.test(col.name)) throw new ApiError(422, "VALIDATION_ERROR", `invalid column name "${col.name}"`);
    if (seen.has(col.name)) throw new ApiError(422, "VALIDATION_ERROR", `duplicate column "${col.name}"`);
    seen.add(col.name);
    const type = col.type.trim().toLowerCase();
    if (!COL_TYPE_RE.test(type)) throw new ApiError(422, "VALIDATION_ERROR", `invalid type "${col.type}"`);
    return `${qi(col.name)} ${type}${col.pk ? " PRIMARY KEY" : ""}${col.notNull && !col.pk ? " NOT NULL" : ""}`;
  });
  await withAdmin(conn, async (c) => {
    const exists = await q(
      c,
      `SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
      [sch, table],
    );
    if (exists.length) throw new ApiError(409, "DB_EXISTS", "table already exists");
    await c.query(`CREATE TABLE ${qi(sch)}.${qi(table)} (${defs.join(", ")})`);
  });
}

export async function describeTable(conn: ServerConn, database: string, schema: string, table: string) {
  const sch = effSchema(schema, database);
  return withAdmin(conn, async (c) => {
    const cols = await q(
      c,
      `SELECT c.COLUMN_NAME name, c.COLUMN_TYPE type, c.IS_NULLABLE = 'YES' nullable,
              c.COLUMN_DEFAULT \`default\`,
              EXISTS (
                SELECT 1 FROM information_schema.KEY_COLUMN_USAGE kcu
                WHERE kcu.CONSTRAINT_NAME = 'PRIMARY' AND kcu.TABLE_SCHEMA = c.TABLE_SCHEMA
                  AND kcu.TABLE_NAME = c.TABLE_NAME AND kcu.COLUMN_NAME = c.COLUMN_NAME
              ) pk
       FROM information_schema.COLUMNS c
       WHERE c.TABLE_SCHEMA = ? AND c.TABLE_NAME = ? ORDER BY c.ORDINAL_POSITION`,
      [sch, table],
    );
    if (!cols.length) throw new ApiError(404, "VALIDATION_ERROR", "table not found");
    const idx = await q(
      c,
      `SELECT INDEX_NAME name, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) cols,
              max(NON_UNIQUE) nonunique, INDEX_TYPE type
       FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? GROUP BY INDEX_NAME, INDEX_TYPE`,
      [sch, table],
    );
    const stat = await q(
      c,
      `SELECT TABLE_ROWS \`rows\`, coalesce(DATA_LENGTH + INDEX_LENGTH, 0) size, TABLE_TYPE kind, ENGINE engine
       FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
      [sch, table],
    );
    const fks = await q(
      c,
      `SELECT COLUMN_NAME col, REFERENCED_TABLE_SCHEMA refSchema, REFERENCED_TABLE_NAME refTable, REFERENCED_COLUMN_NAME refCol
       FROM information_schema.KEY_COLUMN_USAGE
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND REFERENCED_TABLE_NAME IS NOT NULL`,
      [sch, table],
    );
    const s = stat[0];
    return {
      schema: sch,
      name: table,
      kind: s?.kind === "VIEW" ? "view" : "table",
      columns: cols.map((x: any) => ({ ...x, nullable: !!Number(x.nullable), pk: !!Number(x.pk) })),
      fks,
      indexes: idx.map((i: any) => ({
        name: i.name,
        def: `${i.nonunique ? "INDEX" : "UNIQUE"} (${i.cols}) ${i.type}`,
        sizeBytes: 0,
      })),
      stats: s
        ? {
            rows: Number(s.rows ?? 0),
            sizeBytes: Number(s.size),
            seqScans: 0,
            idxScans: 0,
            deadTuples: 0,
            lastVacuumAt: null,
            lastAnalyzeAt: null,
          }
        : null,
    };
  });
}

export async function listColumns(conn: ServerConn, database: string) {
  return withAdmin(conn, async (c) => {
    const r = await q(
      c,
      `SELECT TABLE_SCHEMA \`schema\`, TABLE_NAME \`table\`, COLUMN_NAME name,
              COLUMN_TYPE type, IS_NULLABLE = 'YES' nullable, COLUMN_DEFAULT \`default\`
       FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY 1, 2, ORDINAL_POSITION`,
      [database],
    );
    return r.map((x: any) => ({ ...x, nullable: !!Number(x.nullable) }));
  });
}

export async function listSchemas(conn: ServerConn, database: string) {
  return withAdmin(conn, async (c) => {
    const r = await q(
      c,
      `SELECT count(*) tables, coalesce(sum(DATA_LENGTH + INDEX_LENGTH), 0) size
       FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?`,
      [database],
    );
    return [{ name: database, owner: null, tables: Number(r[0].tables), sizeBytes: Number(r[0].size) }];
  });
}

export async function createSchema(conn: ServerConn, _database: string, name: string) {
  if (!IDENT_RE.test(name)) throw new ApiError(422, "VALIDATION_ERROR", "invalid schema name");
  return withAdmin(conn, (c) => c.query(`CREATE DATABASE ${qi(name)}`));
}

export async function renameDatabase(_conn: ServerConn, _oldName: string, _newName: string) {
  throw new ApiError(422, "VALIDATION_ERROR", "rename is unsupported on mysql");
}

export async function databaseSize(_conn: ServerConn, _name: string) {
  throw new ApiError(422, "VALIDATION_ERROR", "database size lookup is unsupported on mysql");
}

export async function queryInsights(_conn: ServerConn, _database: string, _limit = 25) {
  throw new ApiError(422, "VALIDATION_ERROR", "query insights are postgres only");
}

export async function alterSchemaOwner(_conn: ServerConn, _database: string, _schema: string, _owner: string) {
  throw new ApiError(422, "VALIDATION_ERROR", "schema ownership is unsupported on mysql");
}

export async function dropSchema(conn: ServerConn, _database: string, name: string) {
  if (SYSTEM_SCHEMAS.includes(name) || !IDENT_RE.test(name))
    throw new ApiError(422, "VALIDATION_ERROR", "cannot drop this schema");
  return withAdmin(conn, (c) => c.query(`DROP DATABASE ${qi(name)}`));
}

const FILTER_OPS: Record<string, string> = {
  eq: "=",
  neq: "<>",
  gt: ">",
  gte: ">=",
  lt: "<",
  lte: "<=",
  like: "LIKE",
  ilike: "LIKE",
};

async function validColumns(c: mysql.Connection, sch: string, table: string) {
  const cols = await q(
    c,
    `SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
    [sch, table],
  );
  const valid = new Set(cols.map((r: any) => r.name));
  if (!valid.size) throw new ApiError(404, "VALIDATION_ERROR", "table not found");
  return valid;
}

export async function listRows(
  conn: ServerConn,
  database: string,
  schema: string,
  table: string,
  opts: {
    limit?: number;
    offset?: number;
    sort?: string;
    dir?: "asc" | "desc";
    filters?: { col: string; op: string; value?: string }[];
    includeTotal?: boolean;
  },
) {
  const sch = effSchema(schema, database);
  if (!IDENT_RE.test(sch) || !IDENT_RE.test(table)) throw new ApiError(422, "VALIDATION_ERROR", "bad identifier");
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 500);
  const offset = Math.max(opts.offset ?? 0, 0);

  return withAdmin(conn, async (c) => {
    const valid = await validColumns(c, sch, table);
    const where: string[] = [];
    const params: unknown[] = [];
    for (const f of opts.filters ?? []) {
      if (!valid.has(f.col)) continue;
      if (f.op === "isnull") {
        where.push(`${qi(f.col)} IS NULL`);
      } else if (f.op === "notnull") {
        where.push(`${qi(f.col)} IS NOT NULL`);
      } else if (FILTER_OPS[f.op] && f.value !== undefined) {
        params.push(f.value);
        where.push(`${qi(f.col)} ${FILTER_OPS[f.op]} ?`);
      }
    }
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const orderSql =
      opts.sort && valid.has(opts.sort)
        ? `ORDER BY ${qi(opts.sort)} IS NULL, ${qi(opts.sort)} ${opts.dir === "desc" ? "DESC" : "ASC"}`
        : "";

    const countRows = opts.includeTotal
      ? await q(c, `SELECT count(*) AS total FROM ${qi(sch)}.${qi(table)} ${whereSql}`, params)
      : undefined;
    const [rows, fields] = await c.query(
      `SELECT * FROM ${qi(sch)}.${qi(table)} ${whereSql} ${orderSql} LIMIT ${limit + 1} OFFSET ${offset}`,
      params,
    );
    const hasMore = (rows as any[]).length > limit;
    return {
      columns: (fields as mysql.FieldPacket[]).map((f) => f.name),
      rows: (rows as any[]).slice(0, limit),
      total: countRows ? Number(countRows[0]?.total ?? 0) : undefined,
      hasMore,
      limit,
      offset,
    };
  });
}

export async function updateRows(
  conn: ServerConn,
  database: string,
  schema: string,
  table: string,
  edits: { where: Record<string, unknown>; set: Record<string, unknown> }[],
) {
  const sch = effSchema(schema, database);
  if (!IDENT_RE.test(sch) || !IDENT_RE.test(table)) throw new ApiError(422, "VALIDATION_ERROR", "bad identifier");
  if (!edits.length) return { updated: 0 };
  if (edits.length > 500) throw new ApiError(422, "VALIDATION_ERROR", "too many edits");

  return withAdmin(conn, async (c) => {
    const valid = await validColumns(c, sch, table);
    await c.beginTransaction();
    try {
      let updated = 0;
      for (const e of edits) {
        const params: unknown[] = [];
        const sets = Object.entries(e.set ?? {})
          .filter(([k]) => valid.has(k))
          .map(([k, v]) => `${qi(k)} = ${(params.push(v), "?")}`);
        const conds = Object.entries(e.where ?? {})
          .filter(([k]) => valid.has(k))
          .map(([k, v]) => `${qi(k)} <=> ${(params.push(v), "?")}`);
        if (!sets.length || !conds.length) continue;
        const [r] = await c.query(
          `UPDATE ${qi(sch)}.${qi(table)} SET ${sets.join(", ")} WHERE ${conds.join(" AND ")}`,
          params,
        );
        updated += (r as mysql.ResultSetHeader).affectedRows ?? 0;
      }
      await c.commit();
      return { updated };
    } catch (e) {
      await c.rollback().catch(() => {});
      throw e;
    }
  });
}

export async function deleteRows(
  conn: ServerConn,
  database: string,
  schema: string,
  table: string,
  wheres: Record<string, unknown>[],
) {
  const sch = effSchema(schema, database);
  if (!IDENT_RE.test(sch) || !IDENT_RE.test(table)) throw new ApiError(422, "VALIDATION_ERROR", "bad identifier");
  if (!wheres.length) return { deleted: 0 };
  if (wheres.length > 500) throw new ApiError(422, "VALIDATION_ERROR", "too many rows");

  return withAdmin(conn, async (c) => {
    const valid = await validColumns(c, sch, table);
    await c.beginTransaction();
    try {
      let deleted = 0;
      for (const w of wheres) {
        const params: unknown[] = [];
        const conds = Object.entries(w)
          .filter(([k]) => valid.has(k))
          .map(([k, v]) => `${qi(k)} <=> ${(params.push(v), "?")}`);
        if (!conds.length) continue;
        const [r] = await c.query(
          `DELETE FROM ${qi(sch)}.${qi(table)} WHERE ${conds.join(" AND ")}`,
          params,
        );
        deleted += (r as mysql.ResultSetHeader).affectedRows ?? 0;
      }
      await c.commit();
      return { deleted };
    } catch (e) {
      await c.rollback().catch(() => {});
      throw e;
    }
  });
}

export async function insertRows(
  conn: ServerConn,
  database: string,
  schema: string,
  table: string,
  rows: Record<string, unknown>[],
) {
  const sch = effSchema(schema, database);
  if (!IDENT_RE.test(sch) || !IDENT_RE.test(table)) throw new ApiError(422, "VALIDATION_ERROR", "bad identifier");
  if (!rows.length) return { inserted: 0 };
  if (rows.length > 500) throw new ApiError(422, "VALIDATION_ERROR", "too many rows");

  return withAdmin(conn, async (c) => {
    const valid = await validColumns(c, sch, table);
    await c.beginTransaction();
    try {
      let inserted = 0;
      for (const row of rows) {
        const entries = Object.entries(row ?? {}).filter(([k]) => valid.has(k));
        const [r] = entries.length
          ? await c.query(
              `INSERT INTO ${qi(sch)}.${qi(table)} (${entries.map(([k]) => qi(k)).join(", ")}) VALUES (${entries.map(() => "?").join(", ")})`,
              entries.map(([, v]) => v),
            )
          : await c.query(`INSERT INTO ${qi(sch)}.${qi(table)} () VALUES ()`);
        inserted += (r as mysql.ResultSetHeader).affectedRows ?? 0;
      }
      await c.commit();
      return { inserted };
    } catch (e) {
      await c.rollback().catch(() => {});
      throw e;
    }
  });
}

export async function runSql(conn: ServerConn, database: string, sql: string) {
  return withAdmin(conn, async (c) => {
    const t0 = performance.now();
    const [res, fields] = await c.query(sql);
    const ms = Math.round(performance.now() - t0);
    const rows = Array.isArray(res) ? res : [];
    return {
      fields: (fields ?? []).map((f: any) => f.name),
      rows: rows.slice(0, 500),
      rowCount: Array.isArray(res) ? rows.length : ((res as mysql.ResultSetHeader).affectedRows ?? 0),
      truncated: rows.length > 500,
      ms,
    };
  }, database);
}

export async function listActivity(conn: ServerConn) {
  return withAdmin(conn, async (c) => {
    const r = await q(
      c,
      `SELECT ID pid, USER \`user\`, DB db, COMMAND state, STATE wait, HOST app,
              TIME dur, LEFT(coalesce(INFO, ''), 300) q
       FROM information_schema.PROCESSLIST
       WHERE ID <> CONNECTION_ID()
       ORDER BY TIME DESC`,
    );
    return r.map((a: any) => ({
      pid: Number(a.pid),
      user: a.user,
      database: a.db,
      state: a.state,
      waitEvent: a.wait,
      app: a.app,
      duration: a.dur === null ? null : `${a.dur}s`,
      query: a.q,
    }));
  });
}

export async function terminateBackend(conn: ServerConn, pid: number) {
  return withAdmin(conn, async (c) => {
    await c.query(`KILL ${Number(pid)}`);
    return { terminated: true };
  });
}

export async function vacuumAnalyze(conn: ServerConn, database: string, table?: string) {
  await withAdmin(conn, async (c) => {
    const targets = table
      ? [table]
      : (await q(c, `SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'`, [database])).map((t: any) => t.n);
    for (const t of targets) {
      await c.query(`OPTIMIZE TABLE ${qi(database)}.${qi(t)}`);
      await c.query(`ANALYZE TABLE ${qi(database)}.${qi(t)}`);
    }
  });
}

export async function listExtensions(_conn: ServerConn, _database: string) {
  return [] as { name: string; version: string | null; installed: boolean; desc: string | null }[];
}

export async function createExtension(_conn: ServerConn, _database: string, _ext: string) {
  throw new ApiError(422, "VALIDATION_ERROR", "extensions are unsupported on mysql");
}

export async function dropExtension(_conn: ServerConn, _database: string, _ext: string) {
  throw new ApiError(422, "VALIDATION_ERROR", "extensions are unsupported on mysql");
}

export async function availableExtensions(_conn: ServerConn) {
  return [] as { name: string; installed: boolean; version: string | null; defaultVersion: string | null; comment: string | null }[];
}

export async function tableColumns(conn: ServerConn, database: string, schema: string, table: string) {
  const sch = effSchema(schema, database);
  if (!IDENT_RE.test(sch) || !IDENT_RE.test(table)) throw new ApiError(422, "VALIDATION_ERROR", "bad identifier");
  return withAdmin(conn, async (c) => {
    const r = await q(
      c,
      `SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
      [sch, table],
    );
    return r.map((x: any) => x.name);
  });
}

export async function listObjects(conn: ServerConn, database: string) {
  return withAdmin(conn, async (c) => {
    const [views, fns, triggers] = await Promise.all([
      q(c, `SELECT TABLE_SCHEMA \`schema\`, TABLE_NAME name FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ? ORDER BY 1, 2`, [database]),
      q(c, `SELECT ROUTINE_SCHEMA \`schema\`, ROUTINE_NAME name, ROUTINE_TYPE kind, DTD_IDENTIFIER ret
            FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? ORDER BY 1, 2`, [database]),
      q(c, `SELECT TRIGGER_SCHEMA \`schema\`, EVENT_OBJECT_TABLE \`table\`, TRIGGER_NAME name
            FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ? ORDER BY 1, 2, 3`, [database]),
    ]);
    return {
      views,
      matviews: [] as { schema: string; name: string }[],
      functions: fns.map((f: any) => ({ schema: f.schema, name: f.name, signature: `${f.name}() ${f.kind === "PROCEDURE" ? "proc" : `→ ${f.ret}`}` })),
      triggers,
      sequences: [] as { schema: string; name: string }[],
    };
  });
}

export async function tableGrants(conn: ServerConn, database: string) {
  return withAdmin(conn, async (c) => {
    const schemaPrivs = await q(
      c,
      `SELECT TABLE_SCHEMA \`schema\`, GRANTEE role, PRIVILEGE_TYPE privilege
       FROM information_schema.SCHEMA_PRIVILEGES WHERE TABLE_SCHEMA = ? ORDER BY 1, 2, 3`,
      [database],
    );
    const tablePrivs = await q(
      c,
      `SELECT TABLE_SCHEMA \`schema\`, TABLE_NAME \`table\`, GRANTEE role, PRIVILEGE_TYPE privilege
       FROM information_schema.TABLE_PRIVILEGES WHERE TABLE_SCHEMA = ? ORDER BY 1, 2, 3, 4`,
      [database],
    );
    const map = new Map<string, { schema: string; table: string; role: string; privileges: string[] }>();
    for (const row of [...schemaPrivs.map((r: any) => ({ ...r, table: "*" })), ...tablePrivs]) {
      const role = String(row.role).replace(/^'(.*)'@'(.*)'$/, "$1@$2");
      const k = `${row.schema}.${row.table}.${role}`;
      let e = map.get(k);
      if (!e) map.set(k, (e = { schema: row.schema, table: row.table, role, privileges: [] }));
      e.privileges.push(row.privilege);
    }
    return [...map.values()];
  });
}

const TABLE_PRIVS = new Set(["SELECT", "INSERT", "UPDATE", "DELETE", "DROP", "CREATE", "ALTER", "INDEX", "REFERENCES", "TRIGGER", "CREATE VIEW", "SHOW VIEW"]);

export async function grantTablePrivs(
  conn: ServerConn,
  database: string,
  schema: string,
  table: string,
  role: string,
  privs: string[],
) {
  const sch = effSchema(schema, database);
  if (!IDENT_RE.test(sch) || !IDENT_RE.test(table) || !IDENT_RE.test(role))
    throw new ApiError(422, "VALIDATION_ERROR", "invalid identifier");
  const list = [...new Set(privs.map((p) => p.toUpperCase()))];
  for (const p of list) if (!TABLE_PRIVS.has(p)) throw new ApiError(422, "VALIDATION_ERROR", `invalid privilege "${p}"`);
  if (!list.length) return { granted: [] as string[] };
  await withAdmin(conn, async (c) => {
    await c.query(`GRANT ${list.join(", ")} ON ${qi(sch)}.${qi(table)} TO ${qUser(role)}`);
    await c.query("FLUSH PRIVILEGES");
  });
  return { granted: list };
}

export async function revokeTablePrivs(conn: ServerConn, database: string, schema: string, table: string, role: string) {
  const sch = effSchema(schema, database);
  if (!IDENT_RE.test(sch) || !IDENT_RE.test(table) || !IDENT_RE.test(role))
    throw new ApiError(422, "VALIDATION_ERROR", "invalid identifier");
  await withAdmin(conn, async (c) => {
    await c.query(`REVOKE ALL PRIVILEGES ON ${qi(sch)}.${qi(table)} FROM ${qUser(role)}`);
    await c.query("FLUSH PRIVILEGES");
  });
}

const orows = async (c: OpClient, sql: string, args: unknown[] = []) => {
  const [r] = await (c as unknown as mysql.Connection).query(sql, args);
  return r as any[];
};

const opDb = (c: OpClient) => String((c as any).config?.database ?? "");

export const OPS: Op[] = [
  {
    id: "locks",
    label: "Blocking locks",
    category: "diagnostics",
    desc: "Sessions waiting on locks and who's blocking them",
    perDatabase: false,
    danger: "safe",
    args: [],
    run: async (c) => {
      try {
        return await orows(
          c,
          `SELECT waiting_pid blocked_pid, waiting_query blocked_query,
                  blocking_pid blocker_pid, blocking_query blocker_query, wait_age blocked_for
           FROM sys.innodb_lock_waits`,
        );
      } catch {
        throw new ApiError(422, "VALIDATION_ERROR", "lock diagnostics require the sys schema; unsupported on mysql");
      }
    },
  },
  {
    id: "long-queries",
    label: "Long queries",
    category: "diagnostics",
    desc: "Active queries running longer than N seconds",
    perDatabase: false,
    danger: "safe",
    args: [{ name: "seconds", label: "min duration (s)", type: "number", default: 30 }],
    run: (c, a) =>
      orows(
        c,
        `SELECT ID pid, USER \`user\`, DB db, TIME duration, LEFT(INFO, 300) query
         FROM information_schema.PROCESSLIST
         WHERE COMMAND = 'Query' AND TIME > ? AND ID <> CONNECTION_ID()
         ORDER BY TIME DESC`,
        [Number(a.seconds) || 30],
      ),
  },
  {
    id: "unused-indexes",
    label: "Unused indexes",
    category: "diagnostics",
    desc: "Indexes never scanned (requires the sys schema)",
    perDatabase: true,
    danger: "safe",
    args: [],
    run: async (c) => {
      try {
        return await orows(
          c,
          `SELECT object_schema \`schema\`, object_name \`table\`, index_name \`index\`
           FROM sys.schema_unused_indexes WHERE object_schema = DATABASE() ORDER BY 1, 2`,
        );
      } catch {
        throw new ApiError(422, "VALIDATION_ERROR", "unused-index diagnostics require the sys schema; unsupported on mysql");
      }
    },
  },
  {
    id: "dead-tuples",
    label: "Dead tuples",
    category: "diagnostics",
    desc: "Approximate table bloat via information_schema",
    perDatabase: true,
    danger: "safe",
    args: [],
    run: (c) =>
      orows(
        c,
        `SELECT TABLE_SCHEMA \`schema\`, TABLE_NAME name, TABLE_ROWS live, DATA_FREE free_bytes,
                UPDATE_TIME last_update
         FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'
         ORDER BY DATA_FREE DESC`,
      ),
  },
  {
    id: "slow-stats",
    label: "Slowest statements",
    category: "diagnostics",
    desc: "Top statements by total time (performance_schema digests)",
    perDatabase: true,
    danger: "safe",
    args: [{ name: "limit", label: "top N", type: "number", default: 20 }],
    run: async (c, a) => {
      try {
        return await orows(
          c,
          `SELECT COUNT_STAR calls, ROUND(SUM_TIMER_WAIT / 1e9, 1) total_ms,
                  ROUND(AVG_TIMER_WAIT / 1e9, 1) mean_ms, LEFT(DIGEST_TEXT, 300) query
           FROM performance_schema.events_statements_summary_by_digest
           WHERE SCHEMA_NAME = DATABASE()
           ORDER BY SUM_TIMER_WAIT DESC LIMIT ?`,
          [Number(a.limit) || 20],
        );
      } catch {
        throw new ApiError(422, "VALIDATION_ERROR", "statement digests require performance_schema; unsupported on mysql");
      }
    },
  },
  {
    id: "cancel-query",
    label: "Cancel query",
    category: "sessions",
    desc: "Cancel a running query without dropping the connection",
    perDatabase: false,
    danger: "write",
    args: [{ name: "pid", label: "connection id", type: "number", required: true }],
    run: async (c, a) => {
      await (c as unknown as mysql.Connection).query(`KILL QUERY ${Number(a.pid)}`);
      return { cancelled: true };
    },
  },
  {
    id: "kill-idle-tx",
    label: "Kill idle-in-transaction",
    category: "sessions",
    desc: "Terminate sessions idle in transaction longer than N minutes",
    perDatabase: false,
    danger: "destructive",
    args: [{ name: "minutes", label: "idle for (min)", type: "number", default: 10 }],
    run: async (c, a) => {
      const trx = await orows(
        c,
        `SELECT trx_mysql_thread_id pid FROM information_schema.innodb_trx
         WHERE trx_started < NOW() - INTERVAL ? MINUTE`,
        [Number(a.minutes) || 10],
      );
      for (const t of trx) await (c as unknown as mysql.Connection).query(`KILL ${Number(t.pid)}`).catch(() => {});
      return trx.map((t: any) => ({ pid: Number(t.pid), terminated: true }));
    },
  },
  {
    id: "checkpoint",
    label: "Flush binary logs",
    category: "maintenance",
    desc: "FLUSH BINARY LOGS — rotate the binlog now",
    perDatabase: false,
    danger: "write",
    args: [],
    run: async (c) => {
      await (c as unknown as mysql.Connection).query(`FLUSH BINARY LOGS`);
      return { done: true };
    },
  },
  {
    id: "reload-config",
    label: "Reload config",
    category: "maintenance",
    desc: "Reload grants and caches (FLUSH PRIVILEGES)",
    perDatabase: false,
    danger: "write",
    args: [],
    run: async (c) => {
      await (c as unknown as mysql.Connection).query(`FLUSH PRIVILEGES`);
      return { reloaded: true };
    },
  },
  {
    id: "reindex",
    label: "Optimize table",
    category: "maintenance",
    desc: "OPTIMIZE TABLE — rebuilds and reindexes a table or whole database",
    perDatabase: true,
    danger: "write",
    args: [
      { name: "scope", label: "scope", type: "select", options: ["database", "table"], default: "database" },
      { name: "table", label: "table (if scope=table)", type: "string" },
    ],
    run: async (c, a) => {
      const conn = c as unknown as mysql.Connection;
      const db = opDb(c);
      const targets =
        a.scope === "table"
          ? [String(a.table ?? "")]
          : (await orows(c, `SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'`, [db])).map((t: any) => t.n);
      if (!targets.length || targets.some((t) => !IDENT_RE.test(t)))
        throw new ApiError(422, "VALIDATION_ERROR", "table required");
      for (const t of targets) await conn.query(`OPTIMIZE TABLE ${qi(db)}.${qi(t)}`);
      return { done: true, tables: targets.length };
    },
  },
  {
    id: "reset-stats",
    label: "Reset statistics",
    category: "maintenance",
    desc: "Reset statement digests for this database",
    perDatabase: true,
    danger: "write",
    args: [],
    run: async (c) => {
      try {
        await (c as unknown as mysql.Connection).query(
          `UPDATE performance_schema.events_statements_summary_by_digest
           SET COUNT_STAR = 0, SUM_TIMER_WAIT = 0 WHERE SCHEMA_NAME = DATABASE()`,
        );
      } catch {
        await (c as unknown as mysql.Connection).query(`TRUNCATE TABLE performance_schema.events_statements_summary_by_digest`);
      }
      return { done: true };
    },
  },
  {
    id: "list-schemas",
    label: "List schemas",
    category: "schema",
    desc: "Schemas (databases) on the server with size",
    perDatabase: false,
    danger: "safe",
    args: [],
    run: (c) =>
      orows(
        c,
        `SELECT s.SCHEMA_NAME name, NULL owner, coalesce(sum(t.DATA_LENGTH + t.INDEX_LENGTH), 0) size_bytes
         FROM information_schema.SCHEMATA s
         LEFT JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = s.SCHEMA_NAME
         WHERE s.SCHEMA_NAME NOT IN ('mysql','information_schema','performance_schema','sys')
         GROUP BY 1 ORDER BY size_bytes DESC`,
      ),
  },
  {
    id: "create-schema",
    label: "Create schema",
    category: "schema",
    desc: "Create a new schema (database) on the server",
    perDatabase: false,
    danger: "write",
    args: [{ name: "name", label: "schema name", type: "string", required: true }],
    run: async (c, a) => {
      const name = String(a.name ?? "");
      if (!IDENT_RE.test(name)) throw new ApiError(422, "VALIDATION_ERROR", "invalid schema name");
      await (c as unknown as mysql.Connection).query(`CREATE DATABASE ${qi(name)}`);
      return { created: name };
    },
  },
  {
    id: "drop-schema",
    label: "Drop schema",
    category: "schema",
    desc: "Drop a schema (database) and everything in it",
    perDatabase: false,
    danger: "destructive",
    args: [{ name: "name", label: "schema name", type: "string", required: true }],
    run: async (c, a) => {
      const name = String(a.name ?? "");
      if (SYSTEM_SCHEMAS.includes(name) || !IDENT_RE.test(name))
        throw new ApiError(422, "VALIDATION_ERROR", "cannot drop this schema");
      await (c as unknown as mysql.Connection).query(`DROP DATABASE ${qi(name)}`);
      return { dropped: name };
    },
  },
  {
    id: "add_column",
    label: "Add column",
    category: "schema",
    desc: "Add a column to a table",
    perDatabase: true,
    danger: "write",
    args: [
      { name: "schema", label: "schema", type: "string", default: "public" },
      { name: "table", label: "table", type: "string", required: true },
      { name: "name", label: "column name", type: "string", required: true },
      { name: "type", label: "type", type: "string", required: true },
      { name: "nullable", label: "nullable", type: "boolean", default: true },
      { name: "default", label: "default expression", type: "string" },
    ],
    run: async (c, a) => {
      const sch = effSchema(String(a.schema || "public"), opDb(c));
      const table = String(a.table ?? "");
      const name = String(a.name ?? "");
      const type = String(a.type ?? "").trim().toLowerCase();
      if (!IDENT_RE.test(sch) || !IDENT_RE.test(table) || !IDENT_RE.test(name))
        throw new ApiError(422, "VALIDATION_ERROR", "invalid identifier");
      if (!COL_TYPE_RE.test(type)) throw new ApiError(422, "VALIDATION_ERROR", `invalid type "${a.type}"`);
      const def = String(a.default ?? "").trim();
      if (def && (def.length > 200 || def.includes(";")))
        throw new ApiError(422, "VALIDATION_ERROR", "invalid default expression");
      const nullable = a.nullable !== false && a.nullable !== "false";
      await (c as unknown as mysql.Connection).query(
        `ALTER TABLE ${qi(sch)}.${qi(table)} ADD COLUMN ${qi(name)} ${type}${nullable ? "" : " NOT NULL"}${def ? ` DEFAULT ${def}` : ""}`,
      );
      return { added: name };
    },
  },
  {
    id: "drop_column",
    label: "Drop column",
    category: "schema",
    desc: "Drop a column from a table",
    perDatabase: true,
    danger: "destructive",
    args: [
      { name: "schema", label: "schema", type: "string", default: "public" },
      { name: "table", label: "table", type: "string", required: true },
      { name: "name", label: "column name", type: "string", required: true },
    ],
    run: async (c, a) => {
      const sch = effSchema(String(a.schema || "public"), opDb(c));
      const table = String(a.table ?? "");
      const name = String(a.name ?? "");
      if (!IDENT_RE.test(sch) || !IDENT_RE.test(table) || !IDENT_RE.test(name))
        throw new ApiError(422, "VALIDATION_ERROR", "invalid identifier");
      await (c as unknown as mysql.Connection).query(`ALTER TABLE ${qi(sch)}.${qi(table)} DROP COLUMN ${qi(name)}`);
      return { dropped: name };
    },
  },
  {
    id: "alter_column",
    label: "Alter column",
    category: "schema",
    desc: "Change a column's type, nullability, or default",
    perDatabase: true,
    danger: "write",
    args: [
      { name: "schema", label: "schema", type: "string", default: "public" },
      { name: "table", label: "table", type: "string", required: true },
      { name: "column", label: "column name", type: "string", required: true },
      { name: "type", label: "new type", type: "string" },
      { name: "nullable", label: "nullable", type: "boolean" },
      { name: "default", label: "default expression (empty drops)", type: "string" },
    ],
    run: async (c, a) => {
      const sch = effSchema(String(a.schema || "public"), opDb(c));
      const table = String(a.table ?? "");
      const column = String(a.column ?? "");
      if (!IDENT_RE.test(sch) || !IDENT_RE.test(table) || !IDENT_RE.test(column))
        throw new ApiError(422, "VALIDATION_ERROR", "invalid identifier");
      const cur = await orows(
        c,
        `SELECT COLUMN_TYPE type, IS_NULLABLE = 'YES' nullable, COLUMN_DEFAULT \`default\`
         FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
        [sch, table, column],
      );
      if (!cur.length) throw new ApiError(404, "VALIDATION_ERROR", "column not found");
      let type = cur[0].type;
      if (a.type !== undefined && a.type !== null && String(a.type).trim()) {
        type = String(a.type).trim().toLowerCase();
        if (!COL_TYPE_RE.test(type)) throw new ApiError(422, "VALIDATION_ERROR", `invalid type "${a.type}"`);
      }
      const nullable =
        a.nullable === undefined || a.nullable === null
          ? !!Number(cur[0].nullable)
          : a.nullable === true || a.nullable === "true";
      let def = cur[0].default === null ? null : String(cur[0].default);
      if (a.default !== undefined && a.default !== null) {
        const d = String(a.default).trim();
        if (d.length > 200 || d.includes(";"))
          throw new ApiError(422, "VALIDATION_ERROR", "invalid default expression");
        def = d || null;
      }
      await (c as unknown as mysql.Connection).query(
        `ALTER TABLE ${qi(sch)}.${qi(table)} MODIFY COLUMN ${qi(column)} ${type}${nullable ? " NULL" : " NOT NULL"}${def !== null ? ` DEFAULT '${String(def).replaceAll("'", "''")}'` : ""}`,
      );
      return { altered: column };
    },
  },
  {
    id: "table_ddl",
    label: "Show CREATE TABLE",
    category: "schema",
    desc: "Reconstruct the CREATE TABLE statement for a table",
    perDatabase: true,
    danger: "safe",
    args: [
      { name: "schema", label: "schema", type: "string", default: "public" },
      { name: "table", label: "table", type: "string", required: true },
    ],
    run: async (c, a) => {
      const sch = effSchema(String(a.schema || "public"), opDb(c));
      const table = String(a.table ?? "");
      if (!IDENT_RE.test(sch) || !IDENT_RE.test(table))
        throw new ApiError(422, "VALIDATION_ERROR", "invalid identifier");
      const r = await orows(c, `SHOW CREATE TABLE ${qi(sch)}.${qi(table)}`);
      const ddl = r[0]?.["Create Table"] ?? r[0]?.["Create View"];
      if (!ddl) throw new ApiError(404, "VALIDATION_ERROR", "table not found");
      return ddl;
    },
  },
];

export async function runOp(conn: ServerConn, database: string | undefined, opId: string, args: Record<string, unknown>) {
  const op = OPS.find((o) => o.id === opId);
  if (!op) throw new ApiError(422, "VALIDATION_ERROR", `unknown op "${opId}"`);
  if (op.perDatabase && !database) throw new ApiError(422, "VALIDATION_ERROR", "op requires a database");
  for (const arg of op.args) if (arg.required && args[arg.name] === undefined) throw new ApiError(422, "VALIDATION_ERROR", `missing arg "${arg.name}"`);
  return withAdmin(conn, (c) => op.run(c as unknown as OpClient, args), database);
}

export const opCatalog = () =>
  OPS.map(({ run: _run, ...meta }) => meta);

export async function serverStats(conn: ServerConn) {
  return withAdmin(conn, async (c) => {
    const dbs = await q(
      c,
      `SELECT count(DISTINCT SCHEMA_NAME) n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME NOT IN (${SYSTEM_SCHEMAS.map(() => "?").join(",")})`,
      SYSTEM_SCHEMAS,
    );
    const size = await q(
      c,
      `SELECT coalesce(sum(DATA_LENGTH + INDEX_LENGTH), 0) size FROM information_schema.TABLES WHERE TABLE_SCHEMA NOT IN (${SYSTEM_SCHEMAS.map(() => "?").join(",")})`,
      SYSTEM_SCHEMAS,
    );
    const conns = await q(c, `SHOW STATUS LIKE 'Threads_connected'`);
    return {
      databaseCount: Number(dbs[0].n),
      totalSizeBytes: Number(size[0].size),
      activeConnections: Number(conns[0]?.Value ?? 0),
    };
  });
}
