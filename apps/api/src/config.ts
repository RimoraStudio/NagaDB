import "dotenv/config";

const env = (name: string) => process.env[name] || undefined;

export const config = {
  port: Number(process.env.PORT ?? 4100),
  adminKey: env("NAGADB_ADMIN_KEY"),
  adminEmail: env("NAGADB_ADMIN_EMAIL"),
  adminPassword: env("NAGADB_ADMIN_PASSWORD"),
  secretKey: env("NAGADB_SECRET_KEY"), // 64 hex chars or any string (sha256'd)
  sqlitePath: process.env.SQLITE_PATH || "./data/nagadb.db",
  databaseUrl: env("DATABASE_URL"),
  auditRetentionDays: Number(process.env.AUDIT_RETENTION_DAYS ?? 90),
  importConcurrency: Number(process.env.IMPORT_CONCURRENCY ?? 2),
  backupOffloadCmd: env("BACKUP_OFFLOAD_CMD"), // shell template with {file}, e.g. "rclone copy {file} r2:nagadb"
  logLevel: process.env.LOG_LEVEL ?? "info",
  /** Set NAGADB_BACKGROUND_WORKERS=off on a replica that should only serve HTTP. */
  backgroundWorkers: (process.env.NAGADB_BACKGROUND_WORKERS ?? "on").toLowerCase() !== "off",
  sessionSecret: env("SESSION_SECRET") ?? env("NAGADB_SECRET_KEY"),
  bakongAccountId: env("BAKONG_ACCOUNT_ID"),
  bakongMerchantName: env("BAKONG_MERCHANT_NAME") ?? "NAGADB",
  bakongToken: env("BAKONG_TOKEN"),
  bakongAccountType: env("BAKONG_ACCOUNT_TYPE") ?? "individual",
};
