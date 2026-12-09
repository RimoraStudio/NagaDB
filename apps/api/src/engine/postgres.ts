import { Client } from "pg";
import { quoteIdent, quoteDbIdent, OBJ_NAME_RE } from "@nagadb/shared";
import { ApiError } from "@nagadb/shared";
import { postgresUserDatabasePredicate } from "./database-visibility.js";
import type { ServerCapabilities } from "@nagadb/shared";

export interface ServerConn {
  host: string;
  port: number;
  adminUser: string;
  adminPassword: string;
  ssl: string;
  mongoOptions?: {
    hosts?: string[];
    authSource?: string;
    replicaSet?: string;
    srv?: boolean;
  };
}

function pgConfig(c: ServerConn, database = "postgres") {
  return {
    host: c.host,
    port: c.port,
    user: c.adminUser,
    password: c.adminPassword,
    database,
    ssl:
      c.ssl === "disable"
        ? false
        : c.ssl === "verify-full"
          ? { rejectUnauthorized: true }
          : { rejectUnauthorized: false },
    connectionTimeoutMillis: 5000,
  };
}

export async function withAdmin<T>(conn: ServerConn, fn: (c: Client) => Promise<T>, database?: string): Promise<T> {
  const client = new Client(pgConfig(conn, database));
  try {
    await client.connect();
    return await fn(client);
  } catch (e: any) {
    throw mapPgError(e);
  } finally {
    await client.end().catch(() => {});
  }
}

function mapPgError(e: any): ApiError {
  if (e instanceof ApiError) return e;
  const code = e?.code;
  if (code === "28P01" || code === "28000") return new ApiError(422, "AUTH_FAILED", "server admin credentials rejected");
  if (code === "42501") return new ApiError(422, "INSUFFICIENT_PRIVILEGE", "admin credentials lack required privileges");
  if (code === "42P04") return new ApiError(409, "DB_EXISTS", "database already exists");
  if (code === "42710") return new ApiError(409, "ROLE_EXISTS", "role already exists");
  if (e?.message?.includes("does not support SSL"))
    return new ApiError(422, "SSL_UNSUPPORTED", "server does not support SSL — set sslmode=disable");
  if (e?.message?.includes("certificate") || code === "SELF_SIGNED_CERT_IN_CHAIN" || code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE")
    return new ApiError(422, "SSL_ERROR", "SSL certificate verification failed");
  if (["EAI_AGAIN", "ENOTFOUND"].includes(code))
    return new ApiError(422, "SERVER_UNREACHABLE", "server hostname could not be resolved from the API runtime");
  if (["ECONNREFUSED", "ETIMEDOUT", "ECONNRESET"].includes(code) || e?.message?.includes("timeout"))
    return new ApiError(422, "SERVER_UNREACHABLE", "cannot connect to server");
  return new ApiError(500, "INTERNAL", e?.message ?? "postgres error");
}

export async function testConnection(conn: ServerConn) {
  const start = Date.now();
  return withAdmin(conn, async (c) => {
    const v = await c.query<{ v: string }>("SHOW server_version");
    const dbs = await c.query<{ n: string }>(`SELECT count(*)::text n FROM pg_database WHERE ${postgresUserDatabasePredicate()}`);
    const users = await c.query<{ n: string }>("SELECT count(*)::text n FROM pg_roles");
    const capabilities = await probeCapabilities(c).catch(() => null);
    return {
      ok: true as const,
      version: v.rows[0].v,
      latencyMs: Date.now() - start,
      databaseCount: Number(dbs.rows[0].n),
      userCount: Number(users.rows[0].n),
      capabilities,
    };
  });
}

/**
 * Role flags say what the role may do in principle; the scratch-database cycle
 * proves it in practice, because managed providers can block operations the
 * catalog claims are allowed (e.g. template clones, or CREATE DATABASE itself).
 * Scratch names use the ndb_snap_ prefix so orphan detection ignores leftovers.
 */
async function probeCapabilities(c: Client): Promise<ServerCapabilities> {
  const r = await c.query<{
    rolsuper: boolean;
    rolcreatedb: boolean;
    rolcreaterole: boolean;
    can_signal: boolean;
  }>(
    `SELECT rolsuper, rolcreatedb, rolcreaterole,
            pg_has_role('pg_signal_backend','member') AS can_signal
       FROM pg_roles WHERE rolname = current_user`,
  );
  const f = r.rows[0] ?? { rolsuper: false, rolcreatedb: false, rolcreaterole: false, can_signal: false };
  const canCreate = f.rolsuper || f.rolcreatedb;
  const caps: ServerCapabilities = {
    superuser: f.rolsuper,
    createDatabase: canCreate,
    dropDatabase: canCreate,
    renameDatabase: canCreate,
    manageRoles: f.rolsuper || f.rolcreaterole,
    cloneDatabase: canCreate,
    terminateBackends: f.rolsuper || f.can_signal,
  };
  if (!canCreate) {
    caps.cloneDatabase = false;
    caps.dropDatabase = false;
    caps.renameDatabase = false;
    return caps;
  }

  const base = `ndb_snap_cap_${Date.now().toString(36)}`;
  let scratch = base;
  try {
    await c.query(`CREATE DATABASE ${quoteDbIdent(base)}`);
  } catch {
    caps.createDatabase = caps.dropDatabase = caps.renameDatabase = caps.cloneDatabase = false;
    return caps;
  }
  try {
    await c.query(`ALTER DATABASE ${quoteDbIdent(base)} RENAME TO ${quoteDbIdent(base + "_r")}`);
    scratch = base + "_r";
  } catch {
    caps.renameDatabase = false;
  }
  try {
    await c.query(`CREATE DATABASE ${quoteDbIdent(scratch + "_c")} TEMPLATE ${quoteDbIdent(scratch)}`);
    await c.query(`DROP DATABASE ${quoteDbIdent(scratch + "_c")}`).catch(() => {});
  } catch {
    caps.cloneDatabase = false;
  }
  try {
    await c.query(`DROP DATABASE ${quoteDbIdent(scratch)}`);
  } catch {
    caps.dropDatabase = false;
  }
  return caps;
}

export async function cloneDatabase(conn: ServerConn, template: string, name: string) {
  return withAdmin(conn, async (c) => {
    try {
      await c.query(`CREATE DATABASE ${quoteDbIdent(name)} TEMPLATE ${quoteDbIdent(template)}`);
    } catch (e: any) {
      if (e.code === "55006") {
        await c.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [template],
        );
        await c.query(`CREATE DATABASE ${quoteDbIdent(name)} TEMPLATE ${quoteDbIdent(template)}`);
        return;
      }
      throw e;
    }
  });
}

export async function cloneSchema(conn: ServerConn, template: string, name: string) {
  await withAdmin(conn, async (c) => {
    try {
      await c.query(`CREATE DATABASE ${quoteDbIdent(name)} TEMPLATE ${quoteDbIdent(template)}`);
    } catch (e: any) {
      if (e.code === "55006") {
        await c.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [template],
        );
        await c.query(`CREATE DATABASE ${quoteDbIdent(name)} TEMPLATE ${quoteDbIdent(template)}`);
      } else throw e;
    }
  });
  // strip data: truncate every user table in the clone
  await withAdmin(conn, async (c) => {
    const { rows } = await c.query(
      `SELECT schemaname, tablename FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema')`,
    );
    for (const r of rows)
      await c.query(`TRUNCATE ${quoteIdent(r.schemaname)}.${quoteIdent(r.tablename)} CASCADE`);
  }, name);
}

export async function createDatabase(conn: ServerConn, name: string, owner?: string) {
  await withAdmin(conn, async (c) => {
    await c.query(`CREATE DATABASE ${quoteDbIdent(name)}`);
    if (owner) await c.query(`ALTER DATABASE ${quoteDbIdent(name)} OWNER TO ${quoteIdent(owner)}`);
  });
}

export async function dropDatabase(conn: ServerConn, name: string) {
  await withAdmin(conn, async (c) => {
    await c.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [name],
    );
    await c.query(`DROP DATABASE IF EXISTS ${quoteDbIdent(name)}`);
  });
}

export async function createRole(conn: ServerConn, name: string, password: string) {
  const pw = password.replaceAll("'", "''");
  await withAdmin(conn, async (c) => {
    await c.query(`CREATE ROLE ${quoteIdent(name)} LOGIN PASSWORD '${pw}'`);
  });
}

export async function setRolePassword(conn: ServerConn, name: string, password: string) {
  const pw = password.replaceAll("'", "''");
  await withAdmin(conn, async (c) => {
    await c.query(`ALTER ROLE ${quoteIdent(name)} PASSWORD '${pw}'`);
  });
}

export async function dropRole(conn: ServerConn, name: string) {
  await withAdmin(conn, async (c) => {
    try {
      await c.query(`DROP ROLE IF EXISTS ${quoteIdent(name)}`);
    } catch (e: any) {
      if (e?.code === "2BP01") {
        await c.query(`REASSIGN OWNED BY ${quoteIdent(name)} TO CURRENT_USER`);
        await c.query(`DROP OWNED BY ${quoteIdent(name)}`);
        await c.query(`DROP ROLE IF EXISTS ${quoteIdent(name)}`);
      } else throw e;
    }
  });
}

export async function grantConnect(conn: ServerConn, database: string, role: string) {
  await withAdmin(conn, async (c) => {
    await c.query(`GRANT CONNECT ON DATABASE ${quoteDbIdent(database)} TO ${quoteIdent(role)}`);
  });
}

export async function grantDb(conn: ServerConn, database: string, role: string) {
  await withAdmin(conn, async (c) => {
    await c.query(`GRANT ALL PRIVILEGES ON DATABASE ${quoteDbIdent(database)} TO ${quoteIdent(role)}`);
    await c.query(`ALTER DATABASE ${quoteDbIdent(database)} OWNER TO ${quoteIdent(role)}`);
  });
}

/** Grant full database privileges without changing the database owner. */
export async function grantDbPrivileges(conn: ServerConn, database: string, role: string) {
  await withAdmin(conn, async (c) => {
    await c.query(`GRANT ALL PRIVILEGES ON DATABASE ${quoteDbIdent(database)} TO ${quoteIdent(role)}`);
  });
}

export async function grantTablePrivileges(conn: ServerConn, database: string, role: string, level: "read" | "readwrite" | "all") {
  const grants =
    level === "read"
      ? "SELECT"
      : level === "readwrite"
        ? "SELECT, INSERT, UPDATE, DELETE, TRUNCATE"
        : "ALL PRIVILEGES";
  const seqGrants = level === "read" ? "SELECT" : "USAGE, SELECT, UPDATE";
  await withAdmin(
    conn,
    async (c) => {
      const { rows: [privilege] } = await c.query<{ current_role: string; can_manage_postgres: boolean }>(
        `SELECT current_user AS current_role,
                EXISTS (
                  SELECT 1
                  FROM pg_roles AS migration_role
                  WHERE migration_role.rolname = 'postgres'
                    AND pg_has_role(current_user, migration_role.oid, 'MEMBER')
                ) AS can_manage_postgres`,
      );
      if (!privilege.can_manage_postgres) {
        throw new ApiError(
          422,
          "INSUFFICIENT_PRIVILEGE",
          `cannot configure future object grants for postgres: server admin "${privilege.current_role}" must be a member of role postgres`,
        );
      }

      const { rows: schemas } = await c.query<{ nspname: string }>(
        `SELECT nspname FROM pg_namespace
         WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema'`,
      );
      for (const { nspname } of schemas) {
        const sch = quoteIdent(nspname);
        await c.query(`GRANT USAGE ON SCHEMA ${sch} TO ${quoteIdent(role)}`);
        await c.query(`GRANT ${grants} ON ALL TABLES IN SCHEMA ${sch} TO ${quoteIdent(role)}`);
        await c.query(`GRANT ${seqGrants} ON ALL SEQUENCES IN SCHEMA ${sch} TO ${quoteIdent(role)}`);
        await c.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA ${sch} GRANT ${grants} ON TABLES TO ${quoteIdent(role)}`);
        await c.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA ${sch} GRANT ${seqGrants} ON SEQUENCES TO ${quoteIdent(role)}`);
        await c.query(`ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA ${sch} GRANT ${grants} ON TABLES TO ${quoteIdent(role)}`);
        await c.query(`ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA ${sch} GRANT ${seqGrants} ON SEQUENCES TO ${quoteIdent(role)}`);
      }
    },
    database,
  );
}

const OWNER_RELATION_KEYWORDS: Record<string, string> = {
  r: "TABLE",
  p: "TABLE",
  v: "VIEW",
  m: "MATERIALIZED VIEW",
  S: "SEQUENCE",
  f: "FOREIGN TABLE",
};

/** SQL that hands one existing relation to another role. Exported for tests. */
export function alterOwnerSql(relkind: string, schema: string, name: string, role: string) {
  if (!OBJ_NAME_RE.test(schema) || !OBJ_NAME_RE.test(name) || !OBJ_NAME_RE.test(role))
    throw new ApiError(422, "VALIDATION_ERROR", "invalid identifier");
  const keyword = OWNER_RELATION_KEYWORDS[relkind];
  if (!keyword) throw new ApiError(422, "VALIDATION_ERROR", `unsupported relation kind "${relkind}"`);
  return `ALTER ${keyword} ${quoteIdent(schema)}.${quoteIdent(name)} OWNER TO ${quoteIdent(role)}`;
}

/**
 * Transfer ownership of every existing user relation in the database to `role`.
 *
 * Adoption grants privileges but leaves the original owner in place, so the
 * managed user could not ALTER/DROP objects it should own. This walks tables,
 * partitioned tables, views, materialized views, sequences and foreign tables
 * and reassigns them. Objects the admin cannot reassign are reported instead of
 * aborting the whole adoption, because grants have already been applied.
 */
export async function transferObjectOwnership(conn: ServerConn, database: string, role: string) {
  return withAdmin(
    conn,
    async (c) => {
      const { rows } = await c.query<{ schema: string; name: string; relkind: string }>(
        `SELECT n.nspname AS schema, c.relname AS name, c.relkind AS relkind
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE c.relkind IN ('r','p','v','m','S','f')
           AND n.nspname !~ '^pg_'
           AND n.nspname <> 'information_schema'
           AND pg_get_userbyid(c.relowner) <> $1
         ORDER BY 1, 2`,
        [role],
      );
      let transferred = 0;
      const failed: string[] = [];
      for (const row of rows) {
        try {
          await c.query(alterOwnerSql(row.relkind, row.schema, row.name, role));
          transferred++;
        } catch {
          failed.push(`${row.schema}.${row.name}`);
        }
      }
      return { transferred, failed };
    },
    database,
  );
}

export async function revokeDbPrivileges(conn: ServerConn, database: string, role: string) {
  await withAdmin(conn, async (c) => {
    await c.query(`REVOKE ALL PRIVILEGES ON DATABASE ${quoteDbIdent(database)} FROM ${quoteIdent(role)}`);
  });
  await withAdmin(
    conn,
    async (c) => {
      await c.query(`REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM ${quoteIdent(role)}`);
      await c.query(`REVOKE ALL PRIVILEGES ON SCHEMA public FROM ${quoteIdent(role)}`);
      await c.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM ${quoteIdent(role)}`);
    },
    database,
  );
}

export async function clearDatabase(conn: ServerConn, database: string, ownerRole: string, mode: "all" | "data") {
  return withAdmin(
    conn,
    async (c) => {
      const { rows: schemas } = await c.query<{ nspname: string }>(
        `SELECT nspname FROM pg_namespace
         WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema'`,
      );
      const { rows: [before] } = await c.query<{ s: string }>(
        `SELECT pg_database_size(current_database())::text AS s`,
      );
      let rowsCleared: number | undefined;
      if (mode === "all") {
        for (const { nspname } of schemas)
          if (nspname !== "public") await c.query(`DROP SCHEMA ${quoteIdent(nspname)} CASCADE`);
        await c.query(`DROP SCHEMA public CASCADE`);
        await c.query(`CREATE SCHEMA public AUTHORIZATION ${quoteIdent(ownerRole)}`);
        await c.query(`GRANT USAGE ON SCHEMA public TO PUBLIC`);
      } else {
        const { rows: [r] } = await c.query<{ n: string }>(
          `SELECT coalesce(sum(c.reltuples), 0)::text AS n FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema' AND c.relkind IN ('r','p')`,
        );
        rowsCleared = Number(r.n);
        for (const { nspname } of schemas) {
          const { rows: tables } = await c.query<{ relname: string }>(
            `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = $1 AND c.relkind IN ('r', 'p')`,
            [nspname],
          );
          if (tables.length)
            await c.query(
              `TRUNCATE ${tables.map((t) => `${quoteIdent(nspname)}.${quoteIdent(t.relname)}`).join(", ")} RESTART IDENTITY CASCADE`,
            );
        }
      }
      const { rows: [after] } = await c.query<{ s: string }>(
        `SELECT pg_database_size(current_database())::text AS s`,
      );
      return { freedBytes: Math.max(0, Number(before.s) - Number(after.s)), rowsCleared };
    },
    database,
  );
}

export async function listDatabases(conn: ServerConn) {
  return withAdmin(conn, async (c) => {
    const r = await c.query<{
      name: string;
      owner: string;
      size: string;
      conns: string;
      commit: string;
      rollback: string;
      allowConn: boolean;
      connLimit: number;
      tablespace: string;
      encoding: string;
      collate: string;
      deadlocks: string;
      tempBytes: string;
      blksRead: string;
      blksHit: string;
      tupReturned: string;
      tupInserted: string;
      tupUpdated: string;
      tupDeleted: string;
      statsReset: string | null;
      xidAge: number;
    }>(
      `SELECT d.datname name, pg_get_userbyid(d.datdba) owner, pg_database_size(d.datname)::text size,
              coalesce(s.numbackends, 0)::text conns,
              coalesce(s.xact_commit, 0)::text commit, coalesce(s.xact_rollback, 0)::text rollback,
              d.datallowconn "allowConn", d.datconnlimit "connLimit",
              pg_encoding_to_char(d.encoding) encoding, d.datcollate collate,
              (SELECT spcname FROM pg_tablespace t WHERE t.oid = d.dattablespace) tablespace,
              coalesce(s.deadlocks, 0)::text deadlocks, coalesce(s.temp_bytes, 0)::text "tempBytes",
              coalesce(s.blks_read, 0)::text "blksRead", coalesce(s.blks_hit, 0)::text "blksHit",
              coalesce(s.tup_returned, 0)::text "tupReturned", coalesce(s.tup_inserted, 0)::text "tupInserted",
              coalesce(s.tup_updated, 0)::text "tupUpdated", coalesce(s.tup_deleted, 0)::text "tupDeleted",
              s.stats_reset::text "statsReset", age(d.datfrozenxid) "xidAge"
       FROM pg_database d
       LEFT JOIN pg_stat_database s ON s.datname = d.datname
       WHERE ${postgresUserDatabasePredicate("d")} ORDER BY pg_database_size(d.datname) DESC`,
    );
    return r.rows.map((r) => ({
      name: r.name,
      owner: r.owner,
      sizeBytes: Number(r.size),
      connections: Number(r.conns),
      xactCommit: Number(r.commit),
      xactRollback: Number(r.rollback),
      allowConnections: r.allowConn,
      connectionLimit: r.connLimit,
      tablespace: r.tablespace,
      encoding: r.encoding,
      collate: r.collate,
      deadlocks: Number(r.deadlocks),
      tempBytes: Number(r.tempBytes),
      cacheHitPct:
        Number(r.blksHit) + Number(r.blksRead) > 0
          ? Math.round((Number(r.blksHit) / (Number(r.blksHit) + Number(r.blksRead))) * 1000) / 10
          : null,
      tuples: {
        returned: Number(r.tupReturned),
        inserted: Number(r.tupInserted),
        updated: Number(r.tupUpdated),
        deleted: Number(r.tupDeleted),
      },
      statsResetAt: r.statsReset,
      xidAge: r.xidAge,
    }));
  });
}

export async function databaseSize(conn: ServerConn, name: string) {
  const { rows } = await withAdmin(conn, (c) =>
    c.query<{ size: string }>(`SELECT pg_database_size($1)::text AS size`, [name]),
  );
  return Number(rows[0]?.size ?? 0);
}

export async function queryInsights(conn: ServerConn, database: string, limit = 25) {
  return withAdmin(
    conn,
    async (c) => {
      const ext = await c.query(`SELECT 1 FROM pg_extension WHERE extname = 'pg_stat_statements'`);
      const statsRes = await c.query<{
        commits: string;
        rollbacks: string;
        blksHit: string;
        blksRead: string;
        deadlocks: string;
        tupReturned: string;
        tupInserted: string;
        tupUpdated: string;
        tupDeleted: string;
      }>(
        `SELECT xact_commit::text commits, xact_rollback::text rollbacks,
                blks_hit::text "blksHit", blks_read::text "blksRead", deadlocks::text deadlocks,
                tup_returned::text "tupReturned", tup_inserted::text "tupInserted",
                tup_updated::text "tupUpdated", tup_deleted::text "tupDeleted"
         FROM pg_stat_database WHERE datname = current_database()`,
      );
      const s = statsRes.rows[0];
      const stats = s
        ? {
            commits: Number(s.commits),
            rollbacks: Number(s.rollbacks),
            deadlocks: Number(s.deadlocks),
            cacheHitPct:
              Number(s.blksHit) + Number(s.blksRead) > 0
                ? Math.round((Number(s.blksHit) / (Number(s.blksHit) + Number(s.blksRead))) * 1000) / 10
                : null,
            tuples: {
              returned: Number(s.tupReturned),
              inserted: Number(s.tupInserted),
              updated: Number(s.tupUpdated),
              deleted: Number(s.tupDeleted),
            },
          }
        : null;
      if (!ext.rows.length) return { installed: false as const, stats, queries: [] };
      let top;
      try {
        top = await c.query(
          `SELECT queryid::text, calls::text, rows::text,
                  round(total_exec_time::numeric, 2) total_ms,
                  round(mean_exec_time::numeric, 2) mean_ms,
                  round(max_exec_time::numeric, 2) max_ms,
                  left(query, 500) query
           FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT $1`,
          [Math.min(Math.max(Math.floor(limit) || 25, 1), 100)],
        );
      } catch (e: any) {
        if (e?.code === "55000") return { installed: true as const, loaded: false as const, stats, queries: [] };
        throw e;
      }
      return {
        installed: true as const,
        loaded: true as const,
        stats,
        queries: top.rows.map((r: any) => ({
          queryId: r.queryid,
          calls: Number(r.calls),
          rows: Number(r.rows),
          totalMs: Number(r.total_ms),
          meanMs: Number(r.mean_ms),
          maxMs: Number(r.max_ms),
          query: r.query,
        })),
      };
    },
    database,
  );
}

export async function listRoles(conn: ServerConn) {
  return withAdmin(conn, async (c) => {
    const r = await c.query<{ name: string; super: boolean; login: boolean }>(
      `SELECT rolname name, rolsuper super, rolcanlogin login FROM pg_roles ORDER BY 1`,
    );
    return r.rows.map((r) => ({ name: r.name, isSuperuser: r.super, canLogin: r.login }));
  });
}

export async function databaseIsEmpty(conn: ServerConn, database: string) {
  return withAdmin(
    conn,
    async (c) => {
      const r = await c.query<{ n: string }>(
        `SELECT count(*)::text n FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema')`,
      );
      return Number(r.rows[0].n) === 0;
    },
    database,
  );
}

export async function serverInfo(conn: ServerConn) {
  return withAdmin(conn, async (c) => {
    const settings = await c.query<{ name: string; setting: string; unit: string | null }>(
      `SELECT name, setting, unit FROM pg_settings
       WHERE name IN ('server_version','TimeZone','max_connections','shared_buffers','work_mem','ssl','data_directory_mode','server_encoding','lc_collate',
                      'effective_cache_size','maintenance_work_mem','max_wal_size','checkpoint_timeout','wal_level','hot_standby',
                      'autovacuum','log_min_duration_statement','max_worker_processes','max_parallel_workers','random_page_cost')`,
    );
    const s = Object.fromEntries(settings.rows.map((r) => [r.name, r.setting + (r.unit ?? "")]));
    const uptime = await c.query<{ s: string }>(
      `SELECT extract(epoch from (now() - pg_postmaster_start_time()))::text s`,
    );
    const ext = await c.query<{ name: string; version: string }>(
      `SELECT extname name, extversion version FROM pg_extension ORDER BY 1`,
    );
    const stats = await c.query<{ n: string; size: string; conns: string }>(
      `SELECT count(*)::text n, coalesce(sum(pg_database_size(datname)),0)::text size,
              (SELECT count(*)::text FROM pg_stat_activity) conns
        FROM pg_database WHERE ${postgresUserDatabasePredicate()}`,
    );
    const connStates = await c.query<{ state: string; n: string }>(
      `SELECT coalesce(state,'other') state, count(*)::text n FROM pg_stat_activity GROUP BY 1`,
    );
    const topDbs = await c.query<{ name: string; size: string; conns: string }>(
      `SELECT d.datname name, pg_database_size(d.datname)::text size,
              (SELECT count(*)::text FROM pg_stat_activity a WHERE a.datname = d.datname) conns
        FROM pg_database d WHERE ${postgresUserDatabasePredicate("d")}
       ORDER BY pg_database_size(d.datname) DESC LIMIT 8`,
    );
    const xact = await c.query<{ commit: string; rollback: string; deadlocks: string; age: string }>(
      `SELECT sum(xact_commit)::text commit, sum(xact_rollback)::text rollback, sum(deadlocks)::text deadlocks,
              extract(epoch from (now() - min(stats_reset)))::text age
       FROM pg_stat_database WHERE NOT datname IS NULL`,
    );
    const r = stats.rows[0];
    let host: {
      cpuTotal: number;
      cpuIdle: number;
      memTotalKb: number;
      memAvailKb: number;
      load1?: number;
    } | null = null;
    try {
      const [stat, mem, load] = await Promise.all([
        c.query<{ s: string }>(`SELECT pg_read_file('/proc/stat') s`),
        c.query<{ s: string }>(`SELECT pg_read_file('/proc/meminfo') s`),
        c.query<{ s: string }>(`SELECT pg_read_file('/proc/loadavg') s`).catch(() => ({ rows: [] as { s: string }[] })),
      ]);
      const nums = stat.rows[0].s.split("\n")[0].trim().split(/\s+/).slice(1).map(Number);
      const cpuTotal = nums.reduce((a, b) => a + b, 0);
      const cpuIdle = nums[3] + (nums[4] ?? 0);
      const m: Record<string, number> = {};
      for (const l of mem.rows[0].s.split("\n")) {
        const [k, v] = l.split(":");
        if (k && v) m[k.trim()] = Number(v.trim().split(/\s+/)[0]);
      }
      host = {
        cpuTotal,
        cpuIdle,
        memTotalKb: m.MemTotal ?? 0,
        memAvailKb: m.MemAvailable ?? 0,
        load1: load.rows[0]?.s ? Number(load.rows[0].s.trim().split(/\s+/)[0]) : undefined,
      };
    } catch {
      host = null;
    }
    return {
      version: s.server_version,
      timezone: s.TimeZone,
      encoding: s.server_encoding,
      locale: s.lc_collate,
      maxConnections: Number(s.max_connections),
      sharedBuffers: s.shared_buffers,
      workMem: s.work_mem,
      effectiveCacheSize: s.effective_cache_size,
      maintenanceWorkMem: s.maintenance_work_mem,
      maxWalSize: s.max_wal_size,
      checkpointTimeout: s.checkpoint_timeout,
      walLevel: s.wal_level,
      hotStandby: s.hot_standby === "on",
      autovacuum: s.autovacuum === "on",
      maxWorkers: s.max_worker_processes,
      maxParallelWorkers: s.max_parallel_workers,
      sslEnabled: s.ssl === "on",
      uptimeSeconds: Number(uptime.rows[0].s),
      databaseCount: Number(r.n),
      totalSizeBytes: Number(r.size),
      activeConnections: Number(r.conns),
      connectionsByState: connStates.rows.map((x) => ({ state: x.state, count: Number(x.n) })),
      topDatabases: topDbs.rows.map((d) => ({ name: d.name, sizeBytes: Number(d.size), connections: Number(d.conns) })),
      xacts: {
        committed: Number(xact.rows[0].commit ?? 0),
        rolledBack: Number(xact.rows[0].rollback ?? 0),
        deadlocks: Number(xact.rows[0].deadlocks ?? 0),
        avgCommitsPerSec: Math.max(0, Number(xact.rows[0].commit ?? 0) / Math.max(1, Number(xact.rows[0].age ?? 1))),
      },
      host,
      extensions: ext.rows,
    };
  });
}

export async function listTables(conn: ServerConn, database: string) {
  return withAdmin(
    conn,
    async (c) => {
      const r = await c.query<{
        schema: string;
        name: string;
        kind: string;
        rows: string | null;
        size: string;
        idx: string;
        seq: string | null;
        idxscan: string | null;
        lastVac: string | null;
        lastAna: string | null;
      }>(
        `SELECT n.nspname schema, c.relname name, c.relkind kind,
                s.n_live_tup::text rows, pg_total_relation_size(c.oid)::text size,
                (SELECT count(*)::text FROM pg_index i WHERE i.indrelid = c.oid) idx,
                s.seq_scan::text seq, coalesce(s.idx_scan,0)::text idxscan,
                coalesce(s.last_vacuum, s.last_autovacuum)::text "lastVac",
                coalesce(s.last_analyze, s.last_autoanalyze)::text "lastAna"
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
         WHERE c.relkind IN ('r', 'v', 'm')
           AND n.nspname NOT LIKE 'pg\_%' AND n.nspname <> 'information_schema'
         ORDER BY pg_total_relation_size(c.oid) DESC`,
      );
      return r.rows.map((t) => ({
        schema: t.schema,
        name: t.name,
        kind: t.kind === "v" ? "view" : t.kind === "m" ? "matview" : "table",
        rows: t.rows === null ? null : Number(t.rows),
        sizeBytes: Number(t.size),
        indexes: Number(t.idx),
        seqScans: Number(t.seq),
        idxScans: Number(t.idxscan),
        lastVacuumAt: t.lastVac,
        lastAnalyzeAt: t.lastAna,
      }));
    },
    database,
  );
}

const COL_TYPE_RE = /^[a-zA-Z0-9_]+(\s*\(\s*[0-9,\s]+\))?(\[\])?(\s+(with|without)\s+time\s+zone)?$/;

export async function createTable(
  conn: ServerConn,
  database: string,
  schema: string,
  table: string,
  columns: { name: string; type: string; notNull?: boolean; pk?: boolean }[],
  owner?: string,
) {
  if (!OBJ_NAME_RE.test(table) || !OBJ_NAME_RE.test(schema)) throw new ApiError(422, "VALIDATION_ERROR", "invalid table/schema name");
  if (!columns.length) throw new ApiError(422, "VALIDATION_ERROR", "at least one column required");
  const seen = new Set<string>();
  const defs = columns.map((col) => {
    if (!OBJ_NAME_RE.test(col.name)) throw new ApiError(422, "VALIDATION_ERROR", `invalid column name "${col.name}"`);
    if (seen.has(col.name)) throw new ApiError(422, "VALIDATION_ERROR", `duplicate column "${col.name}"`);
    seen.add(col.name);
    const type = col.type.trim().toLowerCase();
    if (!COL_TYPE_RE.test(type)) throw new ApiError(422, "VALIDATION_ERROR", `invalid type "${col.type}"`);
    return `${quoteIdent(col.name)} ${type}${col.pk ? " PRIMARY KEY" : ""}${col.notNull && !col.pk ? " NOT NULL" : ""}`;
  });
  await withAdmin(
    conn,
    async (c) => {
      const exists = await c.query(
        `SELECT 1 FROM information_schema.tables WHERE table_schema = $1 AND table_name = $2`,
        [schema, table],
      );
      if (exists.rows.length) throw new ApiError(409, "DB_EXISTS", "table already exists");
      await c.query(`CREATE TABLE ${quoteIdent(schema)}.${quoteIdent(table)} (${defs.join(", ")})`);
      // Tables created through NagaDB must belong to the managed role, not to
      // the admin account used to run the DDL.
      if (owner) {
        if (!OBJ_NAME_RE.test(owner)) throw new ApiError(422, "VALIDATION_ERROR", "invalid owner role");
        await c.query(`ALTER TABLE ${quoteIdent(schema)}.${quoteIdent(table)} OWNER TO ${quoteIdent(owner)}`);
      }
    },
    database,
  );
}

export async function describeTable(conn: ServerConn, database: string, schema: string, table: string) {
  return withAdmin(
    conn,
    async (c) => {
      const cols = await c.query<{
        name: string;
        type: string;
        nullable: boolean;
        default: string | null;
        pk: boolean;
      }>(
        `SELECT c.column_name name, c.data_type type, c.is_nullable = 'YES' nullable,
                c.column_default "default",
                EXISTS (
                  SELECT 1 FROM information_schema.table_constraints tc
                  JOIN information_schema.key_column_usage kcu
                    ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
                       AND kcu.table_name = tc.table_name AND kcu.column_name = c.column_name
                  WHERE tc.constraint_type = 'PRIMARY KEY'
                    AND tc.table_schema = c.table_schema AND tc.table_name = c.table_name
                ) pk
         FROM information_schema.columns c
         WHERE c.table_schema = $1 AND c.table_name = $2 ORDER BY c.ordinal_position`,
        [schema, table],
      );
      const idx = await c.query<{ name: string; def: string; size: string }>(
        `SELECT indexname name, indexdef def, pg_relation_size(indexrelid)::text size
         FROM pg_indexes i JOIN pg_stat_user_indexes s
           ON s.indexrelname = i.indexname AND s.schemaname = i.schemaname
         WHERE i.schemaname = $1 AND i.tablename = $2 ORDER BY pg_relation_size(indexrelid) DESC`,
        [schema, table],
      );
      const stat = await c.query<{
        rows: string; size: string; seq: string; idxscan: string; dead: string;
        lastVac: string | null; lastAna: string | null;
      }>(
        `SELECT n_live_tup::text rows, pg_total_relation_size(relid)::text size,
                seq_scan::text seq, coalesce(idx_scan,0)::text idxscan, n_dead_tup::text dead,
                coalesce(last_vacuum, last_autovacuum)::text "lastVac",
                coalesce(last_analyze, last_autoanalyze)::text "lastAna"
         FROM pg_stat_user_tables WHERE schemaname = $1 AND relname = $2`,
        [schema, table],
      );
      const kindQ = await c.query<{ kind: string }>(
        `SELECT c.relkind kind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = $1 AND c.relname = $2`,
        [schema, table],
      );
      const kind = kindQ.rows[0]?.kind;
      const fks = await c.query<{
        col: string; refSchema: string; refTable: string; refCol: string;
      }>(
        `SELECT kcu.column_name col, ccu.table_schema "refSchema", ccu.table_name "refTable", ccu.column_name "refCol"
         FROM information_schema.table_constraints tc
         JOIN information_schema.key_column_usage kcu
           ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema AND kcu.table_name = tc.table_name
         JOIN information_schema.constraint_column_usage ccu
           ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
         WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = $1 AND tc.table_name = $2`,
        [schema, table],
      );
      const s = stat.rows[0];
      return {
        schema,
        name: table,
        kind: kind === "v" ? "view" : kind === "m" ? "matview" : "table",
        columns: cols.rows,
        fks: fks.rows,
        indexes: idx.rows.map((i) => ({ name: i.name, def: i.def, sizeBytes: Number(i.size) })),
        stats: s
          ? {
              rows: Number(s.rows),
              sizeBytes: Number(s.size),
              seqScans: Number(s.seq),
              idxScans: Number(s.idxscan),
              deadTuples: Number(s.dead),
              lastVacuumAt: s.lastVac,
              lastAnalyzeAt: s.lastAna,
            }
          : null,
      };
    },
    database,
  );
}

export async function listColumns(conn: ServerConn, database: string) {
  return withAdmin(
    conn,
    async (c) => {
      const r = await c.query<{
        schema: string;
        table: string;
        name: string;
        type: string;
        nullable: boolean;
        default: string | null;
      }>(
        `SELECT table_schema schema, table_name "table", column_name name,
                data_type type, is_nullable = 'YES' nullable, column_default "default"
         FROM information_schema.columns
         WHERE table_schema NOT IN ('pg_catalog','information_schema')
         ORDER BY 1, 2, 3`,
      );
      return r.rows;
    },
    database,
  );
}

export async function listSchemas(conn: ServerConn, database: string) {
  return withAdmin(
    conn,
    async (c) => {
      const { rows } = await c.query<{
        name: string; owner: string; tables: string; size: string;
      }>(
        `SELECT n.nspname name, pg_get_userbyid(n.nspowner) owner,
                (SELECT count(*) FROM pg_class c
                  WHERE c.relnamespace = n.oid AND c.relkind IN ('r','p','v','m'))::text tables,
                (SELECT coalesce(sum(pg_total_relation_size(c.oid)), 0) FROM pg_class c
                  WHERE c.relnamespace = n.oid AND c.relkind IN ('r','p'))::text size
         FROM pg_namespace n
         WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
         ORDER BY n.nspname`,
      );
      return rows.map((r) => ({ name: r.name, owner: r.owner, tables: Number(r.tables), sizeBytes: Number(r.size) }));
    },
    database,
  );
}

export async function createSchema(conn: ServerConn, database: string, name: string) {
  if (!OBJ_NAME_RE.test(name)) throw new ApiError(422, "VALIDATION_ERROR", "invalid schema name");
  return withAdmin(conn, (c) => c.query(`CREATE SCHEMA ${quoteIdent(name)}`), database);
}

export async function renameDatabase(conn: ServerConn, oldName: string, newName: string) {
  if (!OBJ_NAME_RE.test(oldName) || !OBJ_NAME_RE.test(newName)) throw new ApiError(422, "VALIDATION_ERROR", "bad identifier");
  return withAdmin(conn, async (c) => {
    await c.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [oldName],
    );
    await c.query(`ALTER DATABASE ${quoteDbIdent(oldName)} RENAME TO ${quoteDbIdent(newName)}`);
  });
}

export async function alterSchemaOwner(conn: ServerConn, database: string, schema: string, owner: string) {
  if (!OBJ_NAME_RE.test(schema) || !OBJ_NAME_RE.test(owner)) throw new ApiError(422, "VALIDATION_ERROR", "bad identifier");
  return withAdmin(
    conn,
    (c) => c.query(`ALTER SCHEMA ${quoteIdent(schema)} OWNER TO ${quoteIdent(owner)}`),
    database,
  );
}

export async function dropSchema(conn: ServerConn, database: string, name: string) {
  if (["public", "pg_catalog", "information_schema"].includes(name) || !OBJ_NAME_RE.test(name))
    throw new ApiError(422, "VALIDATION_ERROR", "cannot drop this schema");
  return withAdmin(conn, (c) => c.query(`DROP SCHEMA ${quoteIdent(name)} CASCADE`), database);
}

const FILTER_OPS: Record<string, string> = {
  eq: "=",
  neq: "<>",
  gt: ">",
  gte: ">=",
  lt: "<",
  lte: "<=",
  like: "LIKE",
  ilike: "ILIKE",
};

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
  if (!OBJ_NAME_RE.test(schema) || !OBJ_NAME_RE.test(table)) throw new ApiError(422, "VALIDATION_ERROR", "bad identifier");
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 500);
  const offset = Math.max(opts.offset ?? 0, 0);

  return withAdmin(
    conn,
    async (c) => {
      const { rows: cols } = await c.query(
        `SELECT column_name AS name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2`,
        [schema, table],
      );
      const valid = new Set(cols.map((r) => r.name));
      if (!valid.size) throw new ApiError(404, "VALIDATION_ERROR", "table not found");

      const where: string[] = [];
      const params: unknown[] = [];
      for (const f of opts.filters ?? []) {
        if (!valid.has(f.col)) continue;
        if (f.op === "isnull") {
          where.push(`${quoteIdent(f.col)} IS NULL`);
        } else if (f.op === "notnull") {
          where.push(`${quoteIdent(f.col)} IS NOT NULL`);
        } else if (FILTER_OPS[f.op] && f.value !== undefined) {
          params.push(f.value);
          where.push(`${quoteIdent(f.col)}::text ${FILTER_OPS[f.op]} $${params.length}`);
        }
      }
      const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
      const orderSql =
        opts.sort && valid.has(opts.sort)
          ? `ORDER BY ${quoteIdent(opts.sort)} ${opts.dir === "desc" ? "DESC" : "ASC"} NULLS LAST`
          : "";

      const countRows = opts.includeTotal
        ? await c.query(
            `SELECT count(*)::int AS total FROM ${quoteIdent(schema)}.${quoteIdent(table)} ${whereSql}`,
            params,
          )
        : undefined;
      const { rows: pageRows, fields } = await c.query(
        `SELECT * FROM ${quoteIdent(schema)}.${quoteIdent(table)} ${whereSql} ${orderSql} LIMIT ${limit + 1} OFFSET ${offset}`,
        params,
      );
      const hasMore = pageRows.length > limit;
      return {
        columns: fields.map((f) => f.name),
        rows: pageRows.slice(0, limit),
        total: countRows?.rows[0]?.total,
        hasMore,
        limit,
        offset,
      };
    },
    database,
  );
}

export async function updateRows(
  conn: ServerConn,
  database: string,
  schema: string,
  table: string,
  edits: { where: Record<string, unknown>; set: Record<string, unknown> }[],
) {
  if (!OBJ_NAME_RE.test(schema) || !OBJ_NAME_RE.test(table)) throw new ApiError(422, "VALIDATION_ERROR", "bad identifier");
  if (!edits.length) return { updated: 0 };
  if (edits.length > 500) throw new ApiError(422, "VALIDATION_ERROR", "too many edits");

  return withAdmin(
    conn,
    async (c) => {
      const { rows: cols } = await c.query(
        `SELECT column_name AS name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2`,
        [schema, table],
      );
      const valid = new Set(cols.map((r) => r.name));
      if (!valid.size) throw new ApiError(404, "VALIDATION_ERROR", "table not found");

      await c.query("BEGIN");
      try {
        let updated = 0;
        for (const e of edits) {
          const params: unknown[] = [];
          const sets = Object.entries(e.set ?? {})
            .filter(([k]) => valid.has(k))
            .map(([k, v]) => `${quoteIdent(k)} = $${params.push(v)}`);
          const conds = Object.entries(e.where ?? {})
            .filter(([k]) => valid.has(k))
            .map(([k, v]) => `${quoteIdent(k)} IS NOT DISTINCT FROM $${params.push(v)}`);
          if (!sets.length || !conds.length) continue;
          const r = await c.query(
            `UPDATE ${quoteIdent(schema)}.${quoteIdent(table)} SET ${sets.join(", ")} WHERE ${conds.join(" AND ")}`,
            params,
          );
          updated += r.rowCount ?? 0;
        }
        await c.query("COMMIT");
        return { updated };
      } catch (e) {
        await c.query("ROLLBACK").catch(() => {});
        throw e;
      }
    },
    database,
  );
}

export async function deleteRows(
  conn: ServerConn,
  database: string,
  schema: string,
  table: string,
  wheres: Record<string, unknown>[],
) {
  if (!OBJ_NAME_RE.test(schema) || !OBJ_NAME_RE.test(table)) throw new ApiError(422, "VALIDATION_ERROR", "bad identifier");
  if (!wheres.length) return { deleted: 0 };
  if (wheres.length > 500) throw new ApiError(422, "VALIDATION_ERROR", "too many rows");

  return withAdmin(
    conn,
    async (c) => {
      const { rows: cols } = await c.query(
        `SELECT column_name AS name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2`,
        [schema, table],
      );
      const valid = new Set(cols.map((r) => r.name));
      if (!valid.size) throw new ApiError(404, "VALIDATION_ERROR", "table not found");

      await c.query("BEGIN");
      try {
        let deleted = 0;
        for (const w of wheres) {
          const params: unknown[] = [];
          const conds = Object.entries(w)
            .filter(([k]) => valid.has(k))
            .map(([k, v]) => `${quoteIdent(k)} IS NOT DISTINCT FROM $${params.push(v)}`);
          if (!conds.length) continue;
          const r = await c.query(
            `DELETE FROM ${quoteIdent(schema)}.${quoteIdent(table)} WHERE ${conds.join(" AND ")}`,
            params,
          );
          deleted += r.rowCount ?? 0;
        }
        await c.query("COMMIT");
        return { deleted };
      } catch (e) {
        await c.query("ROLLBACK").catch(() => {});
        throw e;
      }
    },
    database,
  );
}

export async function insertRows(
  conn: ServerConn,
  database: string,
  schema: string,
  table: string,
  rows: Record<string, unknown>[],
) {
  if (!OBJ_NAME_RE.test(schema) || !OBJ_NAME_RE.test(table)) throw new ApiError(422, "VALIDATION_ERROR", "bad identifier");
  if (!rows.length) return { inserted: 0 };
  if (rows.length > 500) throw new ApiError(422, "VALIDATION_ERROR", "too many rows");

  return withAdmin(
    conn,
    async (c) => {
      const { rows: cols } = await c.query(
        `SELECT column_name AS name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2`,
        [schema, table],
      );
      const valid = new Set(cols.map((r) => r.name));
      if (!valid.size) throw new ApiError(404, "VALIDATION_ERROR", "table not found");

      await c.query("BEGIN");
      try {
        let inserted = 0;
        for (const row of rows) {
          const entries = Object.entries(row ?? {}).filter(([k]) => valid.has(k));
          const r = entries.length
            ? await c.query(
                `INSERT INTO ${quoteIdent(schema)}.${quoteIdent(table)} (${entries.map(([k]) => quoteIdent(k)).join(", ")}) VALUES (${entries.map((_, i) => `$${i + 1}`).join(", ")})`,
                entries.map(([, v]) => v),
              )
            : await c.query(`INSERT INTO ${quoteIdent(schema)}.${quoteIdent(table)} DEFAULT VALUES`);
          inserted += r.rowCount ?? 0;
        }
        await c.query("COMMIT");
        return { inserted };
      } catch (e) {
        await c.query("ROLLBACK").catch(() => {});
        throw e;
      }
    },
    database,
  );
}

export async function runSql(conn: ServerConn, database: string, sql: string) {
  return withAdmin(
    conn,
    async (c) => {
      const t0 = performance.now();
      const r: any = await c.query(sql);
      const ms = Math.round(performance.now() - t0);
      const res = Array.isArray(r) ? r[r.length - 1] : r;
      const rows = res.rows ?? [];
      return {
        fields: (res.fields ?? []).map((f: any) => f.name),
        rows: rows.slice(0, 500),
        rowCount: res.rowCount ?? rows.length,
        truncated: rows.length > 500,
        ms,
      };
    },
    database,
  );
}

export async function listActivity(conn: ServerConn) {
  return withAdmin(conn, async (c) => {
    const r = await c.query<{
      pid: number;
      user: string;
      db: string;
      state: string;
      wait: string | null;
      app: string;
      dur: string | null;
      q: string;
    }>(
      `SELECT pid, usename "user", datname db, state, wait_event_type wait, application_name app,
              (now() - query_start)::text dur, left(query, 300) q
       FROM pg_stat_activity
       WHERE pid <> pg_backend_pid()
       ORDER BY query_start NULLS LAST`,
    );
    return r.rows.map((a) => ({
      pid: a.pid,
      user: a.user,
      database: a.db,
      state: a.state,
      waitEvent: a.wait,
      app: a.app,
      duration: a.dur,
      query: a.q,
    }));
  });
}

export async function terminateBackend(conn: ServerConn, pid: number) {
  return withAdmin(conn, async (c) => {
    const r = await c.query<{ ok: boolean }>(`SELECT pg_terminate_backend($1) ok`, [pid]);
    return { terminated: r.rows[0].ok };
  });
}

export async function vacuumAnalyze(conn: ServerConn, database: string, table?: string) {
  await withAdmin(
    conn,
    async (c) => {
      await c.query(`VACUUM ANALYZE${table ? ` ${quoteIdent(table)}` : ""}`);
    },
    database,
  );
}

export async function listExtensions(conn: ServerConn, database: string) {
  return withAdmin(
    conn,
    async (c) => {
      const r = await c.query<{ name: string; version: string | null; installed: boolean; desc: string | null }>(
        `SELECT name, (SELECT extversion FROM pg_extension e WHERE e.extname = a.name) version,
                EXISTS(SELECT 1 FROM pg_extension e WHERE e.extname = a.name) installed,
                a.comment "desc"
         FROM pg_available_extensions a ORDER BY installed DESC, name`,
      );
      return r.rows;
    },
    database,
  );
}

export async function createExtension(conn: ServerConn, database: string, ext: string) {
  await withAdmin(
    conn,
    async (c) => {
      const chk = await c.query(`SELECT 1 FROM pg_available_extensions WHERE name = $1`, [ext]);
      if (!chk.rows.length) throw new ApiError(422, "VALIDATION_ERROR", "extension not available on this server");
      await c.query(`CREATE EXTENSION IF NOT EXISTS ${quoteIdent(ext)}`);
    },
    database,
  );
}

export async function dropExtension(conn: ServerConn, database: string, ext: string) {
  if (ext === "plpgsql") throw new ApiError(422, "VALIDATION_ERROR", "plpgsql cannot be dropped");
  await withAdmin(
    conn,
    async (c) => {
      await c.query(`DROP EXTENSION IF EXISTS ${quoteIdent(ext)}`);
    },
    database,
  );
}

export async function availableExtensions(conn: ServerConn) {
  return withAdmin(conn, async (c) => {
    const r = await c.query<{
      name: string;
      installed: boolean;
      version: string | null;
      defaultVersion: string | null;
      comment: string | null;
    }>(
      `SELECT a.name, e.extname IS NOT NULL installed, e.extversion version,
              a.default_version "defaultVersion", a.comment
       FROM pg_available_extensions a
       LEFT JOIN pg_extension e ON e.extname = a.name
       ORDER BY installed DESC, a.name`,
    );
    return r.rows.map((x) => ({
      name: x.name,
      installed: x.installed,
      version: x.version ?? null,
      defaultVersion: x.defaultVersion,
      comment: x.comment,
    }));
  });
}

export async function tableColumns(conn: ServerConn, database: string, schema: string, table: string) {
  if (!OBJ_NAME_RE.test(schema) || !OBJ_NAME_RE.test(table)) throw new ApiError(422, "VALIDATION_ERROR", "bad identifier");
  return withAdmin(
    conn,
    async (c) => {
      const { rows } = await c.query<{ name: string }>(
        `SELECT column_name AS name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2`,
        [schema, table],
      );
      return rows.map((r) => r.name);
    },
    database,
  );
}

export async function listObjects(conn: ServerConn, database: string) {
  return withAdmin(
    conn,
    async (c) => {
      const [views, matviews, fns, triggers, sequences] = await Promise.all([
        c.query<{ schema: string; name: string }>(
          `SELECT table_schema schema, table_name name FROM information_schema.views
           WHERE table_schema NOT IN ('pg_catalog','information_schema') ORDER BY 1, 2`,
        ),
        c.query<{ schema: string; name: string }>(
          `SELECT schemaname schema, matviewname name FROM pg_matviews
           WHERE schemaname NOT LIKE 'pg\_%' AND schemaname <> 'information_schema' ORDER BY 1, 2`,
        ),
        c.query<{ schema: string; name: string; args: string }>(
          `SELECT n.nspname schema, p.proname name, pg_get_function_identity_arguments(p.oid) args
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname NOT LIKE 'pg\_%' AND n.nspname <> 'information_schema' AND p.prokind IN ('f','p')
           ORDER BY 1, 2`,
        ),
        c.query<{ schema: string; table: string; name: string }>(
          `SELECT DISTINCT event_object_schema schema, event_object_table "table", trigger_name name
           FROM information_schema.triggers
           WHERE trigger_schema NOT IN ('pg_catalog','information_schema') ORDER BY 1, 2, 3`,
        ),
        c.query<{ schema: string; name: string }>(
          `SELECT sequence_schema schema, sequence_name name FROM information_schema.sequences
           WHERE sequence_schema NOT IN ('pg_catalog','information_schema') ORDER BY 1, 2`,
        ),
      ]);
      return {
        views: views.rows,
        matviews: matviews.rows,
        functions: fns.rows.map((f) => ({ schema: f.schema, name: f.name, signature: `${f.name}(${f.args})` })),
        triggers: triggers.rows,
        sequences: sequences.rows,
      };
    },
    database,
  );
}

export async function tableGrants(conn: ServerConn, database: string) {
  return withAdmin(
    conn,
    async (c) => {
      const r = await c.query<{ schema: string; table: string; role: string; privilege: string }>(
        `SELECT table_schema schema, table_name "table", grantee role, privilege_type privilege
         FROM information_schema.role_table_grants
         WHERE table_schema NOT IN ('pg_catalog','information_schema')
         ORDER BY 1, 2, 3, 4`,
      );
      const map = new Map<string, { schema: string; table: string; role: string; privileges: string[] }>();
      for (const row of r.rows) {
        const k = `${row.schema}.${row.table}.${row.role}`;
        let e = map.get(k);
        if (!e) map.set(k, (e = { schema: row.schema, table: row.table, role: row.role, privileges: [] }));
        e.privileges.push(row.privilege);
      }
      return [...map.values()];
    },
    database,
  );
}

const TABLE_PRIVS = new Set(["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE"]);

export async function grantTablePrivs(
  conn: ServerConn,
  database: string,
  schema: string,
  table: string,
  role: string,
  privs: string[],
) {
  if (!OBJ_NAME_RE.test(schema) || !OBJ_NAME_RE.test(table) || !OBJ_NAME_RE.test(role))
    throw new ApiError(422, "VALIDATION_ERROR", "invalid identifier");
  const list = [...new Set(privs.map((p) => p.toUpperCase()))];
  for (const p of list) if (!TABLE_PRIVS.has(p)) throw new ApiError(422, "VALIDATION_ERROR", `invalid privilege "${p}"`);
  if (!list.length) return { granted: [] as string[] };
  await withAdmin(
    conn,
    async (c) => {
      await c.query(`GRANT USAGE ON SCHEMA ${quoteIdent(schema)} TO ${quoteIdent(role)}`);
      await c.query(`GRANT ${list.join(", ")} ON TABLE ${quoteIdent(schema)}.${quoteIdent(table)} TO ${quoteIdent(role)}`);
    },
    database,
  );
  return { granted: list };
}

export async function revokeTablePrivs(conn: ServerConn, database: string, schema: string, table: string, role: string) {
  if (!OBJ_NAME_RE.test(schema) || !OBJ_NAME_RE.test(table) || !OBJ_NAME_RE.test(role))
    throw new ApiError(422, "VALIDATION_ERROR", "invalid identifier");
  await withAdmin(
    conn,
    async (c) => {
      await c.query(`REVOKE ALL PRIVILEGES ON TABLE ${quoteIdent(schema)}.${quoteIdent(table)} FROM ${quoteIdent(role)}`);
    },
    database,
  );
}

export interface OpArg {
  name: string;
  label: string;
  type: "string" | "number" | "boolean" | "select";
  required?: boolean;
  default?: unknown;
  options?: string[];
}
export interface OpClient {
  query<R = any>(sql: string, params?: unknown[]): Promise<{ rows: R[] }>;
  database?: string;
}
export interface Op {
  id: string;
  label: string;
  category: "diagnostics" | "maintenance" | "sessions" | "schema";
  desc: string;
  perDatabase: boolean;
  danger: "safe" | "write" | "destructive";
  args: OpArg[];
  run: (c: OpClient, args: Record<string, unknown>) => Promise<unknown>;
}

const rows = async (c: OpClient, sql: string, args: unknown[] = []) => (await c.query(sql, args)).rows;

export const OPS: Op[] = [
  // diagnostics
  {
    id: "locks",
    label: "Blocking locks",
    category: "diagnostics",
    desc: "Sessions waiting on locks and who's blocking them",
    perDatabase: false,
    danger: "safe",
    args: [],
    run: (c) =>
      rows(
        c,
        `SELECT blocked.pid AS blocked_pid, blocked.query AS blocked_query,
                blocker.pid AS blocker_pid, blocker.query AS blocker_query,
                (now() - blocked.query_start)::text AS blocked_for
         FROM pg_stat_activity blocked
         JOIN pg_locks bl ON bl.pid = blocked.pid AND NOT bl.granted
         JOIN pg_locks kl ON kl.locktype = bl.locktype AND kl.relation IS NOT DISTINCT FROM bl.relation
           AND kl.pid <> bl.pid AND kl.granted
         JOIN pg_stat_activity blocker ON blocker.pid = kl.pid`,
      ),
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
      rows(
        c,
        `SELECT pid, usename "user", datname db, (now() - query_start)::text duration, left(query, 300) query
         FROM pg_stat_activity WHERE state = 'active' AND pid <> pg_backend_pid()
           AND now() - query_start > make_interval(secs => $1)
         ORDER BY query_start`,
        [Number(a.seconds) || 30],
      ),
  },
  {
    id: "unused-indexes",
    label: "Unused indexes",
    category: "diagnostics",
    desc: "Indexes never scanned, wasting write throughput and space",
    perDatabase: true,
    danger: "safe",
    args: [],
    run: (c) =>
      rows(
        c,
        `SELECT schemaname schema, relname table, indexrelname index, pg_relation_size(indexrelid) size_bytes
         FROM pg_stat_user_indexes WHERE idx_scan = 0 ORDER BY pg_relation_size(indexrelid) DESC`,
      ),
  },
  {
    id: "dead-tuples",
    label: "Dead tuples",
    category: "diagnostics",
    desc: "Tables ranked by dead-row ratio — vacuum candidates",
    perDatabase: true,
    danger: "safe",
    args: [],
    run: (c) =>
      rows(
        c,
        `SELECT schemaname schema, relname name, n_live_tup live, n_dead_tup dead,
                round(100.0 * n_dead_tup / nullif(n_live_tup + n_dead_tup, 0), 1) pct_dead,
                coalesce(last_autovacuum, last_vacuum)::text last_vacuum
         FROM pg_stat_user_tables ORDER BY n_dead_tup DESC`,
      ),
  },
  {
    id: "slow-stats",
    label: "Slowest statements",
    category: "diagnostics",
    desc: "Top statements by total time (requires pg_stat_statements)",
    perDatabase: true,
    danger: "safe",
    args: [{ name: "limit", label: "top N", type: "number", default: 20 }],
    run: async (c, a) => {
      const has = await c.query(`SELECT 1 FROM pg_extension WHERE extname = 'pg_stat_statements'`);
      if (!has.rows.length) throw new ApiError(422, "VALIDATION_ERROR", "pg_stat_statements not installed on this database");
      try {
        return await rows(
          c,
          `SELECT calls, round(total_exec_time::numeric, 1) total_ms, round(mean_exec_time::numeric, 1) mean_ms,
                  left(query, 300) query
           FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT $1`,
          [Number(a.limit) || 20],
        );
      } catch (e: any) {
        if (e?.code === "55000")
          throw new ApiError(422, "VALIDATION_ERROR", "pg_stat_statements is installed but not loaded (must be in shared_preload_libraries)");
        throw e;
      }
    },
  },
  // sessions
  {
    id: "cancel-query",
    label: "Cancel query",
    category: "sessions",
    desc: "Cancel a running query without dropping the connection",
    perDatabase: false,
    danger: "write",
    args: [{ name: "pid", label: "backend pid", type: "number", required: true }],
    run: async (c, a) => ({ cancelled: (await c.query(`SELECT pg_cancel_backend($1) ok`, [a.pid])).rows[0].ok }),
  },
  {
    id: "kill-idle-tx",
    label: "Kill idle-in-transaction",
    category: "sessions",
    desc: "Terminate sessions idle in transaction longer than N minutes",
    perDatabase: false,
    danger: "destructive",
    args: [{ name: "minutes", label: "idle for (min)", type: "number", default: 10 }],
    run: async (c, a) =>
      rows(
        c,
        `SELECT pid, pg_terminate_backend(pid) terminated, (now() - xact_start)::text idle_for
         FROM pg_stat_activity
         WHERE state = 'idle in transaction' AND pid <> pg_backend_pid()
           AND now() - xact_start > make_interval(mins => $1)`,
        [Number(a.minutes) || 10],
      ),
  },
  // maintenance
  {
    id: "checkpoint",
    label: "Force checkpoint",
    category: "maintenance",
    desc: "Flush WAL to disk now (CHECKPOINT)",
    perDatabase: false,
    danger: "write",
    args: [],
    run: async (c) => (await c.query(`CHECKPOINT`), { done: true }),
  },
  {
    id: "reload-config",
    label: "Reload config",
    category: "maintenance",
    desc: "pg_reload_conf — apply postgresql.conf changes that don't need restart",
    perDatabase: false,
    danger: "write",
    args: [],
    run: async (c) => ({ reloaded: (await c.query(`SELECT pg_reload_conf() ok`)).rows[0].ok }),
  },
  {
    id: "reindex",
    label: "Reindex",
    category: "maintenance",
    desc: "REINDEX a table or whole database",
    perDatabase: true,
    danger: "write",
    args: [
      { name: "scope", label: "scope", type: "select", options: ["database", "table"], default: "database" },
      { name: "table", label: "table (if scope=table)", type: "string" },
    ],
    run: async (c, a) => {
      if (a.scope === "table") {
        if (!a.table) throw new ApiError(422, "VALIDATION_ERROR", "table required");
        await c.query(`REINDEX TABLE ${quoteIdent(String(a.table))}`);
      } else {
        await c.query(`REINDEX DATABASE ${quoteIdent(c.database ?? "postgres")}`);
      }
      return { done: true };
    },
  },
  {
    id: "reset-stats",
    label: "Reset statistics",
    category: "maintenance",
    desc: "pg_stat_reset — clears table/index statistics for this database",
    perDatabase: true,
    danger: "write",
    args: [],
    run: async (c) => (await c.query(`SELECT pg_stat_reset()`), { done: true }),
  },
  // schema
  {
    id: "list-schemas",
    label: "List schemas",
    category: "schema",
    desc: "Schemas in the database with owner and size",
    perDatabase: true,
    danger: "safe",
    args: [],
    run: (c) =>
      rows(
        c,
        `SELECT s.nspname name, pg_get_userbyid(s.nspowner) owner,
                coalesce(sum(pg_total_relation_size(t.oid)), 0) size_bytes
         FROM pg_namespace s
         LEFT JOIN pg_class t ON t.relnamespace = s.oid AND t.relkind IN ('r','m')
         WHERE s.nspname !~ '^pg_' AND s.nspname <> 'information_schema'
         GROUP BY 1, 2 ORDER BY size_bytes DESC`,
      ),
  },
  {
    id: "create-schema",
    label: "Create schema",
    category: "schema",
    desc: "Create a new schema in the database",
    perDatabase: true,
    danger: "write",
    args: [{ name: "name", label: "schema name", type: "string", required: true }],
    run: async (c, a) => {
      const name = String(a.name ?? "");
      if (!OBJ_NAME_RE.test(name)) throw new ApiError(422, "VALIDATION_ERROR", "invalid schema name");
      await c.query(`CREATE SCHEMA ${quoteIdent(name)}`);
      return { created: name };
    },
  },
  {
    id: "drop-schema",
    label: "Drop schema",
    category: "schema",
    desc: "Drop a schema and everything in it",
    perDatabase: true,
    danger: "destructive",
    args: [{ name: "name", label: "schema name", type: "string", required: true }],
    run: async (c, a) => {
      const name = String(a.name ?? "");
      if (["public", "pg_catalog", "information_schema"].includes(name) || !OBJ_NAME_RE.test(name))
        throw new ApiError(422, "VALIDATION_ERROR", "cannot drop this schema");
      await c.query(`DROP SCHEMA ${quoteIdent(name)} CASCADE`);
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
      const schema = String(a.schema || "public");
      const table = String(a.table ?? "");
      const name = String(a.name ?? "");
      const type = String(a.type ?? "").trim().toLowerCase();
      if (!OBJ_NAME_RE.test(schema) || !OBJ_NAME_RE.test(table) || !OBJ_NAME_RE.test(name))
        throw new ApiError(422, "VALIDATION_ERROR", "invalid identifier");
      if (!COL_TYPE_RE.test(type)) throw new ApiError(422, "VALIDATION_ERROR", `invalid type "${a.type}"`);
      const def = String(a.default ?? "").trim();
      if (def && (def.length > 200 || def.includes(";")))
        throw new ApiError(422, "VALIDATION_ERROR", "invalid default expression");
      const nullable = a.nullable !== false && a.nullable !== "false";
      await c.query(
        `ALTER TABLE ${quoteIdent(schema)}.${quoteIdent(table)} ADD COLUMN ${quoteIdent(name)} ${type}${nullable ? "" : " NOT NULL"}${def ? ` DEFAULT ${def}` : ""}`,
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
      const schema = String(a.schema || "public");
      const table = String(a.table ?? "");
      const name = String(a.name ?? "");
      if (!OBJ_NAME_RE.test(schema) || !OBJ_NAME_RE.test(table) || !OBJ_NAME_RE.test(name))
        throw new ApiError(422, "VALIDATION_ERROR", "invalid identifier");
      await c.query(
        `ALTER TABLE ${quoteIdent(schema)}.${quoteIdent(table)} DROP COLUMN ${quoteIdent(name)}`,
      );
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
      { name: "default", label: "default expression (null drops)", type: "string" },
    ],
    run: async (c, a) => {
      const schema = String(a.schema || "public");
      const table = String(a.table ?? "");
      const column = String(a.column ?? "");
      if (!OBJ_NAME_RE.test(schema) || !OBJ_NAME_RE.test(table) || !OBJ_NAME_RE.test(column))
        throw new ApiError(422, "VALIDATION_ERROR", "invalid identifier");
      const col = quoteIdent(column);
      const changes: string[] = [];
      if (a.type !== undefined && a.type !== null && String(a.type).trim()) {
        const type = String(a.type).trim().toLowerCase();
        if (!COL_TYPE_RE.test(type)) throw new ApiError(422, "VALIDATION_ERROR", `invalid type "${a.type}"`);
        changes.push(`ALTER COLUMN ${col} SET DATA TYPE ${type}`);
      }
      if (a.nullable !== undefined && a.nullable !== null) {
        const nullable = a.nullable === true || a.nullable === "true";
        changes.push(`ALTER COLUMN ${col} ${nullable ? "DROP" : "SET"} NOT NULL`);
      }
      if (a.default !== undefined) {
        if (a.default === null) changes.push(`ALTER COLUMN ${col} DROP DEFAULT`);
        else {
          const def = String(a.default).trim();
          if (def.length > 200 || def.includes(";"))
            throw new ApiError(422, "VALIDATION_ERROR", "invalid default expression");
          changes.push(def ? `ALTER COLUMN ${col} SET DEFAULT ${def}` : `ALTER COLUMN ${col} DROP DEFAULT`);
        }
      }
      if (!changes.length) throw new ApiError(422, "VALIDATION_ERROR", "nothing to alter");
      await c.query(`ALTER TABLE ${quoteIdent(schema)}.${quoteIdent(table)} ${changes.join(", ")}`);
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
      const schema = String(a.schema || "public");
      const table = String(a.table ?? "");
      if (!OBJ_NAME_RE.test(schema) || !OBJ_NAME_RE.test(table))
        throw new ApiError(422, "VALIDATION_ERROR", "invalid identifier");
      const { rows: cols } = await c.query<{
        name: string; type: string; notnull: boolean; default: string | null;
      }>(
        `SELECT a.attname name, pg_catalog.format_type(a.atttypid, a.atttypmod) type,
                a.attnotnull notnull, pg_get_expr(d.adbin, d.adrelid) "default"
         FROM pg_attribute a
         JOIN pg_class t ON t.oid = a.attrelid
         JOIN pg_namespace n ON n.oid = t.relnamespace
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
         WHERE n.nspname = $1 AND t.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped
         ORDER BY a.attnum`,
        [schema, table],
      );
      if (!cols.length) throw new ApiError(404, "VALIDATION_ERROR", "table not found");
      const { rows: cons } = await c.query<{ name: string; def: string }>(
        `SELECT con.conname name, pg_get_constraintdef(con.oid) def
         FROM pg_constraint con
         JOIN pg_class t ON t.oid = con.conrelid
         JOIN pg_namespace n ON n.oid = t.relnamespace
         WHERE n.nspname = $1 AND t.relname = $2
         ORDER BY CASE con.contype WHEN 'p' THEN 0 WHEN 'u' THEN 1 WHEN 'f' THEN 2 ELSE 3 END, con.conname`,
        [schema, table],
      );
      const lines = cols.map(
        (col) =>
          `  ${quoteIdent(col.name)} ${col.type}${col.default !== null ? ` DEFAULT ${col.default}` : ""}${col.notnull ? " NOT NULL" : ""}`,
      );
      for (const con of cons) lines.push(`  CONSTRAINT ${quoteIdent(con.name)} ${con.def}`);
      return `CREATE TABLE ${quoteIdent(schema)}.${quoteIdent(table)} (\n${lines.join(",\n")}\n);`;
    },
  },
];

export async function runOp(conn: ServerConn, database: string | undefined, opId: string, args: Record<string, unknown>) {
  const op = OPS.find((o) => o.id === opId);
  if (!op) throw new ApiError(422, "VALIDATION_ERROR", `unknown op "${opId}"`);
  if (op.perDatabase && !database) throw new ApiError(422, "VALIDATION_ERROR", "op requires a database");
  for (const arg of op.args) if (arg.required && args[arg.name] === undefined) throw new ApiError(422, "VALIDATION_ERROR", `missing arg "${arg.name}"`);
  return withAdmin(conn, (c) => op.run(c, args), database);
}

export const opCatalog = () =>
  OPS.map(({ run: _run, ...meta }) => meta);

export async function serverStats(conn: ServerConn) {
  return withAdmin(conn, async (c) => {
    const dbs = await c.query<{ n: string; size: string }>(
      `SELECT count(*)::text n, coalesce(sum(pg_database_size(datname)),0)::text size FROM pg_database WHERE ${postgresUserDatabasePredicate()}`,
    );
    const conns = await c.query<{ n: string; active: string }>(
      `SELECT count(*)::text n, count(*) FILTER (WHERE state = 'active')::text active FROM pg_stat_activity`,
    );
    const meta = await c.query<{ version: string; uptime: string; maxc: string }>(
      `SELECT current_setting('server_version') version,
              extract(epoch from (now() - pg_postmaster_start_time()))::text uptime,
              current_setting('max_connections') maxc`,
    );
    const topDbs = await c.query<{ name: string; size: string }>(
      `SELECT datname name, pg_database_size(datname)::text size FROM pg_database
       WHERE ${postgresUserDatabasePredicate()} ORDER BY pg_database_size(datname) DESC LIMIT 3`,
    );
    return {
      databaseCount: Number(dbs.rows[0].n),
      totalSizeBytes: Number(dbs.rows[0].size),
      activeConnections: Number(conns.rows[0].n),
      busyConnections: Number(conns.rows[0].active),
      maxConnections: Number(meta.rows[0].maxc),
      version: meta.rows[0].version,
      uptimeSeconds: Number(meta.rows[0].uptime),
      topDatabases: topDbs.rows.map((d) => ({ name: d.name, sizeBytes: Number(d.size) })),
    };
  });
}

export async function dbStats(conn: ServerConn) {
  return withAdmin(conn, async (c) => {
    const r = await c.query<{ name: string; conns: string; commits: string; size: string }>(
      `SELECT d.datname name,
              (SELECT count(*)::text FROM pg_stat_activity a WHERE a.datname = d.datname) conns,
              s.xact_commit::text commits,
              pg_database_size(d.datname)::text size
       FROM pg_database d
       LEFT JOIN pg_stat_database s ON s.datname = d.datname
        WHERE ${postgresUserDatabasePredicate("d")} AND d.datallowconn`,
    );
    return r.rows.map((x) => ({
      name: x.name,
      connections: Number(x.conns),
      commits: Number(x.commits ?? 0),
      sizeBytes: Number(x.size),
    }));
  });
}
