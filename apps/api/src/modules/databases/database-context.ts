import { and, eq } from "drizzle-orm";
import { ApiError } from "@nagadb/shared";
import { db, schema } from "../../registry/db.js";
import { decrypt } from "../../common/crypto.js";
import { mongoOptionsFrom } from "../../engine/connection-options.js";

/** Shared lookup used by the SQL, document and key-value database services. */
export function connOf(s: typeof schema.servers.$inferSelect) {
  return {
    host: s.host,
    port: s.port,
    adminUser: s.adminUser,
    adminPassword: decrypt(s.adminPasswordEnc),
    ssl: s.ssl,
    mongoOptions: mongoOptionsFrom(s.engineOptions),
  };
}

export async function getActiveDatabase(orgId: string, key: string) {
  const [t] = await db
    .select()
    .from(schema.databases)
    .where(and(eq(schema.databases.orgId, orgId), eq(schema.databases.key, key)));
  if (!t || t.status !== "active") throw new ApiError(404, "DATABASE_NOT_FOUND", "database not found");
  const [s] = await db.select().from(schema.servers).where(eq(schema.servers.id, t.serverId));
  if (!s) throw new ApiError(500, "INTERNAL", "database server missing");
  return { t, s };
}

export async function getEngineDatabase(orgId: string, key: string, engine: "mongodb" | "redis") {
  const target = await getActiveDatabase(orgId, key);
  if (target.s.engine !== engine)
    throw new ApiError(
      422,
      "FEATURE_GATED",
      engine === "mongodb"
        ? "document browsing is available only for MongoDB databases"
        : "key browsing is available only for Redis databases",
    );
  return target;
}
