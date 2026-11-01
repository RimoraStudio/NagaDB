import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { config } from "../config.js";
import * as schema from "./schema.js";

mkdirSync(dirname(config.sqlitePath), { recursive: true });

const client = createClient({ url: `file:${config.sqlitePath}` });

export const db = drizzle(client, { schema });
export { schema };

/** dev/test bootstrap — drizzle-kit handles real migrations */
export async function migrate() {
  // legacy: tenants table was renamed to databases
  const tables = await client.execute(
    `SELECT name FROM sqlite_master WHERE type='table' AND name IN ('tenants','databases')`,
  );
  const names = new Set(tables.rows.map((r) => r.name as string));
  if (names.has("tenants") && !names.has("databases"))
    await client.execute(`ALTER TABLE tenants RENAME TO databases`);

  await client.executeMultiple(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS orgs (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE,
      plan TEXT NOT NULL DEFAULT 'free',
      stripe_customer_id TEXT, stripe_subscription_id TEXT,
      trial_ends_at INTEGER, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id),
      email TEXT NOT NULL, password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member', extra_scopes TEXT,
      created_at INTEGER NOT NULL, disabled_at INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS users_org_email ON users(org_id, email);
    CREATE TABLE IF NOT EXISTS teams (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id),
      name TEXT NOT NULL, description TEXT, created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS teams_org_name ON teams(org_id, name);
    CREATE TABLE IF NOT EXISTS team_members (
      id TEXT PRIMARY KEY, team_id TEXT NOT NULL REFERENCES teams(id),
      user_id TEXT NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS team_members_team_user ON team_members(team_id, user_id);
    CREATE TABLE IF NOT EXISTS team_scopes (
      id TEXT PRIMARY KEY, team_id TEXT NOT NULL REFERENCES teams(id),
      scope TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS team_scopes_team_scope ON team_scopes(team_id, scope);
    CREATE TABLE IF NOT EXISTS api_clients (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id),
      name TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, key_prefix TEXT NOT NULL,
      scopes TEXT NOT NULL,
      created_at INTEGER NOT NULL, revoked_at INTEGER, last_used_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS servers (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id),
      name TEXT NOT NULL, engine TEXT NOT NULL DEFAULT 'postgres',
      host TEXT NOT NULL, port INTEGER NOT NULL DEFAULT 5432,
      admin_user TEXT NOT NULL, admin_password_enc TEXT NOT NULL,
      ssl TEXT NOT NULL DEFAULT 'require',
      engine_options TEXT,
      is_default INTEGER NOT NULL DEFAULT 0,
      provider TEXT, region TEXT, size TEXT,
      status TEXT NOT NULL DEFAULT 'unknown', last_seen_at INTEGER,
      read_only INTEGER NOT NULL DEFAULT 0, env TEXT, capabilities TEXT,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS hosts (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id),
      name TEXT NOT NULL, host TEXT NOT NULL,
      port INTEGER NOT NULL DEFAULT 22, ssh_user TEXT NOT NULL,
      auth_type TEXT NOT NULL, secret_enc TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS databases (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id),
      key TEXT NOT NULL, name_key TEXT NOT NULL,
      server_id TEXT NOT NULL REFERENCES servers(id),
      database TEXT NOT NULL, db_user TEXT NOT NULL, db_password_enc TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'provisioning', created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS databases_org_key ON databases(org_id, key);
    CREATE UNIQUE INDEX IF NOT EXISTS databases_org_namekey ON databases(org_id, name_key);
    CREATE TABLE IF NOT EXISTS import_jobs (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id),
      server_id TEXT NOT NULL REFERENCES servers(id),
      database TEXT NOT NULL, source_host TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'running',
      bytes INTEGER NOT NULL DEFAULT 0, tables INTEGER NOT NULL DEFAULT 0,
      error TEXT, created_at INTEGER NOT NULL, finished_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sql_history (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id),
      server_id TEXT NOT NULL REFERENCES servers(id),
      database TEXT NOT NULL, sql TEXT NOT NULL,
      status TEXT NOT NULL, error TEXT, ms INTEGER, row_count INTEGER,
      actor TEXT, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS saved_queries (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
      server_id TEXT, database TEXT,
      name TEXT NOT NULL, sql TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id),
      user_id TEXT, kind TEXT NOT NULL, title TEXT NOT NULL,
      body TEXT, link TEXT, read_at INTEGER, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS webhooks (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id),
      url TEXT NOT NULL, secret TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS server_metrics (
      id TEXT PRIMARY KEY, server_id TEXT NOT NULL,
      connections INTEGER, commits INTEGER,
      cpu_total INTEGER, cpu_idle INTEGER,
      mem_total_kb INTEGER, mem_avail_kb INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS server_metrics_server_ts ON server_metrics(server_id, created_at);
    CREATE TABLE IF NOT EXISTS db_metrics (
      id TEXT PRIMARY KEY, server_id TEXT NOT NULL, datname TEXT NOT NULL,
      connections INTEGER, commits INTEGER, size_bytes INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS db_metrics_srv_db_ts ON db_metrics(server_id, datname, created_at);
    CREATE TABLE IF NOT EXISTS database_users (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL, database_id TEXT NOT NULL,
      name TEXT NOT NULL, level TEXT NOT NULL DEFAULT 'readwrite',
      password_enc TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
      actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL,
      detail_json TEXT, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
      server_id TEXT NOT NULL, database TEXT NOT NULL,
      kind TEXT NOT NULL, interval_min INTEGER NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      keep_last INTEGER NOT NULL DEFAULT 5,
      retention_days INTEGER NOT NULL DEFAULT 30,
      last_run_at INTEGER, last_status TEXT, last_error TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS backups (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
      server_id TEXT NOT NULL, database TEXT NOT NULL,
      file TEXT NOT NULL, size_bytes INTEGER,
      status TEXT NOT NULL DEFAULT 'running', error TEXT,
      job_id TEXT, created_by TEXT, created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS backups_srv_db_ts ON backups(server_id, database, created_at);
    CREATE TABLE IF NOT EXISTS snapshots (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
      server_id TEXT NOT NULL, database_id TEXT NOT NULL,
      label TEXT NOT NULL, physical_name TEXT NOT NULL,
      size_bytes INTEGER, created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS snapshots_db_ts ON snapshots(database_id, created_at);
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY, value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id),
      amount INTEGER NOT NULL, currency TEXT NOT NULL, method TEXT NOT NULL,
      period_ends_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'paid', plan TEXT, qr_md5 TEXT, expires_at INTEGER,
      note TEXT, created_by TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS payments_org_ts ON payments(org_id, created_at);
    CREATE TABLE IF NOT EXISTS plan_limits (
      plan TEXT PRIMARY KEY, limits_json TEXT NOT NULL
    );
  `);
  // additive columns for existing registries
  for (const col of ["provider TEXT", "region TEXT", "size TEXT", "read_only INTEGER NOT NULL DEFAULT 0", "env TEXT", "capabilities TEXT"])
    await client.execute(`ALTER TABLE servers ADD COLUMN ${col}`).catch(() => {});
  await client.execute(`ALTER TABLE users ADD COLUMN extra_scopes TEXT`).catch(() => {});
  await client.execute(`ALTER TABLE databases ADD COLUMN parent_id TEXT`).catch(() => {});
  await client.execute(`ALTER TABLE databases ADD COLUMN branch_mode TEXT`).catch(() => {});
  await client.execute(`ALTER TABLE import_jobs ADD COLUMN created_by TEXT`).catch(() => {});
  await client.execute(`ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0`).catch(() => {});
  await client.execute(`ALTER TABLE users ADD COLUMN disabled_at INTEGER`).catch(() => {});
  await client.execute(`ALTER TABLE servers ADD COLUMN engine_options TEXT`).catch(() => {});
  for (const col of [
    "keep_last INTEGER NOT NULL DEFAULT 5",
    "retention_days INTEGER NOT NULL DEFAULT 30",
    "last_status TEXT",
    "last_error TEXT",
  ])
    await client.execute(`ALTER TABLE jobs ADD COLUMN ${col}`).catch(() => {});
  for (const col of [
    "status TEXT NOT NULL DEFAULT 'paid'",
    "plan TEXT",
    "qr_md5 TEXT",
    "expires_at INTEGER",
  ])
    await client.execute(`ALTER TABLE payments ADD COLUMN ${col}`).catch(() => {});
  await client.execute(`CREATE TABLE IF NOT EXISTS invites (
    id TEXT PRIMARY KEY,
    token TEXT NOT NULL UNIQUE,
    created_by TEXT NOT NULL,
    expires_at INTEGER,
    used_at INTEGER,
    created_at INTEGER NOT NULL
  )`);
  await client.execute(`CREATE TABLE IF NOT EXISTS org_member_invites (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id),
    email TEXT NOT NULL,
    role TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_by TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    accepted_at INTEGER,
    revoked_at INTEGER,
    created_at INTEGER NOT NULL
  )`);
  await client.execute(`CREATE INDEX IF NOT EXISTS org_member_invites_org_created ON org_member_invites(org_id, created_at)`);
  await client.execute(`INSERT OR IGNORE INTO settings (key, value) VALUES ('registration_open', '1')`);
  await client.execute(`INSERT OR IGNORE INTO settings (key, value) VALUES ('default_plan', 'free')`);
}
