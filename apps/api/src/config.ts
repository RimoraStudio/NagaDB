import "dotenv/config";

export const config = {
  port: Number(process.env.PORT ?? 4100),
  adminKey: process.env.NAGADB_ADMIN_KEY,
  adminEmail: process.env.NAGADB_ADMIN_EMAIL,
  adminPassword: process.env.NAGADB_ADMIN_PASSWORD,
  secretKey: process.env.NAGADB_SECRET_KEY, // 64 hex chars
  sqlitePath: process.env.SQLITE_PATH ?? "./data/nagadb.db",
  databaseUrl: process.env.DATABASE_URL,
  auditRetentionDays: Number(process.env.AUDIT_RETENTION_DAYS ?? 90),
  importConcurrency: Number(process.env.IMPORT_CONCURRENCY ?? 2),
  backupOffloadCmd: process.env.BACKUP_OFFLOAD_CMD, // shell template with {file}, e.g. "rclone copy {file} r2:nagadb"
  logLevel: process.env.LOG_LEVEL ?? "info",
  sessionSecret: process.env.SESSION_SECRET ?? process.env.NAGADB_SECRET_KEY,
  bakongAccountId: process.env.BAKONG_ACCOUNT_ID,
  bakongMerchantName: process.env.BAKONG_MERCHANT_NAME ?? "NAGADB",
  bakongToken: process.env.BAKONG_TOKEN,
  bakongAccountType: process.env.BAKONG_ACCOUNT_TYPE ?? "individual",
};
