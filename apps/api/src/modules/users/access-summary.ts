import { eq } from "drizzle-orm";
import { scopeAllows } from "@nagadb/shared";
import { db, schema } from "../../registry/db.js";

export async function accessSummary(orgId: string, scopes: string[]) {
  const [servers, databases] = await Promise.all([
    db.select().from(schema.servers).where(eq(schema.servers.orgId, orgId)),
    db.select().from(schema.databases).where(eq(schema.databases.orgId, orgId)),
  ]);
  const serverNames = new Map(servers.map((server) => [server.id, server.name]));
  return {
    servers: servers.flatMap((server) => {
      if (!scopeAllows(scopes, "servers:read", { serverId: server.id })) return [];
      return [{
        id: server.id,
        name: server.name,
        host: server.host,
        access: scopeAllows(scopes, "servers:write", { serverId: server.id }) ? "write" : "read",
      }];
    }),
    databases: databases.flatMap((database) => {
      const target = { serverId: database.serverId, dbKey: database.key };
      if (!scopeAllows(scopes, "databases:read", target)) return [];
      return [{
        key: database.key,
        database: database.database,
        serverId: database.serverId,
        serverName: serverNames.get(database.serverId) ?? database.serverId,
        access: scopeAllows(scopes, "databases:write", target) ? "write" : "read",
      }];
    }),
  };
}
