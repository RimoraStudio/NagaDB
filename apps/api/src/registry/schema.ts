import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";

export const orgs = sqliteTable("orgs", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  plan: text("plan").notNull().default("free"),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  trialEndsAt: integer("trial_ends_at", { mode: "timestamp" }),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: text("role").notNull().default("member"), // owner|admin|member|viewer|billing
    isAdmin: integer("is_admin", { mode: "boolean" }).notNull().default(false), // instance-level platform admin
    extraScopes: text("extra_scopes"), // JSON array of grants like "databases:write@server:<id>"
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    disabledAt: integer("disabled_at", { mode: "timestamp" }),
  },
  (t) => [uniqueIndex("users_org_email").on(t.orgId, t.email)],
);

export const teams = sqliteTable(
  "teams",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull().references(() => orgs.id),
    name: text("name").notNull(),
    description: text("description"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [uniqueIndex("teams_org_name").on(t.orgId, t.name)],
);

export const teamMembers = sqliteTable(
  "team_members",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id").notNull().references(() => teams.id),
    userId: text("user_id").notNull().references(() => users.id),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [uniqueIndex("team_members_team_user").on(t.teamId, t.userId)],
);

export const teamScopes = sqliteTable(
  "team_scopes",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id").notNull().references(() => teams.id),
    scope: text("scope").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [uniqueIndex("team_scopes_team_scope").on(t.teamId, t.scope)],
);

export const apiClients = sqliteTable("api_clients", {
  id: text("id").primaryKey(),
  orgId: text("org_id")
    .notNull()
    .references(() => orgs.id),
  name: text("name").notNull(),
  keyHash: text("key_hash").notNull().unique(),
  keyPrefix: text("key_prefix").notNull(),
  scopes: text("scopes").notNull(), // JSON array
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  revokedAt: integer("revoked_at", { mode: "timestamp" }),
  lastUsedAt: integer("last_used_at", { mode: "timestamp" }),
});

export const servers = sqliteTable("servers", {
  id: text("id").primaryKey(),
  orgId: text("org_id")
    .notNull()
    .references(() => orgs.id),
  name: text("name").notNull(),
  engine: text("engine").notNull().default("postgres"),
  host: text("host").notNull(),
  port: integer("port").notNull().default(5432),
  adminUser: text("admin_user").notNull(),
  adminPasswordEnc: text("admin_password_enc").notNull(),
  ssl: text("ssl").notNull().default("require"),
  engineOptions: text("engine_options"), // non-secret engine-specific connection options (e.g. MongoDB seed list)
  isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
  provider: text("provider"),
  region: text("region"),
  size: text("size"),
  status: text("status").notNull().default("unknown"),
  readOnly: integer("read_only", { mode: "boolean" }).notNull().default(false),
  env: text("env"), // dev | staging | prod | other
  capabilities: text("capabilities"), // JSON ServerCapabilities, probed on test/create/update
  lastSeenAt: integer("last_seen_at", { mode: "timestamp" }),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export const hosts = sqliteTable("hosts", {
  id: text("id").primaryKey(),
  orgId: text("org_id")
    .notNull()
    .references(() => orgs.id),
  name: text("name").notNull(),
  host: text("host").notNull(),
  port: integer("port").notNull().default(22),
  sshUser: text("ssh_user").notNull(),
  authType: text("auth_type").notNull(), // password | key
  secretEnc: text("secret_enc").notNull(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const databases = sqliteTable(
  "databases",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id),
    key: text("key").notNull(),
    nameKey: text("name_key").notNull(),
    serverId: text("server_id")
      .notNull()
      .references(() => servers.id),
    database: text("database").notNull(),
    dbUser: text("db_user").notNull(),
    dbPasswordEnc: text("db_password_enc").notNull(),
    parentId: text("parent_id"),

    status: text("status").notNull().default("provisioning"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    uniqueIndex("databases_org_key").on(t.orgId, t.key),
    uniqueIndex("databases_org_namekey").on(t.orgId, t.nameKey),
  ],
);

export const databaseUsers = sqliteTable("database_users", {
  id: text("id").primaryKey(),
  orgId: text("org_id")
    .notNull()
    .references(() => orgs.id),
  databaseId: text("database_id")
    .notNull()
    .references(() => databases.id),
  name: text("name").notNull(),
  level: text("level").notNull().default("readwrite"), // read | readwrite | all
  passwordEnc: text("password_enc").notNull(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const importJobs = sqliteTable("import_jobs", {
  id: text("id").primaryKey(),
  orgId: text("org_id")
    .notNull()
    .references(() => orgs.id),
  serverId: text("server_id")
    .notNull()
    .references(() => servers.id),
  database: text("database").notNull(),
  sourceHost: text("source_host").notNull(),
  status: text("status").notNull().default("running"),
  bytes: integer("bytes").notNull().default(0),
  tables: integer("tables").notNull().default(0),
  error: text("error"),
  createdBy: text("created_by"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  finishedAt: integer("finished_at", { mode: "timestamp" }),
});

export const jobs = sqliteTable("jobs", {
  id: text("id").primaryKey(),
  orgId: text("org_id")
    .notNull()
    .references(() => orgs.id),
  serverId: text("server_id")
    .notNull()
    .references(() => servers.id),
  database: text("database").notNull(),
  kind: text("kind").notNull(), // vacuum | analyze | vacuum_analyze | backup
  intervalMin: integer("interval_min").notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  keepLast: integer("keep_last").notNull().default(5), // backup: keep newest N dumps
  retentionDays: integer("retention_days").notNull().default(30), // backup: drop dumps older than N days
  lastRunAt: integer("last_run_at", { mode: "timestamp" }),
  lastStatus: text("last_status"), // ok | failed
  lastError: text("last_error"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const backups = sqliteTable("backups", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
  serverId: text("server_id").notNull(),
  database: text("database").notNull(), // physical name on the server
  file: text("file").notNull(),
  sizeBytes: integer("size_bytes"),
  status: text("status").notNull().default("running"), // running | done | failed
  error: text("error"),
  jobId: text("job_id"), // set for scheduled runs
  createdBy: text("created_by"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const snapshots = sqliteTable(
  "snapshots",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    serverId: text("server_id").notNull(),
    databaseId: text("database_id").notNull(),
    label: text("label").notNull(),
    physicalName: text("physical_name").notNull(), // clone database on the server
    sizeBytes: integer("size_bytes"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [index("snapshots_db_ts").on(t.databaseId, t.createdAt)],
);

export const sessions = sqliteTable("sessions", {
  token: text("token").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const sqlHistory = sqliteTable("sql_history", {
  id: text("id").primaryKey(),
  orgId: text("org_id")
    .notNull()
    .references(() => orgs.id),
  serverId: text("server_id")
    .notNull()
    .references(() => servers.id),
  database: text("database").notNull(),
  sql: text("sql").notNull(),
  status: text("status").notNull(), // "ok" | "error"
  error: text("error"),
  ms: integer("ms"),
  rowCount: integer("row_count"),
  actor: text("actor"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const savedQueries = sqliteTable("saved_queries", {
  id: text("id").primaryKey(),
  orgId: text("org_id")
    .notNull()
    .references(() => orgs.id),
  serverId: text("server_id").references(() => servers.id), // null = shared across servers
  database: text("database"),
  name: text("name").notNull(),
  sql: text("sql").notNull(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const serverMetrics = sqliteTable("server_metrics", {
  id: text("id").primaryKey(),
  serverId: text("server_id")
    .notNull()
    .references(() => servers.id),
  connections: integer("connections"),
  commits: integer("commits"),
  cpuTotal: integer("cpu_total"),
  cpuIdle: integer("cpu_idle"),
  memTotalKb: integer("mem_total_kb"),
  memAvailKb: integer("mem_avail_kb"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const dbMetrics = sqliteTable("db_metrics", {
  id: text("id").primaryKey(),
  serverId: text("server_id")
    .notNull()
    .references(() => servers.id),
  datname: text("datname").notNull(),
  connections: integer("connections"),
  commits: integer("commits"), // cumulative xact_commit
  sizeBytes: integer("size_bytes"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const notifications = sqliteTable("notifications", {
  id: text("id").primaryKey(),
  orgId: text("org_id")
    .notNull()
    .references(() => orgs.id),
  userId: text("user_id"), // null = org-wide
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  body: text("body"),
  link: text("link"),
  readAt: integer("read_at", { mode: "timestamp" }),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const webhooks = sqliteTable("webhooks", {
  id: text("id").primaryKey(),
  orgId: text("org_id")
    .notNull()
    .references(() => orgs.id),
  url: text("url").notNull(),
  secret: text("secret").notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const payments = sqliteTable("payments", {
  id: text("id").primaryKey(),
  orgId: text("org_id")
    .notNull()
    .references(() => orgs.id),
  amount: integer("amount").notNull(), // cents in `currency`
  currency: text("currency").notNull(),
  method: text("method").notNull(),
  periodEndsAt: integer("period_ends_at", { mode: "timestamp" }).notNull(),
  status: text("status").notNull().default("paid"), // pending | paid | expired
  plan: text("plan"),
  qrMd5: text("qr_md5"),
  expiresAt: integer("expires_at", { mode: "timestamp" }),
  note: text("note"),
  createdBy: text("created_by"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const planLimits = sqliteTable("plan_limits", {
  plan: text("plan").primaryKey(),
  limitsJson: text("limits_json").notNull(),
});

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const invites = sqliteTable("invites", {
  id: text("id").primaryKey(),
  token: text("token").notNull().unique(),
  createdBy: text("created_by").notNull(), // user id
  expiresAt: integer("expires_at", { mode: "timestamp" }),
  usedAt: integer("used_at", { mode: "timestamp" }),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export const orgMemberInvites = sqliteTable(
  "org_member_invites",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull().references(() => orgs.id),
    email: text("email").notNull(),
    role: text("role").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    createdBy: text("created_by").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
    acceptedAt: integer("accepted_at", { mode: "timestamp" }),
    revokedAt: integer("revoked_at", { mode: "timestamp" }),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [index("org_member_invites_org_created").on(t.orgId, t.createdAt)],
);

export const auditLogs = sqliteTable("audit_logs", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
  actor: text("actor").notNull(), // "client:<id>" | "user:<id>"
  action: text("action").notNull(),
  target: text("target").notNull(),
  detailJson: text("detail_json"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});
