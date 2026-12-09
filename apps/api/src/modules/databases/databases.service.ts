import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { and, eq, isNull, ne } from "drizzle-orm";
import {
  ApiError,
  assertCapability,
  DATABASE_KEY_RE,
  DB_IDENT_RE,
  IDENT_RE,
  managedDbKey,
  nameKey,
  nextManagedRoleName,
  parseCapabilities,
  redisCommandPolicy,
  type MongoCreateIndexInput,
} from "@nagadb/shared";
import { db, schema } from "../../registry/db.js";
import { decrypt, encrypt, newPassword } from "../../common/crypto.js";
import { engineFor } from "../../engine/index.js";
import { mongoOptionsFrom } from "../../engine/connection-options.js";
import * as mongo from "../../engine/mongodb.js";
import * as redis from "../../engine/redis.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { backupsDir, performBackup, runPgRestore } from "./dump.js";

function connOf(s: typeof schema.servers.$inferSelect) {
  return {
    host: s.host,
    port: s.port,
    adminUser: s.adminUser,
    adminPassword: decrypt(s.adminPasswordEnc),
    ssl: s.ssl,
    mongoOptions: mongoOptionsFrom(s.engineOptions),
  };
}

const pub = (t: typeof schema.databases.$inferSelect, s?: typeof schema.servers.$inferSelect) => ({
  key: t.key,
  serverId: t.serverId,
  engine: s?.engine,
  serverName: s?.name,
  host: s?.host,
  port: s?.port,
  ssl: s?.ssl,
  mongoOptions: s?.engine === "mongodb" ? mongoOptionsFrom(s.engineOptions) : undefined,
  database: t.database,
  user: s?.engine === "redis" ? undefined : (t.dbUser || undefined),
  readOnly: s?.readOnly ?? false,
  status: t.status,
  parentId: t.parentId,
  serverCaps: s ? parseCapabilities(s.capabilities) : undefined,
  createdAt: t.createdAt,
});

@Injectable()
export class DatabasesService {
  constructor(private notifications: NotificationsService) {}

  private async resolveServer(orgId: string, serverId?: string) {
    if (serverId) {
      const [s] = await db
        .select()
        .from(schema.servers)
        .where(and(eq(schema.servers.id, serverId), eq(schema.servers.orgId, orgId)));
      if (!s) throw new ApiError(404, "VALIDATION_ERROR", "server not found");
      return s;
    }
    const [s] = await db
      .select()
      .from(schema.servers)
      .where(and(eq(schema.servers.orgId, orgId), eq(schema.servers.isDefault, true)));
    if (!s) throw new ApiError(409, "NO_SERVER_CONFIGURED", "no default server configured");
    return s;
  }

  async provision(orgId: string, key: string, serverId?: string, actorId?: string, databaseIndex?: number, initialCollection?: string) {
    const nk = nameKey(key);

    const [existing] = await db
      .select()
      .from(schema.databases)
      .where(and(eq(schema.databases.orgId, orgId), eq(schema.databases.nameKey, nk)));
    if (existing && existing.key !== key && existing.status !== "deprovisioned")
      throw new ApiError(409, "DATABASE_EXISTS", "key normalizes to an existing database");

    const reusable = existing && existing.key === key ? existing : undefined;
    if (reusable?.status === "active") {
      const [s] = await db.select().from(schema.servers).where(eq(schema.servers.id, existing.serverId));
      return { statusCode: 200 as const, body: { ...pub(existing, s) } };
    }

    const server = await this.resolveServer(orgId, serverId ?? reusable?.serverId);
    const conn = connOf(server);
    if (server.engine === "redis") {
      let selectedIndex = databaseIndex;
      if (selectedIndex === undefined) {
        const [catalog, registered] = await Promise.all([
          redis.databaseCatalog(conn),
          db.select({ database: schema.databases.database }).from(schema.databases).where(and(
            eq(schema.databases.orgId, orgId),
            eq(schema.databases.serverId, server.id),
            ne(schema.databases.status, "deprovisioned"),
          )),
        ]);
        const used = new Set(registered.map((row) => row.database));
        selectedIndex = catalog.databases.find((space) => space.keys === 0 && !used.has(String(space.index)))?.index;
      }
      if (selectedIndex === undefined)
        throw new ApiError(409, "DATABASE_EXISTS", "no empty unregistered Redis logical database is available; adopt a populated DB or increase the configured DB count");
      const database = String(selectedIndex);
      const space = await redis.inspectDatabase(conn, selectedIndex);
      if (space.keys > 0)
        throw new ApiError(409, "DATABASE_EXISTS", "this Redis logical database already contains keys; adopt it instead");
      const [duplicate] = await db.select().from(schema.databases).where(and(
        eq(schema.databases.orgId, orgId),
        eq(schema.databases.serverId, server.id),
        eq(schema.databases.database, database),
        ne(schema.databases.status, "deprovisioned"),
      ));
      if (duplicate && duplicate.id !== reusable?.id)
        throw new ApiError(409, "DATABASE_EXISTS", "this Redis logical database is already managed");
      const values = {
        key,
        nameKey: nk,
        serverId: server.id,
        database,
        dbUser: "",
        dbPasswordEnc: encrypt(newPassword()),
        status: "active" as const,
        parentId: null,
        createdAt: new Date(),
      };
      if (reusable) await db.update(schema.databases).set(values).where(eq(schema.databases.id, reusable.id));
      else await db.insert(schema.databases).values({ id: randomUUID(), orgId, ...values });
      return {
        statusCode: reusable ? 200 as const : 201 as const,
        body: { key, serverId: server.id, database, engine: "redis" as const, status: "active" as const },
      };
    }
    if (server.engine === "mongodb") {
      if (server.readOnly) throw new ApiError(403, "FORBIDDEN", "MongoDB server is registered as read-only");
      const database = `ndb_${nk}_db`;
      const dbUser = `ndb_${nk}_user`;
      const password = newPassword();
      const collection = initialCollection ?? "documents";
      const [duplicate] = await db.select().from(schema.databases).where(and(
        eq(schema.databases.orgId, orgId),
        eq(schema.databases.serverId, server.id),
        eq(schema.databases.database, database),
        ne(schema.databases.status, "deprovisioned"),
      ));
      if (duplicate && duplicate.id !== reusable?.id)
        throw new ApiError(409, "DATABASE_EXISTS", "this MongoDB database is already managed");

      const id = reusable?.id ?? randomUUID();
      const values = {
        key,
        nameKey: nk,
        serverId: server.id,
        database,
        dbUser,
        dbPasswordEnc: encrypt(password),
        status: "provisioning" as const,
        parentId: null,
        createdAt: new Date(),
      };
      if (reusable) await db.update(schema.databases).set(values).where(eq(schema.databases.id, id));
      else await db.insert(schema.databases).values({ id, orgId, ...values });

      let created = false;
      try {
        await mongo.createDatabase(conn, database, collection);
        created = true;
        await mongo.createUser(conn, database, dbUser, password, "readwrite");
        await db.update(schema.databases).set({ status: "active" }).where(eq(schema.databases.id, id));
        await this.notifications.notify(orgId, {
          userId: actorId,
          kind: "database.provisioned",
          title: `Database ${key} is ready`,
          link: `/dashboard/databases/${key}`,
        });
      } catch (error) {
        await db.update(schema.databases).set({ status: "failed" }).where(eq(schema.databases.id, id));
        if (created) await mongo.dropDatabase(conn, database).catch(() => {});
        await this.notifications.notify(orgId, {
          userId: actorId,
          kind: "database.provision_failed",
          title: `Provisioning ${key} failed`,
          body: error instanceof ApiError ? error.message : undefined,
          link: `/dashboard/databases/${key}`,
        });
        throw error;
      }
      return {
        statusCode: reusable ? 200 as const : 201 as const,
        body: {
          key,
          host: server.host,
          port: server.port,
          database,
          user: dbUser,
          password,
          authSource: database,
          ssl: server.ssl,
          mongoOptions: mongoOptionsFrom(server.engineOptions),
          engine: "mongodb" as const,
          status: "active" as const,
          initialCollection: collection,
        },
      };
    }
    assertCapability(server, "createDatabase", "create databases");
    assertCapability(server, "manageRoles", "create roles");
    const database = `ndb_${nk}_db`;
    const dbUser = `ndb_${nk}_user`;
    const password = newPassword();

    let id = reusable?.id;
    if (!reusable) {
      id = randomUUID();
      await db.insert(schema.databases).values({
        id,
        orgId,
        key,
        nameKey: nk,
        serverId: server.id,
        database,
        dbUser,
        dbPasswordEnc: encrypt(password),
        status: "provisioning",
        createdAt: new Date(),
      });
    } else {
      await db
        .update(schema.databases)
        .set({ status: "provisioning", serverId: server.id, dbPasswordEnc: encrypt(password) })
        .where(eq(schema.databases.id, id!));
    }

    try {
      await engineFor(server.engine).createDatabase(conn, database).catch(async (e) => {
        if (e instanceof ApiError && e.code === "DB_EXISTS") return;
        throw e;
      });
      try {
        await engineFor(server.engine).createRole(conn, dbUser, password);
      } catch (e) {
        if (e instanceof ApiError && e.code === "ROLE_EXISTS") {
          await engineFor(server.engine).setRolePassword(conn, dbUser, password);
        } else throw e;
      }
      await engineFor(server.engine).grantDb(conn, database, dbUser);
      await engineFor(server.engine).grantTablePrivileges(conn, database, dbUser, "all");
      await db.update(schema.databases).set({ status: "active" }).where(eq(schema.databases.id, id!));
      await this.ensureDefaultBackupJob(orgId, server.id, database).catch(() => {});
      await this.notifications.notify(orgId, {
        userId: actorId,
        kind: "database.provisioned",
        title: `Database ${key} is ready`,
        link: `/dashboard/databases/${key}`,
      });
    } catch (e) {
      await db.update(schema.databases).set({ status: "failed" }).where(eq(schema.databases.id, id!));
      await engineFor(server.engine).dropDatabase(conn, database).catch(() => {});
      await this.notifications.notify(orgId, {
        userId: actorId,
        kind: "database.provision_failed",
        title: `Provisioning ${key} failed`,
        body: e instanceof ApiError ? e.message : undefined,
        link: `/dashboard/databases/${key}`,
      });
      throw e;
    }

    return {
      statusCode: 201 as const,
      body: { key, host: server.host, port: server.port, database, user: dbUser, password, ssl: server.ssl },
    };
  }

  async adopt(orgId: string, serverId: string, dbName: string, requestedKey?: string, credentialMode?: string) {
    const server = await this.resolveServer(orgId, serverId);
    const conn = connOf(server);

    if (credentialMode !== undefined && credentialMode !== "reuse" && credentialMode !== "new")
      throw new ApiError(422, "VALIDATION_ERROR", "credentialMode must be \"reuse\" or \"new\"");
    if (requestedKey && (server.engine !== "redis" || !DATABASE_KEY_RE.test(requestedKey)))
      throw new ApiError(422, "VALIDATION_ERROR", "custom adoption keys are supported only for Redis and must be valid database keys");

    const low = dbName.toLowerCase();
    if (server.engine === "redis") {
      if (!/^\d{1,3}$/.test(dbName))
        throw new ApiError(422, "VALIDATION_ERROR", "Redis database must be a numeric logical database index");
      await redis.inspectDatabase(conn, Number(dbName));
    }
    // A database left behind by an earlier NagaDB install is named
    // ndb_<key>_db with a matching ndb_<key>_user login. Accept those names so
    // the server can be re-adopted after a reinstall instead of refusing them.
    const recoveredKey = server.engine === "redis" ? null : managedDbKey(dbName);
    const identOk = server.engine === "postgres" ? DB_IDENT_RE.test(dbName) : IDENT_RE.test(dbName);
    if (server.engine !== "redis" && !identOk)
      throw new ApiError(422, "VALIDATION_ERROR", `cannot adopt "${dbName}": not a valid database name`);
    if (recoveredKey === null && /^ndb_(snap|rb|rs)_/.test(low))
      throw new ApiError(422, "VALIDATION_ERROR", `cannot adopt "${dbName}": NagaDB snapshot/rollback databases are internal`);
    if (recoveredKey === null && low.startsWith("ndb_"))
      throw new ApiError(422, "VALIDATION_ERROR", `cannot adopt "${dbName}": NagaDB-managed names must look like ndb_<key>_db. Upgrade to 1.15.0+ to re-adopt them.`);
    if (recoveredKey === null && (low.startsWith("nagadb_") || low.startsWith("pg_")))
      throw new ApiError(422, "VALIDATION_ERROR", `cannot adopt "${dbName}": reserved database prefix`);
    // "reuse" resets the existing ndb_<key>_user password; "new" leaves that
    // account (and any app using it) untouched and creates a separate owner.
    const mode: "reuse" | "new" =
      credentialMode === "new" || credentialMode === "reuse" ? credentialMode : recoveredKey ? "reuse" : "new";

    if (server.engine !== "redis") {
      const onServer = await engineFor(server.engine).listDatabases(conn);
      if (!onServer.some((d) => d.name === dbName)) throw new ApiError(404, "DATABASE_NOT_FOUND", "database not found on server");
    }

    const [dup] = await db
      .select()
      .from(schema.databases)
      .where(and(eq(schema.databases.orgId, orgId), eq(schema.databases.serverId, serverId), eq(schema.databases.database, dbName)));
    if (dup && dup.status !== "deprovisioned") throw new ApiError(409, "DATABASE_EXISTS", "already managed");

    const nk = nameKey(server.engine === "redis" ? requestedKey ?? `redis-db-${dbName}` : recoveredKey ?? dbName).slice(0, 30);
    const [keyClash] = await db
      .select()
      .from(schema.databases)
      .where(and(eq(schema.databases.orgId, orgId), eq(schema.databases.nameKey, nk)));
    if (requestedKey && keyClash && keyClash.status !== "deprovisioned")
      throw new ApiError(409, "DATABASE_EXISTS", "that NagaDB key is already in use");
    let reusable = keyClash?.status === "deprovisioned" ? keyClash : undefined;
    let key = reusable?.key ?? (keyClash ? `${nk}-${serverId.slice(0, 4)}` : nk);
    let registryNameKey = reusable?.nameKey ?? (keyClash ? key : nk);

    if (keyClash && !reusable) {
      const base = `${nk}-${serverId.slice(0, 4)}`;
      for (let suffix = 1; ; suffix++) {
        const candidate = suffix === 1 ? base : `${base}-${suffix}`;
        const [candidateRow] = await db
          .select()
          .from(schema.databases)
          .where(and(eq(schema.databases.orgId, orgId), eq(schema.databases.key, candidate)));
        if (!candidateRow) {
          key = candidate;
          registryNameKey = candidate;
          break;
        }
        if (candidateRow.status === "deprovisioned") {
          reusable = candidateRow;
          key = candidateRow.key;
          registryNameKey = candidateRow.nameKey;
          break;
        }
      }
    }

    if (server.engine === "mongodb" || server.engine === "redis") {
      const password = newPassword();
      // A database left behind by an earlier install already has its
      // ndb_<key>_user account. Reuse + reset it, or (credentialMode "new")
      // create a separate role and leave the old account untouched.
      let dbUser = "";
      if (server.engine === "mongodb" && recoveredKey && !server.readOnly) {
        if (mode === "reuse") {
          const candidate = `ndb_${recoveredKey}_user`;
          try {
            await mongo.ensureUser(conn, dbName, candidate, password, "readwrite");
            dbUser = candidate;
          } catch {
            // Leave dbUser empty rather than store a password that was never
            // applied to the account; the database still gets registered.
          }
        } else {
          for (let i = 2; i <= 20 && !dbUser; i++) {
            const candidate = `ndb_${recoveredKey}_u${i}`;
            try {
              await mongo.createUser(conn, dbName, candidate, password, "readwrite");
              dbUser = candidate;
            } catch (e) {
              const code = (e as { code?: number; codeName?: string })?.code;
              const name = (e as { codeName?: string })?.codeName;
              if (code !== 51003 && name !== "UserAlreadyExists") break;
            }
          }
        }
      }
      const values = {
        key,
        nameKey: registryNameKey,
        serverId,
        database: dbName,
        dbUser,
        // The registry requires an encrypted value. Redis, and adopted MongoDB
        // databases without a recovered user, have no usable registry credential.
        dbPasswordEnc: encrypt(password),
        status: "active" as const,
        parentId: null,
        createdAt: new Date(),
      };
      if (reusable) {
        await db.update(schema.databases).set(values).where(eq(schema.databases.id, reusable.id));
      } else {
        await db.insert(schema.databases).values({ id: randomUUID(), orgId, ...values });
      }
      return {
        key,
        serverId,
        database: dbName,
        status: "active",
        engine: server.engine,
        user: dbUser || undefined,
        password: dbUser ? password : undefined,
        recovered: !!recoveredKey,
        credentialMode: mode,
      };
    }

    assertCapability(server, "manageRoles", "create roles");
    const engine = engineFor(server.engine);
    const previousUser = recoveredKey ? `ndb_${recoveredKey}_user` : undefined;
    const keepPrevious = mode === "new" && !!previousUser;
    let dbUser = `ndb_${nk}_user`;
    if (keepPrevious) {
      const [onServer, registryRoles] = await Promise.all([
        engine.listRoles(conn),
        db.select({ user: schema.databases.dbUser }).from(schema.databases).where(eq(schema.databases.serverId, serverId)),
      ]);
      dbUser = nextManagedRoleName(nk, [...onServer.map((r) => r.name), ...registryRoles.map((r) => r.user)]);
    }
    const password = newPassword();
    const id = reusable?.id ?? randomUUID();
    const values = {
      key,
      nameKey: registryNameKey,
      serverId,
      database: dbName,
      dbUser,
      dbPasswordEnc: encrypt(password),
      status: "provisioning" as const,
      parentId: null,
      createdAt: new Date(),
    };
    if (reusable) {
      await db.update(schema.databases).set(values).where(eq(schema.databases.id, reusable.id));
    } else {
      await db.insert(schema.databases).values({ id, orgId, ...values });
    }

    try {
      try {
        await engine.createRole(conn, dbUser, password);
      } catch (e) {
        if (e instanceof ApiError && e.code === "ROLE_EXISTS") await engine.setRolePassword(conn, dbUser, password);
        else throw e;
      }
      if (keepPrevious) await engine.grantDbPrivileges(conn, dbName, dbUser);
      else await engine.grantDb(conn, dbName, dbUser);
      await engine.grantTablePrivileges(conn, dbName, dbUser, "all");
      // Adoption grants privileges but leaves existing objects owned by the old
      // owner. Hand tables/views/sequences to the managed role so it can ALTER
      // and DROP them, not just read and write.
      const ownership =
        server.engine === "postgres"
          ? await engine.transferObjectOwnership(conn, dbName, dbUser)
          : undefined;
      if (keepPrevious && previousUser) {
        // Ownership moved away from the previous account; re-grant it so apps
        // still connected with the untouched password keep working.
        await engine.grantDbPrivileges(conn, dbName, previousUser);
        await engine.grantTablePrivileges(conn, dbName, previousUser, "all");
      }
      await db.update(schema.databases).set({ status: "active" }).where(eq(schema.databases.id, id));
      await this.ensureDefaultBackupJob(orgId, serverId, dbName).catch(() => {});
      return { key, host: server.host, port: server.port, database: dbName, user: dbUser, password, ssl: server.ssl, recovered: !!recoveredKey, credentialMode: mode, keptUser: keepPrevious ? previousUser : undefined, ownership };
    } catch (e) {
      await db.update(schema.databases).set({ status: "failed" }).where(eq(schema.databases.id, id));
      throw e;
    }
  }

  async list(orgId: string, filter: { serverId?: string; status?: string; branches?: boolean }) {
    const rows = await db
      .select()
      .from(schema.databases)
      .where(filter.branches ? eq(schema.databases.orgId, orgId) : and(eq(schema.databases.orgId, orgId), isNull(schema.databases.parentId)));
    const servers = await db.select().from(schema.servers).where(eq(schema.servers.orgId, orgId));
    const byId = new Map(rows.map((r) => [r.id, r]));
    const branchCountOf = (r: (typeof rows)[number]) => {
      let n = 0;
      for (const c of rows) {
        let p = c.parentId;
        while (p) {
          if (p === r.id) { n++; break; }
          p = byId.get(p)?.parentId ?? null;
        }
      }
      return n;
    };
    return rows
      .filter((t) => (!filter.serverId || t.serverId === filter.serverId) && (!filter.status || t.status === filter.status))
      .map((t) => ({ ...pub(t, servers.find((s) => s.id === t.serverId)), branchCount: branchCountOf(t) }));
  }

  async branches(orgId: string, key: string) {
    const all = await db.select().from(schema.databases).where(eq(schema.databases.orgId, orgId));
    const byId = new Map(all.map((r) => [r.id, r]));
    const self = all.find((r) => r.key === key);
    if (!self) throw new ApiError(404, "DATABASE_NOT_FOUND", "database not found");

    // find family root
    let root = self;
    while (root.parentId && byId.has(root.parentId)) root = byId.get(root.parentId)!;

    // collect all descendants of root (any depth)
    const childrenOf = new Map<string, typeof all>();
    for (const r of all) {
      if (!r.parentId) continue;
      const l = childrenOf.get(r.parentId) ?? [];
      l.push(r);
      childrenOf.set(r.parentId, l);
    }
    const out: (typeof all)[number][] = [];
    const walk = (id: string) => {
      for (const c of childrenOf.get(id) ?? []) {
        out.push(c);
        walk(c.id);
      }
    };
    walk(root.id);

    const [s] = await db.select().from(schema.servers).where(eq(schema.servers.id, root.serverId));
    return out.map((t) => ({
      ...pub(t, s),
      parentKey: t.parentId ? byId.get(t.parentId)?.key : undefined,
    }));
  }

  async branch(orgId: string, key: string, branchKey: string, mode: "full" | "schema" | "empty" = "full", actorId?: string) {
    if (!["full", "schema", "empty"].includes(mode)) throw new ApiError(422, "VALIDATION_ERROR", "invalid branch mode");
    const [parent] = await db
      .select()
      .from(schema.databases)
      .where(and(eq(schema.databases.orgId, orgId), eq(schema.databases.key, key)));
    if (!parent || parent.status !== "active") throw new ApiError(404, "DATABASE_NOT_FOUND", "database not found");
    const [server] = await db.select().from(schema.servers).where(eq(schema.servers.id, parent.serverId));
    if (server.engine === "mongodb") {
      if (mode !== "full")
        throw new ApiError(422, "VALIDATION_ERROR", "MongoDB branches support full logical copies only; MongoDB has no relational schema-only mode");
      if (server.readOnly) throw new ApiError(403, "FORBIDDEN", "MongoDB server is registered as read-only");
      if (!DATABASE_KEY_RE.test(branchKey)) throw new ApiError(422, "VALIDATION_ERROR", "invalid branch key");
      await mongo.assertCloneable(connOf(server), parent.database);
      const nk = nameKey(branchKey);
      const [clash] = await db.select().from(schema.databases).where(and(
        eq(schema.databases.orgId, orgId),
        eq(schema.databases.nameKey, nk),
      ));
      if (clash && clash.status !== "deprovisioned")
        throw new ApiError(409, "DATABASE_EXISTS", "branch key normalizes to an existing database");
      const database = `ndb_${nk}_db`;
      const dbUser = `ndb_${nk}_user`;
      const password = newPassword();
      const reusable = clash?.status === "deprovisioned" ? clash : undefined;
      const id = reusable?.id ?? randomUUID();
      const values = {
        key: branchKey,
        nameKey: nk,
        serverId: server.id,
        database,
        dbUser,
        dbPasswordEnc: encrypt(password),
        parentId: parent.id,
        status: "provisioning" as const,
        createdAt: new Date(),
      };
      if (reusable) await db.update(schema.databases).set(values).where(eq(schema.databases.id, id));
      else await db.insert(schema.databases).values({ id, orgId, ...values });
      let cloned = false;
      try {
        await mongo.cloneDatabase(connOf(server), parent.database, database);
        cloned = true;
        await mongo.createUser(connOf(server), database, dbUser, password, "readwrite");
        await db.update(schema.databases).set({ status: "active" }).where(eq(schema.databases.id, id));
      } catch (error) {
        await db.update(schema.databases).set({ status: "failed" }).where(eq(schema.databases.id, id));
        if (cloned) await mongo.dropDatabase(connOf(server), database).catch(() => {});
        await this.notifications.notify(orgId, {
          userId: actorId,
          kind: "database.branch_failed",
          title: `Branch ${branchKey} failed`,
          body: error instanceof ApiError ? error.message : undefined,
          link: `/dashboard/databases/${key}?tab=branches`,
        });
        throw error;
      }
      return {
        key: branchKey,
        host: server.host,
        port: server.port,
        database,
        user: dbUser,
        password,
        authSource: database,
        ssl: server.ssl,
        mongoOptions: mongoOptionsFrom(server.engineOptions),
      };
    }
    assertCapability(server, mode === "empty" ? "createDatabase" : "cloneDatabase", mode === "empty" ? "create databases" : "clone databases");
    assertCapability(server, "manageRoles", "create roles");
    const conn = connOf(server);

    const nk = nameKey(branchKey).slice(0, 30);
    const [clash] = await db
      .select()
      .from(schema.databases)
      .where(and(eq(schema.databases.orgId, orgId), eq(schema.databases.nameKey, nk)));
    if (clash && clash.status !== "deprovisioned")
      throw new ApiError(409, "DATABASE_EXISTS", "branch key normalizes to an existing database");

    const database = `ndb_${nk}_db`;
    const dbUser = `ndb_${nk}_user`;
    const password = newPassword();
    const reusable = clash?.status === "deprovisioned" ? clash : undefined;
    const id = reusable?.id ?? randomUUID();
    const values = {
      key: branchKey,
      nameKey: nk,
      serverId: server.id,
      database,
      dbUser,
      dbPasswordEnc: encrypt(password),
      parentId: parent.id,
      status: "provisioning" as const,
      createdAt: new Date(),
    };
    if (reusable) await db.update(schema.databases).set(values).where(eq(schema.databases.id, id));
    else await db.insert(schema.databases).values({ id, orgId, ...values });

    try {
      if (mode === "empty") await engineFor(server.engine).createDatabase(conn, database);
      else if (mode === "schema") await engineFor(server.engine).cloneSchema(conn, parent.database, database);
      else await engineFor(server.engine).cloneDatabase(conn, parent.database, database);
      await engineFor(server.engine).createRole(conn, dbUser, password);
      await engineFor(server.engine).grantDb(conn, database, dbUser);
      await engineFor(server.engine).grantTablePrivileges(conn, database, dbUser, "all");
      await db.update(schema.databases).set({ status: "active" }).where(eq(schema.databases.id, id));
    } catch (e) {
      await db.update(schema.databases).set({ status: "failed" }).where(eq(schema.databases.id, id));
      await engineFor(server.engine).dropDatabase(conn, database).catch(() => {});
      await this.notifications.notify(orgId, {
        userId: actorId,
        kind: "database.branch_failed",
        title: `Branch ${branchKey} failed`,
        body: e instanceof ApiError ? e.message : undefined,
        link: `/dashboard/databases/${key}?tab=branches`,
      });
      throw e;
    }

    return { key: branchKey, host: server.host, port: server.port, database, user: dbUser, password, ssl: server.ssl };
  }

  async resetBranch(orgId: string, key: string) {
    const [t] = await db
      .select()
      .from(schema.databases)
      .where(and(eq(schema.databases.orgId, orgId), eq(schema.databases.key, key)));
    if (!t || t.status !== "active" || !t.parentId)
      throw new ApiError(404, "DATABASE_NOT_FOUND", "branch not found");
    const [parent] = await db.select().from(schema.databases).where(eq(schema.databases.id, t.parentId));
    const [server] = await db.select().from(schema.servers).where(eq(schema.servers.id, t.serverId));
    if (!parent || !server) throw new ApiError(500, "INTERNAL", "branch parent or server missing");
    if (server.engine === "mongodb") {
      if (server.readOnly) throw new ApiError(403, "FORBIDDEN", "MongoDB server is registered as read-only");
      await mongo.assertCloneable(connOf(server), parent.database);
      const extraUsers = await db.select().from(schema.databaseUsers).where(eq(schema.databaseUsers.databaseId, t.id));
      await db.update(schema.databases).set({ status: "provisioning" }).where(eq(schema.databases.id, t.id));
      try {
        await mongo.dropDatabase(connOf(server), t.database);
        await mongo.cloneDatabase(connOf(server), parent.database, t.database);
        await mongo.ensureUser(connOf(server), t.database, t.dbUser, decrypt(t.dbPasswordEnc), "readwrite");
        for (const user of extraUsers)
          await mongo.ensureUser(connOf(server), t.database, user.name, decrypt(user.passwordEnc), user.level as "read" | "readwrite" | "all");
        await db.update(schema.databases).set({ status: "active" }).where(eq(schema.databases.id, t.id));
      } catch (error) {
        await db.update(schema.databases).set({ status: "failed" }).where(eq(schema.databases.id, t.id));
        throw error;
      }
      return { key: t.key, status: "active" };
    }
    assertCapability(server, "cloneDatabase", "clone databases");
    assertCapability(server, "dropDatabase", "drop databases");
    const conn = connOf(server);

    await db.update(schema.databases).set({ status: "provisioning" }).where(eq(schema.databases.id, t.id));
    try {
      await engineFor(server.engine).dropDatabase(conn, t.database);
      await engineFor(server.engine).cloneDatabase(conn, parent.database, t.database);
      await this.regrantDatabaseAccess(server, t);
      await db.update(schema.databases).set({ status: "active" }).where(eq(schema.databases.id, t.id));
    } catch (e) {
      await db.update(schema.databases).set({ status: "failed" }).where(eq(schema.databases.id, t.id));
      throw e;
    }
    return { key: t.key, status: "active" };
  }

  async clear(orgId: string, key: string, mode: "all" | "data") {
    const { t, s } = await this.getActive(orgId, key);
    const r = await engineFor(s.engine).clearDatabase(connOf(s), t.database, t.dbUser, mode);
    return { key: t.key, mode, ...r };
  }

  async diff(orgId: string, key: string) {
    const { t, s } = await this.getActive(orgId, key);
    if (!t.parentId) throw new ApiError(422, "VALIDATION_ERROR", "database is not a branch");
    const [parent] = await db.select().from(schema.databases).where(eq(schema.databases.id, t.parentId));
    if (!parent) throw new ApiError(404, "DATABASE_NOT_FOUND", "parent not found");
    const [ps] = await db.select().from(schema.servers).where(eq(schema.servers.id, parent.serverId));
    if (!ps) throw new ApiError(500, "INTERNAL", "parent server missing");

    const [branchCols, parentCols] = await Promise.all([
      engineFor(s.engine).listColumns(connOf(s), t.database),
      engineFor(ps.engine).listColumns(connOf(ps), parent.database),
    ]);

    type ColDef = { type: string; nullable: boolean; default: string | null };
    const group = (cols: typeof branchCols) => {
      const m = new Map<string, { schema: string; table: string; cols: Map<string, ColDef> }>();
      for (const c of cols) {
        const k = `${c.schema}.${c.table}`;
        let e = m.get(k);
        if (!e) m.set(k, (e = { schema: c.schema, table: c.table, cols: new Map() }));
        e.cols.set(c.name, { type: c.type, nullable: c.nullable, default: c.default });
      }
      return m;
    };
    const bMap = group(branchCols);
    const pMap = group(parentCols);

    const addedTables = [...bMap.values()].filter((e) => !pMap.has(`${e.schema}.${e.table}`)).map((e) => ({ schema: e.schema, table: e.table }));
    const droppedTables = [...pMap.values()].filter((e) => !bMap.has(`${e.schema}.${e.table}`)).map((e) => ({ schema: e.schema, table: e.table }));
    const changedTables: {
      schema: string;
      table: string;
      addedColumns: string[];
      droppedColumns: string[];
      changedColumns: { name: string; from: ColDef; to: ColDef }[];
    }[] = [];
    for (const [k, be] of bMap) {
      const pe = pMap.get(k);
      if (!pe) continue;
      const addedColumns = [...be.cols.keys()].filter((n) => !pe.cols.has(n));
      const droppedColumns = [...pe.cols.keys()].filter((n) => !be.cols.has(n));
      const changedColumns = [...be.cols.keys()]
        .filter((n) => pe.cols.has(n))
        .map((n) => ({ name: n, from: pe.cols.get(n)!, to: be.cols.get(n)! }))
        .filter(
          (c) =>
            c.from.type !== c.to.type ||
            c.from.nullable !== c.to.nullable ||
            (c.from.default ?? null) !== (c.to.default ?? null),
        );
      if (addedColumns.length || droppedColumns.length || changedColumns.length)
        changedTables.push({ schema: be.schema, table: be.table, addedColumns, droppedColumns, changedColumns });
    }
    return { parentKey: parent.key, addedTables, droppedTables, changedTables };
  }

  async get(orgId: string, key: string) {
    const [t] = await db
      .select()
      .from(schema.databases)
      .where(and(eq(schema.databases.orgId, orgId), eq(schema.databases.key, key)));
    if (!t) throw new ApiError(404, "DATABASE_NOT_FOUND", "database not found");
    const [s] = await db.select().from(schema.servers).where(eq(schema.servers.id, t.serverId));
    const out = pub(t, s);
    if (t.parentId) {
      const [p] = await db.select().from(schema.databases).where(eq(schema.databases.id, t.parentId));
      let root = p;
      while (root?.parentId) {
        const [up] = await db.select().from(schema.databases).where(eq(schema.databases.id, root.parentId));
        if (!up) break;
        root = up;
      }
      return { ...out, parentKey: p?.key, rootKey: root?.key };
    }
    return out;
  }

  async deprovision(orgId: string, key: string, force = false) {
    const [t] = await db
      .select()
      .from(schema.databases)
      .where(and(eq(schema.databases.orgId, orgId), eq(schema.databases.key, key)));
    if (!t || t.status === "deprovisioned") return;
    if (t.status === "provisioning" || t.status === "deprovisioning")
      throw new ApiError(409, "DATABASE_BUSY", "database is currently provisioning or deleting");
    const [child] = await db
      .select({ id: schema.databases.id })
      .from(schema.databases)
      .where(and(eq(schema.databases.parentId, t.id), eq(schema.databases.orgId, orgId), ne(schema.databases.status, "deprovisioned")));
    if (child) throw new ApiError(409, "DATABASE_HAS_BRANCHES", "delete this database's branches before deleting the database");
    const [s] = await db.select().from(schema.servers).where(eq(schema.servers.id, t.serverId));
    if (!s) throw new ApiError(500, "INTERNAL", "database server missing");

    if (s.engine === "mongodb") {
      if (s.readOnly) throw new ApiError(403, "FORBIDDEN", "MongoDB server is registered as read-only");
      const users = await db.select().from(schema.databaseUsers).where(eq(schema.databaseUsers.databaseId, t.id));
      if (t.parentId) {
        // Dropping a MongoDB database also removes its database-scoped users.
        await mongo.dropDatabase(connOf(s), t.database);
      } else {
        // Preserve adopted/main database data, but don't retire the registry record
        // unless every managed credential has actually been removed.
        if (t.dbUser) await mongo.dropUser(connOf(s), t.database, t.dbUser);
        for (const user of users) await mongo.dropUser(connOf(s), t.database, user.name);
      }
      await db.delete(schema.databaseUsers).where(eq(schema.databaseUsers.databaseId, t.id));
      await db.update(schema.databases).set({ status: "deprovisioned" }).where(eq(schema.databases.id, t.id));
      return;
    }
    if (s.engine === "redis") {
      await db.delete(schema.databaseUsers).where(eq(schema.databaseUsers.databaseId, t.id));
      await db.update(schema.databases).set({ status: "deprovisioned" }).where(eq(schema.databases.id, t.id));
      return;
    }

    if (!force) assertCapability(s, "dropDatabase", "drop databases");

    await db.update(schema.databases).set({ status: "deprovisioning" }).where(eq(schema.databases.id, t.id));
    const snaps = await db
      .select()
      .from(schema.snapshots)
      .where(and(eq(schema.snapshots.orgId, orgId), eq(schema.snapshots.databaseId, t.id)));
    const extraUsers = await db
      .select()
      .from(schema.databaseUsers)
      .where(eq(schema.databaseUsers.databaseId, t.id));
    try {
      const conn = connOf(s);
      for (const snap of snaps) await engineFor(s.engine).dropDatabase(conn, snap.physicalName).catch(() => {});
      await engineFor(s.engine).dropDatabase(conn, t.database);
      for (const u of extraUsers) await engineFor(s.engine).dropRole(conn, u.name).catch(() => {});
      await engineFor(s.engine).dropRole(conn, t.dbUser);
    } catch (e) {
      if (!force) throw e;
    }
    if (snaps.length) await db.delete(schema.snapshots).where(eq(schema.snapshots.databaseId, t.id));
    await db.delete(schema.databaseUsers).where(eq(schema.databaseUsers.databaseId, t.id));
    await db.update(schema.databases).set({ status: "deprovisioned" }).where(eq(schema.databases.id, t.id));
  }

  async reveal(orgId: string, key: string) {
    const [t] = await db
      .select()
      .from(schema.databases)
      .where(and(eq(schema.databases.orgId, orgId), eq(schema.databases.key, key)));
    if (!t || t.status === "deprovisioned") throw new ApiError(404, "DATABASE_NOT_FOUND", "database not found");
    const [s] = await db.select().from(schema.servers).where(eq(schema.servers.id, t.serverId));
    if (s?.engine === "mongodb") {
      if (!t.dbUser) throw new ApiError(422, "FEATURE_GATED", "this adopted MongoDB database has no NagaDB-managed connection user");
      return {
        key: t.key,
        host: s.host,
        port: s.port,
        database: t.database,
        user: t.dbUser,
        password: decrypt(t.dbPasswordEnc),
        authSource: t.database,
        ssl: s.ssl,
        mongoOptions: mongoOptionsFrom(s.engineOptions),
      };
    }
    if (s?.engine === "redis")
      throw new ApiError(422, "FEATURE_GATED", "Redis logical databases use the registered server credentials; there is no per-database credential to reveal");
    return {
      key: t.key,
      host: s?.host,
      port: s?.port,
      database: t.database,
      user: t.dbUser,
      password: decrypt(t.dbPasswordEnc),
      ssl: s?.ssl,
    };
  }

  async rename(orgId: string, key: string, newName: string) {
    const t = await db.query.databases.findFirst({
      where: and(eq(schema.databases.orgId, orgId), eq(schema.databases.key, key)),
    });
    if (!t || t.status !== "active") throw new ApiError(404, "DATABASE_NOT_FOUND", "database not found");
    const nk = nameKey(newName);
    if (!nk) throw new ApiError(422, "VALIDATION_ERROR", "invalid database name");
    if (nk === t.database) return this.get(orgId, key);
    const dup = await db.query.databases.findFirst({
      where: and(
        eq(schema.databases.orgId, orgId),
        eq(schema.databases.serverId, t.serverId),
        eq(schema.databases.database, nk),
      ),
    });
    if (dup && dup.status !== "deprovisioned") throw new ApiError(409, "DATABASE_EXISTS", "name already in use on this server");
    const [s] = await db.select().from(schema.servers).where(eq(schema.servers.id, t.serverId));
    if (!s) throw new ApiError(500, "INTERNAL", "database server missing");
    if (s.engine === "redis") throw new ApiError(422, "FEATURE_GATED", "Redis logical database indexes cannot be renamed");
    assertCapability(s, "renameDatabase", "rename databases");
    await engineFor(s.engine).renameDatabase(connOf(s), t.database, nk);
    await db.update(schema.databases).set({ database: nk }).where(eq(schema.databases.id, t.id));
    return this.get(orgId, key);
  }

  async exportDump(orgId: string, key: string) {
    const t = await db.query.databases.findFirst({
      where: and(eq(schema.databases.orgId, orgId), eq(schema.databases.key, key)),
    });
    if (!t || t.status !== "active") throw new ApiError(404, "DATABASE_NOT_FOUND", "database not found");
    const [s] = await db.select().from(schema.servers).where(eq(schema.servers.id, t.serverId));
    if (!s) throw new ApiError(500, "INTERNAL", "database server missing");
    if (s.engine !== "postgres") throw new ApiError(422, "VALIDATION_ERROR", "dump export is postgres only");
    const pw = decrypt(s.adminPasswordEnc);
    const url = `postgres://${encodeURIComponent(s.adminUser)}:${encodeURIComponent(pw)}@${s.host}:${s.port}/${t.database}${s.ssl === "disable" ? "" : "?sslmode=require"}`;
    const proc = spawn("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", url]);
    return { proc, filename: `${t.key}.dump`, password: pw };
  }

  async backup(orgId: string, key: string, actorId?: string) {
    const { t, s } = await this.getActive(orgId, key);
    if (s.engine !== "postgres") throw new ApiError(422, "VALIDATION_ERROR", "backup is postgres only");
    const [job] = await db
      .select()
      .from(schema.jobs)
      .where(
        and(
          eq(schema.jobs.orgId, orgId),
          eq(schema.jobs.serverId, s.id),
          eq(schema.jobs.database, t.database),
          eq(schema.jobs.kind, "backup"),
        ),
      );
    const r = await performBackup({
      orgId,
      server: s,
      database: t.database,
      key: t.key,
      createdBy: actorId,
      keepLast: job?.keepLast,
      retentionDays: job?.retentionDays,
    });
    if (r.offloadError)
      await this.notifications.notify(orgId, {
        kind: "backup",
        title: `Backup offload failed: ${t.key}`,
        body: r.offloadError.slice(0, 300),
        link: `/dashboard/databases/${t.key}?tab=backups`,
      });
    return { id: r.id, file: r.file, sizeBytes: r.sizeBytes, status: "done" as const, offloadError: r.offloadError };
  }

  async listBackups(orgId: string, key: string) {
    const [t] = await db
      .select()
      .from(schema.databases)
      .where(and(eq(schema.databases.orgId, orgId), eq(schema.databases.key, key)));
    if (!t) throw new ApiError(404, "DATABASE_NOT_FOUND", "database not found");
    const rows = await db
      .select()
      .from(schema.backups)
      .where(and(eq(schema.backups.orgId, orgId), eq(schema.backups.serverId, t.serverId), eq(schema.backups.database, t.database)));
    const tracked = new Set(rows.map((r) => r.file));
    const dir = backupsDir();
    const prefix = `${t.key}-`;
    const legacy = readdirSync(dir)
      .filter((f) => f.startsWith(prefix) && f.endsWith(".dump") && /^[\w.-]+$/.test(f) && !tracked.has(f))
      .map((f) => {
        const st = statSync(join(dir, f));
        return { id: null, file: f, sizeBytes: st.size, status: "done", error: null, createdAt: st.birthtime };
      });
    return [
      ...rows.map((r) => ({ id: r.id, file: r.file, sizeBytes: r.sizeBytes, status: r.status, error: r.error, createdAt: r.createdAt })),
      ...legacy,
    ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  async findManaged(orgId: string, serverId: string, database: string) {
    const [t] = await db
      .select()
      .from(schema.databases)
      .where(and(eq(schema.databases.orgId, orgId), eq(schema.databases.serverId, serverId), eq(schema.databases.database, database)));
    return t;
  }

  async restoreBackup(
    orgId: string,
    serverId: string,
    database: string,
    backupId: string,
    input: { targetKey?: string; newDatabase?: boolean; actorId?: string },
  ) {
    const [s] = await db
      .select()
      .from(schema.servers)
      .where(and(eq(schema.servers.id, serverId), eq(schema.servers.orgId, orgId)));
    if (!s) throw new ApiError(404, "VALIDATION_ERROR", "server not found");
    if (s.engine !== "postgres") throw new ApiError(422, "VALIDATION_ERROR", "restore is postgres only");
    const [b] = await db
      .select()
      .from(schema.backups)
      .where(and(eq(schema.backups.id, backupId), eq(schema.backups.orgId, orgId), eq(schema.backups.serverId, serverId), eq(schema.backups.database, database)));
    if (!b || b.status !== "done") throw new ApiError(404, "DATABASE_NOT_FOUND", "backup not found");
    const dir = resolve(backupsDir());
    const path = resolve(dir, b.file);
    if (!/^[\w.-]+$/.test(b.file) || !path.startsWith(dir + sep) || !existsSync(path) || !statSync(path).isFile())
      throw new ApiError(404, "DATABASE_NOT_FOUND", "backup file missing");

    let targetKey = input.targetKey?.trim();
    if (!targetKey) {
      if (!input.newDatabase) throw new ApiError(422, "VALIDATION_ERROR", "targetKey or newDatabase required");
      const src = await this.findManaged(orgId, serverId, database);
      const base = (src?.key ?? nameKey(database)).replace(/[^a-z0-9_-]/g, "").slice(0, 20) || "restored";
      targetKey = `${base}-r${Date.now().toString(36)}`;
    }
    if (!DATABASE_KEY_RE.test(targetKey)) throw new ApiError(422, "VALIDATION_ERROR", "invalid target key");

    const prov = await this.provision(orgId, targetKey, serverId, input.actorId);
    const [t] = await db
      .select()
      .from(schema.databases)
      .where(and(eq(schema.databases.orgId, orgId), eq(schema.databases.key, targetKey)));
    if (!t || t.status !== "active") throw new ApiError(500, "INTERNAL", "target database is not active");

    const empty = await engineFor(s.engine).databaseIsEmpty(connOf(s), t.database);
    if (!empty) throw new ApiError(422, "TARGET_NOT_EMPTY", "target database already has user tables");

    try {
      await runPgRestore(s, t.database, path, { user: t.dbUser, password: decrypt(t.dbPasswordEnc) });
    } catch (e) {
      await this.notifications.notify(orgId, {
        userId: input.actorId,
        kind: "backup",
        title: `Restore failed: ${targetKey}`,
        body: e instanceof ApiError ? e.message : undefined,
        link: `/dashboard/databases/${targetKey}?tab=backups`,
      });
      throw e;
    }
    await this.notifications.notify(orgId, {
      userId: input.actorId,
      kind: "backup",
      title: `Restored ${database} to ${targetKey}`,
      link: `/dashboard/databases/${targetKey}`,
    });
    return {
      key: t.key,
      database: t.database,
      restoredFrom: b.file,
      password: prov.statusCode === 201 ? (prov.body as { password?: string }).password : undefined,
    };
  }

  async backupFile(orgId: string, key: string, file: string) {
    const [t] = await db
      .select()
      .from(schema.databases)
      .where(and(eq(schema.databases.orgId, orgId), eq(schema.databases.key, key)));
    if (!t) throw new ApiError(404, "DATABASE_NOT_FOUND", "database not found");
    const dir = resolve(backupsDir());
    const path = resolve(dir, file);
    if (!/^[\w.-]+$/.test(file) || !file.startsWith(`${t.key}-`) || !path.startsWith(dir + sep))
      throw new ApiError(422, "VALIDATION_ERROR", "invalid file name");
    if (!existsSync(path) || !statSync(path).isFile())
      throw new ApiError(404, "DATABASE_NOT_FOUND", "backup not found");
    return { path, file };
  }

  private async regrantDatabaseAccess(s: typeof schema.servers.$inferSelect, t: typeof schema.databases.$inferSelect) {
    const conn = connOf(s);
    const eng = engineFor(s.engine);
    await eng.grantDb(conn, t.database, t.dbUser);
    await eng.grantTablePrivileges(conn, t.database, t.dbUser, "all");
    const extraUsers = await db
      .select()
      .from(schema.databaseUsers)
      .where(eq(schema.databaseUsers.databaseId, t.id));
    for (const u of extraUsers) {
      await eng.grantConnect(conn, t.database, u.name).catch(() => {});
      await eng.grantTablePrivileges(conn, t.database, u.name, u.level as "read" | "readwrite" | "all").catch(() => {});
    }
  }

  private async ensureDefaultBackupJob(orgId: string, serverId: string, database: string) {
    const [existing] = await db
      .select({ id: schema.jobs.id })
      .from(schema.jobs)
      .where(
        and(
          eq(schema.jobs.orgId, orgId),
          eq(schema.jobs.serverId, serverId),
          eq(schema.jobs.database, database),
          eq(schema.jobs.kind, "backup"),
        ),
      );
    if (existing) return;
    await db.insert(schema.jobs).values({
      id: randomUUID(),
      orgId,
      serverId,
      database,
      kind: "backup",
      intervalMin: 1440,
      enabled: true,
      keepLast: 7,
      retentionDays: 7,
      createdAt: new Date(),
    });
  }

  private static snapName(prefix: string) {
    return `${prefix}${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  }

  async createSnapshot(orgId: string, key: string, label?: string) {
    const { t, s } = await this.getActive(orgId, key);
    if (s.engine !== "postgres") throw new ApiError(422, "VALIDATION_ERROR", "snapshots are postgres only");
    if (s.readOnly) throw new ApiError(403, "FORBIDDEN", "server is read-only");
    assertCapability(s, "cloneDatabase", "clone databases");
    const physicalName = DatabasesService.snapName("ndb_snap_");
    const name = (label?.trim() || `snapshot ${new Date().toISOString().slice(0, 16).replace("T", " ")}`).slice(0, 80);
    const conn = connOf(s);
    await engineFor(s.engine).cloneDatabase(conn, t.database, physicalName);
    const sizeBytes = await engineFor(s.engine).databaseSize(conn, physicalName).catch(() => null);
    const [snap] = await db
      .insert(schema.snapshots)
      .values({ id: randomUUID(), orgId, serverId: s.id, databaseId: t.id, label: name, physicalName, sizeBytes, createdAt: new Date() })
      .returning();
    return snap;
  }

  async listSnapshots(orgId: string, key: string) {
    const [t] = await db
      .select()
      .from(schema.databases)
      .where(and(eq(schema.databases.orgId, orgId), eq(schema.databases.key, key)));
    if (!t) throw new ApiError(404, "DATABASE_NOT_FOUND", "database not found");
    const rows = await db
      .select()
      .from(schema.snapshots)
      .where(and(eq(schema.snapshots.orgId, orgId), eq(schema.snapshots.databaseId, t.id)));
    if (!rows.length) return [];
    const [s] = await db.select().from(schema.servers).where(eq(schema.servers.id, t.serverId));
    const live = new Map<string, number>();
    let liveKnown = false;
    if (s) {
      try {
        for (const d of await engineFor(s.engine).listDatabases(connOf(s))) live.set(d.name, d.sizeBytes);
        liveKnown = true;
      } catch {
        liveKnown = false;
      }
    }
    return rows
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((r) => ({
        id: r.id,
        label: r.label,
        sizeBytes: live.get(r.physicalName) ?? r.sizeBytes,
        missing: liveKnown ? !live.has(r.physicalName) : undefined,
        createdAt: r.createdAt,
      }));
  }

  async deleteSnapshot(orgId: string, key: string, snapshotId: string) {
    const [t] = await db
      .select()
      .from(schema.databases)
      .where(and(eq(schema.databases.orgId, orgId), eq(schema.databases.key, key)));
    if (!t) throw new ApiError(404, "DATABASE_NOT_FOUND", "database not found");
    const [snap] = await db
      .select()
      .from(schema.snapshots)
      .where(and(eq(schema.snapshots.id, snapshotId), eq(schema.snapshots.orgId, orgId), eq(schema.snapshots.databaseId, t.id)));
    if (!snap) throw new ApiError(404, "DATABASE_NOT_FOUND", "snapshot not found");
    const [s] = await db.select().from(schema.servers).where(eq(schema.servers.id, snap.serverId));
    if (s) {
      if (s.readOnly) throw new ApiError(403, "FORBIDDEN", "server is read-only");
      assertCapability(s, "dropDatabase", "drop databases");
      try {
        await engineFor(s.engine).dropDatabase(connOf(s), snap.physicalName);
      } catch {}
    }
    await db.delete(schema.snapshots).where(eq(schema.snapshots.id, snap.id));
    return { ok: true };
  }

  private assertWritable(s: typeof schema.servers.$inferSelect) {
    if (s.readOnly) throw new ApiError(403, "FORBIDDEN", "server is read-only");
  }

  /** Rename the live database aside, promote `sourcePhysical` into its name, keep the old db as a safety snapshot. */
  private async swapInto(s: typeof schema.servers.$inferSelect, t: typeof schema.databases.$inferSelect, sourcePhysical: string, rollbackLabel: string) {
    const conn = connOf(s);
    const eng = engineFor(s.engine);
    const names = new Set((await eng.listDatabases(conn)).map((d) => d.name));
    const rollbackName = names.has(t.database) ? DatabasesService.snapName("ndb_rb_") : null;
    if (rollbackName) await eng.renameDatabase(conn, t.database, rollbackName);
    try {
      await eng.renameDatabase(conn, sourcePhysical, t.database);
    } catch (e) {
      if (rollbackName) await eng.renameDatabase(conn, rollbackName, t.database).catch(() => {});
      throw e;
    }
    let warning: string | undefined;
    await this.regrantDatabaseAccess(s, t).catch((e) => {
      warning = `reverted, but re-granting database users failed: ${e instanceof Error ? e.message.slice(0, 200) : "error"}`;
    });
    if (rollbackName) {
      const sizeBytes = await eng.databaseSize(conn, rollbackName).catch(() => null);
      await db.insert(schema.snapshots).values({
        id: randomUUID(),
        orgId: t.orgId,
        serverId: s.id,
        databaseId: t.id,
        label: rollbackLabel,
        physicalName: rollbackName,
        sizeBytes,
        createdAt: new Date(),
      });
    }
    return warning;
  }

  async restoreSnapshot(orgId: string, key: string, snapshotId: string, actorId?: string) {
    const { t, s } = await this.getActive(orgId, key);
    if (s.engine !== "postgres") throw new ApiError(422, "VALIDATION_ERROR", "snapshots are postgres only");
    this.assertWritable(s);
    assertCapability(s, "renameDatabase", "rename databases");
    const [snap] = await db
      .select()
      .from(schema.snapshots)
      .where(and(eq(schema.snapshots.id, snapshotId), eq(schema.snapshots.orgId, orgId), eq(schema.snapshots.databaseId, t.id)));
    if (!snap) throw new ApiError(404, "DATABASE_NOT_FOUND", "snapshot not found");
    const conn = connOf(s);
    const live = await engineFor(s.engine).listDatabases(conn);
    if (!live.some((d) => d.name === snap.physicalName))
      throw new ApiError(404, "DATABASE_NOT_FOUND", "snapshot data is missing on the server");
    const warning = await this.swapInto(s, t, snap.physicalName, `pre-revert ${new Date().toISOString().slice(0, 16).replace("T", " ")}`);
    await db.delete(schema.snapshots).where(eq(schema.snapshots.id, snap.id));
    await this.notifications.notify(orgId, {
      userId: actorId,
      kind: "database.reverted",
      title: `${key} reverted to ${snap.label}`,
      link: `/dashboard/databases/${key}?tab=snapshots`,
    });
    return { key: t.key, revertedTo: snap.label, warning };
  }

  async revertBackup(orgId: string, key: string, backupId: string, actorId?: string) {
    const { t, s } = await this.getActive(orgId, key);
    if (s.engine !== "postgres") throw new ApiError(422, "VALIDATION_ERROR", "revert is postgres only");
    this.assertWritable(s);
    assertCapability(s, "createDatabase", "create databases");
    assertCapability(s, "renameDatabase", "rename databases");
    const [b] = await db
      .select()
      .from(schema.backups)
      .where(
        and(
          eq(schema.backups.id, backupId),
          eq(schema.backups.orgId, orgId),
          eq(schema.backups.serverId, s.id),
          eq(schema.backups.database, t.database),
        ),
      );
    if (!b || b.status !== "done") throw new ApiError(404, "DATABASE_NOT_FOUND", "backup not found");
    const dir = resolve(backupsDir());
    const path = resolve(dir, b.file);
    if (!/^[\w.-]+$/.test(b.file) || !path.startsWith(dir + sep) || !existsSync(path) || !statSync(path).isFile())
      throw new ApiError(404, "DATABASE_NOT_FOUND", "backup file missing");

    const conn = connOf(s);
    const eng = engineFor(s.engine);
    const tempName = DatabasesService.snapName("ndb_rs_");
    await eng.createDatabase(conn, tempName, t.dbUser);
    try {
      await runPgRestore(s, tempName, path, { user: t.dbUser, password: decrypt(t.dbPasswordEnc) });
    } catch (e) {
      await eng.dropDatabase(conn, tempName).catch(() => {});
      throw e;
    }
    try {
      const warning = await this.swapInto(s, t, tempName, `pre-revert ${b.file}`);
      await this.notifications.notify(orgId, {
        userId: actorId,
        kind: "database.reverted",
        title: `${key} reverted to backup ${b.file}`,
        link: `/dashboard/databases/${key}?tab=snapshots`,
      });
      return { key: t.key, revertedFrom: b.file, warning };
    } catch (e) {
      await eng.dropDatabase(conn, tempName).catch(() => {});
      throw e;
    }
  }

  async insights(orgId: string, key: string) {
    const { t, s } = await this.getActive(orgId, key);
    if (s.engine !== "postgres") throw new ApiError(422, "VALIDATION_ERROR", "query insights are postgres only");
    return engineFor(s.engine).queryInsights(connOf(s), t.database);
  }

  async rotate(orgId: string, key: string) {
    const [t] = await db
      .select()
      .from(schema.databases)
      .where(and(eq(schema.databases.orgId, orgId), eq(schema.databases.key, key)));
    if (!t || t.status !== "active") throw new ApiError(404, "DATABASE_NOT_FOUND", "database not found");
    const [s] = await db.select().from(schema.servers).where(eq(schema.servers.id, t.serverId));
    if (!s) throw new ApiError(500, "INTERNAL", "database server missing");
    if (s.engine === "redis") throw new ApiError(422, "FEATURE_GATED", "Redis databases use the registered server credentials");
    if (s.engine === "mongodb") {
      if (s.readOnly) throw new ApiError(403, "FORBIDDEN", "MongoDB server is registered as read-only");
      const password = newPassword();
      const dbUser = t.dbUser || `ndb_${t.nameKey}_user`;
      const created = !t.dbUser;
      if (created) await mongo.createUser(connOf(s), t.database, dbUser, password, "readwrite");
      else await mongo.setUserPassword(connOf(s), t.database, dbUser, password);
      await db.update(schema.databases).set({ dbUser, dbPasswordEnc: encrypt(password) }).where(eq(schema.databases.id, t.id));
      return {
        key: t.key,
        user: dbUser,
        password,
        host: s.host,
        port: s.port,
        database: t.database,
        authSource: t.database,
        ssl: s.ssl,
        mongoOptions: mongoOptionsFrom(s.engineOptions),
        ...(created ? { created: true } : {}),
      };
    }
    assertCapability(s, "manageRoles", "alter roles");
    const password = newPassword();
    await engineFor(s.engine).setRolePassword(connOf(s), t.dbUser, password);
    await db.update(schema.databases).set({ dbPasswordEnc: encrypt(password) }).where(eq(schema.databases.id, t.id));
    return { key: t.key, user: t.dbUser, password };
  }

  private async getActive(orgId: string, key: string) {
    const [t] = await db
      .select()
      .from(schema.databases)
      .where(and(eq(schema.databases.orgId, orgId), eq(schema.databases.key, key)));
    if (!t || t.status !== "active") throw new ApiError(404, "DATABASE_NOT_FOUND", "database not found");
    const [s] = await db.select().from(schema.servers).where(eq(schema.servers.id, t.serverId));
    if (!s) throw new ApiError(500, "INTERNAL", "database server missing");
    return { t, s };
  }

  private async getMongoDatabase(orgId: string, key: string) {
    const target = await this.getActive(orgId, key);
    if (target.s.engine !== "mongodb")
      throw new ApiError(422, "FEATURE_GATED", "document browsing is available only for MongoDB databases");
    return target;
  }

  private assertMongoWritable(server: typeof schema.servers.$inferSelect) {
    if (server.readOnly) throw new ApiError(403, "FORBIDDEN", "MongoDB server is registered as read-only");
  }

  private async getRedisDatabase(orgId: string, key: string) {
    const target = await this.getActive(orgId, key);
    if (target.s.engine !== "redis")
      throw new ApiError(422, "FEATURE_GATED", "key browsing is available only for Redis databases");
    return target;
  }

  async redisKeys(orgId: string, key: string, cursor: string, match: string, count: number) {
    const { t, s } = await this.getRedisDatabase(orgId, key);
    return redis.scanKeys(connOf(s), Number(t.database), cursor, match, count);
  }

  async redisKey(orgId: string, key: string, redisKey: string) {
    const { t, s } = await this.getRedisDatabase(orgId, key);
    return redis.readKey(connOf(s), Number(t.database), redisKey);
  }

  async updateRedisString(orgId: string, key: string, redisKey: string, value: string) {
    const { t, s } = await this.getRedisDatabase(orgId, key);
    if (s.readOnly) throw new ApiError(403, "FORBIDDEN", "Redis server is registered as read-only");
    return redis.updateStringKey(connOf(s), Number(t.database), redisKey, value);
  }

  async createRedisString(orgId: string, key: string, redisKey: string, value: string) {
    const { t, s } = await this.getRedisDatabase(orgId, key);
    if (s.readOnly) throw new ApiError(403, "FORBIDDEN", "Redis server is registered as read-only");
    return redis.createStringKey(connOf(s), Number(t.database), redisKey, value);
  }

  async renameRedisKey(orgId: string, key: string, redisKey: string, nextKey: string) {
    const { t, s } = await this.getRedisDatabase(orgId, key);
    if (s.readOnly) throw new ApiError(403, "FORBIDDEN", "Redis server is registered as read-only");
    return redis.renameKey(connOf(s), Number(t.database), redisKey, nextKey);
  }

  async redisSummary(orgId: string, key: string) {
    const { t, s } = await this.getRedisDatabase(orgId, key);
    return redis.databaseSummary(connOf(s), Number(t.database));
  }

  async redisCommand(orgId: string, key: string, args: string[]) {
    const { t, s } = await this.getRedisDatabase(orgId, key);
    if (s.readOnly && redisCommandPolicy(args, Number(t.database)).writes)
      throw new ApiError(403, "FORBIDDEN", "Redis server is registered as read-only");
    return redis.executeCommand(connOf(s), Number(t.database), args);
  }

  async mongoCollections(orgId: string, key: string) {
    const { t, s } = await this.getMongoDatabase(orgId, key);
    return mongo.listCollections(connOf(s), t.database);
  }

  async mongoDatabaseStats(orgId: string, key: string) {
    const { t, s } = await this.getMongoDatabase(orgId, key);
    return mongo.databaseStats(connOf(s), t.database);
  }

  async mongoCreateCollection(orgId: string, key: string, name: string) {
    const { t, s } = await this.getMongoDatabase(orgId, key);
    this.assertMongoWritable(s);
    return mongo.createCollection(connOf(s), t.database, name);
  }

  async mongoRenameCollection(orgId: string, key: string, name: string, nextName: string) {
    const { t, s } = await this.getMongoDatabase(orgId, key);
    this.assertMongoWritable(s);
    return mongo.renameCollection(connOf(s), t.database, name, nextName);
  }

  async mongoDropCollection(orgId: string, key: string, name: string) {
    const { t, s } = await this.getMongoDatabase(orgId, key);
    this.assertMongoWritable(s);
    return mongo.dropCollection(connOf(s), t.database, name);
  }

  async mongoCollectionStats(orgId: string, key: string, collection: string) {
    const { t, s } = await this.getMongoDatabase(orgId, key);
    return mongo.collectionStats(connOf(s), t.database, collection);
  }

  async mongoIndexes(orgId: string, key: string, collection: string) {
    const { t, s } = await this.getMongoDatabase(orgId, key);
    return mongo.listIndexes(connOf(s), t.database, collection);
  }

  async mongoCreateIndex(orgId: string, key: string, input: MongoCreateIndexInput) {
    const { t, s } = await this.getMongoDatabase(orgId, key);
    this.assertMongoWritable(s);
    return mongo.createIndex(connOf(s), t.database, input);
  }

  async mongoDropIndex(orgId: string, key: string, collection: string, name: string) {
    const { t, s } = await this.getMongoDatabase(orgId, key);
    this.assertMongoWritable(s);
    return mongo.dropIndex(connOf(s), t.database, collection, name);
  }

  async mongoDocuments(
    orgId: string,
    key: string,
    collection: string,
    options: { limit?: number; offset?: number; filter?: string },
  ) {
    const { t, s } = await this.getMongoDatabase(orgId, key);
    return mongo.listDocuments(connOf(s), t.database, collection, options);
  }

  async mongoInsertDocument(orgId: string, key: string, collection: string, document: string) {
    const { t, s } = await this.getMongoDatabase(orgId, key);
    this.assertMongoWritable(s);
    return mongo.insertDocument(connOf(s), t.database, collection, document);
  }

  async mongoReplaceDocument(orgId: string, key: string, collection: string, id: string, document: string) {
    const { t, s } = await this.getMongoDatabase(orgId, key);
    this.assertMongoWritable(s);
    return mongo.replaceDocument(connOf(s), t.database, collection, id, document);
  }

  async mongoDeleteDocument(orgId: string, key: string, collection: string, id: string) {
    const { t, s } = await this.getMongoDatabase(orgId, key);
    this.assertMongoWritable(s);
    return mongo.deleteDocument(connOf(s), t.database, collection, id);
  }

  async listUsers(orgId: string, key: string) {
    const { t } = await this.getActive(orgId, key);
    const rows = await db
      .select()
      .from(schema.databaseUsers)
      .where(eq(schema.databaseUsers.databaseId, t.id));
    return rows.map((u) => ({ id: u.id, name: u.name, level: u.level, createdAt: u.createdAt }));
  }

  async createUser(orgId: string, key: string, name: string, level: string) {
    const { t, s } = await this.getActive(orgId, key);
    if (s.engine === "mongodb" && s.readOnly) throw new ApiError(403, "FORBIDDEN", "MongoDB server is registered as read-only");
    const uk = nameKey(name);
    if (!uk) throw new ApiError(422, "VALIDATION_ERROR", "invalid user name");
    if (s.engine === "mongodb" && (!IDENT_RE.test(name) || uk.length > 24))
      throw new ApiError(422, "VALIDATION_ERROR", "MongoDB usernames must be lowercase letters, numbers, or underscores (maximum 24 characters)");
    if (!["read", "readwrite", "all"].includes(level))
      throw new ApiError(422, "VALIDATION_ERROR", "level must be read, readwrite, or all");
    const role = `ndb_${t.nameKey}_u_${uk}`;
    const dup = await db.query.databaseUsers.findFirst({
      where: and(eq(schema.databaseUsers.databaseId, t.id), eq(schema.databaseUsers.name, role)),
    });
    if (dup) throw new ApiError(409, "DATABASE_EXISTS", "a user with that name already exists");
    if (s.engine !== "mongodb") assertCapability(s, "manageRoles", "create roles");
    const password = newPassword();
    const conn = connOf(s);
    try {
      if (s.engine === "mongodb") await mongo.createUser(conn, t.database, role, password, level as "read" | "readwrite" | "all");
      else await engineFor(s.engine).createRole(conn, role, password);
    } catch (e) {
      if (s.engine !== "mongodb" && e instanceof ApiError && e.code === "ROLE_EXISTS") {
        await engineFor(s.engine).setRolePassword(conn, role, password);
      } else throw e;
    }
    if (s.engine !== "mongodb") {
      await engineFor(s.engine).grantConnect(conn, t.database, role);
      await engineFor(s.engine).grantTablePrivileges(conn, t.database, role, level as "read" | "readwrite" | "all");
    }
    const id = randomUUID();
    await db.insert(schema.databaseUsers).values({
      id,
      orgId,
      databaseId: t.id,
      name: role,
      level,
      passwordEnc: encrypt(password),
      createdAt: new Date(),
    });
    return {
      id,
      user: role,
      password,
      host: s.host,
      port: s.port,
      database: t.database,
      ...(s.engine === "mongodb" ? { authSource: t.database, mongoOptions: mongoOptionsFrom(s.engineOptions) } : {}),
      ssl: s.ssl,
    };
  }

  async setUserLevel(orgId: string, key: string, userId: string, level: string) {
    if (!["read", "readwrite", "all"].includes(level))
      throw new ApiError(422, "VALIDATION_ERROR", "level must be read, readwrite, or all");
    const { t, s } = await this.getActive(orgId, key);
    const [u] = await db
      .select()
      .from(schema.databaseUsers)
      .where(and(eq(schema.databaseUsers.id, userId), eq(schema.databaseUsers.databaseId, t.id)));
    if (!u) throw new ApiError(404, "DATABASE_NOT_FOUND", "user not found");
    const conn = connOf(s);
    if (s.engine === "mongodb" && s.readOnly) throw new ApiError(403, "FORBIDDEN", "MongoDB server is registered as read-only");
    if (s.engine === "mongodb") await mongo.setUserRoles(conn, t.database, u.name, level as "read" | "readwrite" | "all");
    else {
      await engineFor(s.engine).revokeDbPrivileges(conn, t.database, u.name);
      await engineFor(s.engine).grantConnect(conn, t.database, u.name);
      await engineFor(s.engine).grantTablePrivileges(conn, t.database, u.name, level as "read" | "readwrite" | "all");
    }
    await db.update(schema.databaseUsers).set({ level }).where(eq(schema.databaseUsers.id, u.id));
    return { id: u.id, name: u.name, level };
  }

  async deleteUser(orgId: string, key: string, userId: string) {
    const { t, s } = await this.getActive(orgId, key);
    const [u] = await db
      .select()
      .from(schema.databaseUsers)
      .where(and(eq(schema.databaseUsers.id, userId), eq(schema.databaseUsers.databaseId, t.id)));
    if (!u) throw new ApiError(404, "DATABASE_NOT_FOUND", "user not found");
    if (s.engine !== "mongodb") assertCapability(s, "manageRoles", "drop roles");
    if (s.engine === "mongodb" && s.readOnly) throw new ApiError(403, "FORBIDDEN", "MongoDB server is registered as read-only");
    if (s.engine === "mongodb") await mongo.dropUser(connOf(s), t.database, u.name);
    else await engineFor(s.engine).dropRole(connOf(s), u.name).catch(() => {});
    await db.delete(schema.databaseUsers).where(eq(schema.databaseUsers.id, u.id));
  }

  async revealUser(orgId: string, key: string, userId: string) {
    const { t, s } = await this.getActive(orgId, key);
    const [u] = await db
      .select()
      .from(schema.databaseUsers)
      .where(and(eq(schema.databaseUsers.id, userId), eq(schema.databaseUsers.databaseId, t.id)));
    if (!u) throw new ApiError(404, "DATABASE_NOT_FOUND", "user not found");
    return {
      user: u.name,
      password: decrypt(u.passwordEnc),
      ...(s.engine === "mongodb" ? {
        host: s.host,
        port: s.port,
        database: t.database,
        authSource: t.database,
        mongoOptions: mongoOptionsFrom(s.engineOptions),
        ssl: s.ssl,
      } : {}),
    };
  }

  async rotateUser(orgId: string, key: string, userId: string) {
    const { t, s } = await this.getActive(orgId, key);
    const [u] = await db
      .select()
      .from(schema.databaseUsers)
      .where(and(eq(schema.databaseUsers.id, userId), eq(schema.databaseUsers.databaseId, t.id)));
    if (!u) throw new ApiError(404, "DATABASE_NOT_FOUND", "user not found");
    if (s.engine !== "mongodb") assertCapability(s, "manageRoles", "alter roles");
    if (s.engine === "mongodb" && s.readOnly) throw new ApiError(403, "FORBIDDEN", "MongoDB server is registered as read-only");
    const password = newPassword();
    if (s.engine === "mongodb") await mongo.setUserPassword(connOf(s), t.database, u.name, password);
    else await engineFor(s.engine).setRolePassword(connOf(s), u.name, password);
    await db.update(schema.databaseUsers).set({ passwordEnc: encrypt(password) }).where(eq(schema.databaseUsers.id, u.id));
    return {
      user: u.name,
      password,
      host: s.host,
      port: s.port,
      database: t.database,
      ...(s.engine === "mongodb" ? { authSource: t.database, mongoOptions: mongoOptionsFrom(s.engineOptions) } : {}),
      ssl: s.ssl,
    };
  }

  private async getDbUser(orgId: string, key: string, userId: string) {
    const { t, s } = await this.getActive(orgId, key);
    const [u] = await db
      .select()
      .from(schema.databaseUsers)
      .where(and(eq(schema.databaseUsers.id, userId), eq(schema.databaseUsers.databaseId, t.id)));
    if (!u) throw new ApiError(404, "DATABASE_NOT_FOUND", "user not found");
    return { t, s, u };
  }

  async getUserGrants(orgId: string, key: string, userId: string) {
    const { t, s, u } = await this.getDbUser(orgId, key, userId);
    const grants = await engineFor(s.engine).tableGrants(connOf(s), t.database);
    return {
      user: u.name,
      tables: grants
        .filter((g) => g.role === u.name)
        .map((g) => ({ schema: g.schema, table: g.table, privileges: g.privileges })),
    };
  }

  async setUserGrants(
    orgId: string,
    key: string,
    userId: string,
    input: { schema?: unknown; table?: unknown; privileges?: unknown },
  ) {
    const { t, s, u } = await this.getDbUser(orgId, key, userId);
    if (s.readOnly) throw new ApiError(403, "FORBIDDEN", "server is read-only");
    const sch = String(input.schema ?? "public");
    const table = String(input.table ?? "");
    if (!IDENT_RE.test(sch) || !IDENT_RE.test(table))
      throw new ApiError(422, "VALIDATION_ERROR", "invalid schema or table name");
    const privs = [...new Set((Array.isArray(input.privileges) ? input.privileges : []).map((p) => String(p).toUpperCase()))];
    for (const p of privs)
      if (!["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE"].includes(p))
        throw new ApiError(422, "VALIDATION_ERROR", `invalid privilege "${p}"`);
    const conn = connOf(s);
    await engineFor(s.engine).revokeTablePrivs(conn, t.database, sch, table, u.name);
    if (privs.length) await engineFor(s.engine).grantTablePrivs(conn, t.database, sch, table, u.name, privs);
    return { user: u.name, schema: sch, table, privileges: privs };
  }
}
