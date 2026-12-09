import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { unlink } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { and, desc, eq, inArray, isNull, ne, notInArray, or } from "drizzle-orm";
import { ApiError, assertCapability, parseCapabilities, type createServerSchema } from "@nagadb/shared";
import type { z } from "zod";
import { db, schema } from "../../registry/db.js";
import { decrypt, encrypt, newPassword } from "../../common/crypto.js";
import { engineFor } from "../../engine/index.js";
import { mongoOptionsFrom } from "../../engine/connection-options.js";
import { isHiddenPostgresDatabase } from "../../engine/database-visibility.js";
import * as redis from "../../engine/redis.js";
import { managedSqlRole, unmanagedSqlRole } from "./sql-roles.js";
import { backupsDir } from "../databases/dump.js";
import { NotificationsService } from "../notifications/notifications.service.js";

type CreateServer = z.infer<typeof createServerSchema>;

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

const pub = (s: typeof schema.servers.$inferSelect) => ({
  id: s.id,
  name: s.name,
  engine: s.engine,
  host: s.host,
  port: s.port,
  ssl: s.ssl,
  isDefault: s.isDefault,
  provider: s.provider,
  region: s.region,
  size: s.size,
  status: s.status,
  readOnly: s.readOnly,
  env: s.env,
  capabilities: parseCapabilities(s.capabilities),
  lastSeenAt: s.lastSeenAt,
  createdAt: s.createdAt,
});

const READONLY_SQL_RE = /^(select|with|explain|show)\b/i;

function assertReadOnlySql(sql: string) {
  let t = sql.trimStart();
  for (;;) {
    if (t.startsWith("--")) {
      const nl = t.indexOf("\n");
      if (nl === -1) {
        t = "";
        break;
      }
      t = t.slice(nl + 1).trimStart();
    } else if (t.startsWith("/*")) {
      const end = t.indexOf("*/");
      if (end === -1) {
        t = "";
        break;
      }
      t = t.slice(end + 2).trimStart();
    } else break;
  }
  const body = t.replace(/;+\s*$/, "");
  if (!READONLY_SQL_RE.test(body) || body.includes(";"))
    throw new ApiError(403, "FORBIDDEN", "server is read-only");
}

function assertWritable(s: { readOnly: boolean }) {
  if (s.readOnly) throw new ApiError(403, "FORBIDDEN", "server is read-only");
}

type CsvField = { v: string; q: boolean };

function parseCsv(text: string): CsvField[][] {
  const rows: CsvField[][] = [];
  let row: CsvField[] = [];
  let v = "";
  let q = false;
  let inQ = false;
  const push = () => {
    row.push({ v, q });
    v = "";
    q = false;
  };
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          v += '"';
          i += 2;
          continue;
        }
        inQ = false;
        i++;
        continue;
      }
      v += ch;
      i++;
      continue;
    }
    if (ch === '"' && v === "") {
      inQ = true;
      q = true;
      i++;
      continue;
    }
    if (ch === ",") {
      push();
      i++;
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      i++;
      push();
      rows.push(row);
      row = [];
      continue;
    }
    v += ch;
    i++;
  }
  if (v !== "" || q || row.length) {
    push();
    rows.push(row);
  }
  return rows;
}

@Injectable()
export class ServersService {
  constructor(private notifications: NotificationsService) {}

  async get(orgId: string, id: string) {
    const [s] = await db
      .select()
      .from(schema.servers)
      .where(and(eq(schema.servers.id, id), eq(schema.servers.orgId, orgId)));
    if (!s) throw new ApiError(404, "VALIDATION_ERROR", "server not found");
    return s;
  }

  async list(orgId: string) {
    const rows = await db.select().from(schema.servers).where(eq(schema.servers.orgId, orgId));
    const counts = await db.select().from(schema.databases).where(eq(schema.databases.orgId, orgId));
    return rows.map((s) => ({
      ...pub(s),
      databaseCount: counts.filter((t) => t.serverId === s.id && t.status !== "deprovisioned").length,
    }));
  }

  async create(orgId: string, input: CreateServer) {
    const conn = {
      host: input.host,
      port: input.port,
      adminUser: input.adminUser,
      adminPassword: input.adminPassword,
      ssl: input.ssl,
      mongoOptions: input.mongoOptions,
    };
    const test = await engineFor(input.engine).testConnection(conn); // throws mapped errors

    if (input.isDefault)
      await db.update(schema.servers).set({ isDefault: false }).where(eq(schema.servers.orgId, orgId));

    const [s] = await db
      .insert(schema.servers)
      .values({
        id: randomUUID(),
        orgId,
        name: input.name,
        engine: input.engine,
        host: input.host,
        port: input.port,
        adminUser: input.adminUser,
        adminPasswordEnc: encrypt(input.adminPassword),
        ssl: input.ssl,
        engineOptions: input.mongoOptions ? JSON.stringify(input.mongoOptions) : null,
        isDefault: input.isDefault,
        provider: input.provider,
        region: input.region,
        size: input.size,
        capabilities: test.capabilities ? JSON.stringify(test.capabilities) : null,
        status: "ok",
        lastSeenAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning();
    return pub(s);
  }

  async update(orgId: string, id: string, input: Partial<CreateServer>, flags: { readOnly?: boolean; env?: string | null } = {}) {
    const s = await this.get(orgId, id);
    const credsChanged = input.host || input.port || input.adminUser || input.adminPassword || input.mongoOptions;
    let status = s.status;
    let lastSeenAt = s.lastSeenAt;

    let capabilities = s.capabilities;
    if (credsChanged) {
      const conn = {
        host: input.host ?? s.host,
        port: input.port ?? s.port,
        adminUser: input.adminUser ?? s.adminUser,
        adminPassword: input.adminPassword ?? decrypt(s.adminPasswordEnc),
        ssl: input.ssl ?? s.ssl,
        mongoOptions: input.mongoOptions ?? mongoOptionsFrom(s.engineOptions),
      };
      const probe = await engineFor(s.engine).testConnection(conn);
      capabilities = probe.capabilities ? JSON.stringify(probe.capabilities) : null;
      status = "ok";
      lastSeenAt = new Date();
    }

    if (input.isDefault)
      await db.update(schema.servers).set({ isDefault: false }).where(eq(schema.servers.orgId, orgId));

    const [row] = await db
      .update(schema.servers)
      .set({
        name: input.name ?? s.name,
        host: input.host ?? s.host,
        port: input.port ?? s.port,
        adminUser: input.adminUser ?? s.adminUser,
        adminPasswordEnc: input.adminPassword ? encrypt(input.adminPassword) : s.adminPasswordEnc,
        ssl: input.ssl ?? s.ssl,
        engineOptions: input.mongoOptions ? JSON.stringify(input.mongoOptions) : s.engineOptions,
        isDefault: input.isDefault ?? s.isDefault,
        provider: input.provider ?? s.provider,
        region: input.region ?? s.region,
        size: input.size ?? s.size,
        readOnly: flags.readOnly ?? s.readOnly,
        env: flags.env !== undefined ? flags.env : s.env,
        capabilities,
        status,
        lastSeenAt,
        updatedAt: new Date(),
      })
      .where(eq(schema.servers.id, id))
      .returning();
    return pub(row);
  }

  async remove(orgId: string, id: string) {
    const s = await this.get(orgId, id);
    const live = await db
      .select()
      .from(schema.databases)
      .where(and(eq(schema.databases.serverId, id), ne(schema.databases.status, "deprovisioned")));
    if (live.length)
      throw new ApiError(
        409,
        "SERVER_IN_USE",
        `server has non-deprovisioned databases: ${live
          .slice(0, 5)
          .map((t) => (t.parentId ? `${t.key} (branch)` : t.key))
          .join(", ")}${live.length > 5 ? ` +${live.length - 5} more` : ""}`,
      );

    const dir = resolve(backupsDir());
    const backupRows = await db.select().from(schema.backups).where(eq(schema.backups.serverId, id));
    for (const b of backupRows) {
      const p = resolve(dir, b.file);
      if (/^[\w.-]+$/.test(b.file) && p.startsWith(dir + sep)) await unlink(p).catch(() => {});
    }
    const dbIds = (await db.select({ id: schema.databases.id }).from(schema.databases).where(eq(schema.databases.serverId, id))).map((r) => r.id);
    if (dbIds.length) await db.delete(schema.databaseUsers).where(inArray(schema.databaseUsers.databaseId, dbIds));
    await db.delete(schema.databases).where(eq(schema.databases.serverId, id));
    await db.delete(schema.snapshots).where(eq(schema.snapshots.serverId, id));
    await db.delete(schema.backups).where(eq(schema.backups.serverId, id));
    await db.delete(schema.jobs).where(eq(schema.jobs.serverId, id));
    await db.delete(schema.importJobs).where(eq(schema.importJobs.serverId, id));
    await db.delete(schema.sqlHistory).where(eq(schema.sqlHistory.serverId, id));
    await db.delete(schema.savedQueries).where(eq(schema.savedQueries.serverId, id));
    await db.delete(schema.serverMetrics).where(eq(schema.serverMetrics.serverId, id));
    await db.delete(schema.dbMetrics).where(eq(schema.dbMetrics.serverId, id));
    await db.delete(schema.servers).where(eq(schema.servers.id, s.id));
  }

  async test(orgId: string, id: string) {
    const s = await this.get(orgId, id);
    try {
      const r = await engineFor(s.engine).testConnection(connOf(s));
      await db
        .update(schema.servers)
        .set({
          status: "ok",
          lastSeenAt: new Date(),
          capabilities: r.capabilities ? JSON.stringify(r.capabilities) : null,
        })
        .where(eq(schema.servers.id, id));
      return r;
    } catch (e) {
      await db.update(schema.servers).set({ status: "unreachable" }).where(eq(schema.servers.id, id));
      if (s.status !== "unreachable")
        await this.notifications.notify(orgId, {
          kind: "server.unreachable",
          title: `Server ${s.name} is unreachable`,
          body: e instanceof ApiError ? e.message : "connection failed",
          link: `/dashboard/servers/${id}`,
        });
      if (e instanceof ApiError) return { ok: false as const, code: e.code };
      throw e;
    }
  }

  async databases(orgId: string, id: string) {
    const s = await this.get(orgId, id);
    const dbs = await engineFor(s.engine).listDatabases(connOf(s));
    const ts = await db.select().from(schema.databases).where(eq(schema.databases.serverId, id));
    return dbs
      .filter((d) => s.engine !== "postgres" || !isHiddenPostgresDatabase(d.name))
      .map((d) => ({ ...d, databaseKey: ts.find((t) => t.database === d.name)?.key ?? null }));
  }

  async users(orgId: string, id: string) {
    const s = await this.get(orgId, id);
    const roles = await engineFor(s.engine).listRoles(connOf(s));
    const ts = await db.select().from(schema.databases).where(eq(schema.databases.serverId, id));
    return roles.map((r) => ({ ...r, databaseKey: ts.find((t) => t.dbUser === r.name)?.key ?? null }));
  }

  async orphans(orgId: string, id: string) {
    const s = await this.get(orgId, id);
    const [dbs, roles, ts] = await Promise.all([
      engineFor(s.engine).listDatabases(connOf(s)),
      engineFor(s.engine).listRoles(connOf(s)),
      db.select().from(schema.databases).where(eq(schema.databases.serverId, id)),
    ]);
    const knownDbs = new Set(ts.map((t) => t.database));
    const snaps = await db.select({ n: schema.snapshots.physicalName }).from(schema.snapshots).where(eq(schema.snapshots.serverId, id));
    for (const snap of snaps) knownDbs.add(snap.n);
    const knownRoles = new Set(ts.map((t) => t.dbUser));
    const internal = (n: string) => n.startsWith("ndb_snap_") || n.startsWith("ndb_rb_") || n.startsWith("ndb_rs_");
    return {
      databases: dbs.filter((d) => d.name.startsWith("ndb_") && !knownDbs.has(d.name) && !internal(d.name)).map((d) => d.name),
      roles: roles.filter((r) => r.name.startsWith("ndb_") && !knownRoles.has(r.name)).map((r) => r.name),
    };
  }

  async createDatabase(orgId: string, id: string, name: string, ownerUser?: string) {
    const s = await this.get(orgId, id);
    assertWritable(s);
    assertCapability(s, "createDatabase", "create databases");
    await engineFor(s.engine).createDatabase(connOf(s), name, ownerUser);
    return { name };
  }

  async dropDatabase(orgId: string, id: string, name: string) {
    const s = await this.get(orgId, id);
    assertWritable(s);
    assertCapability(s, "dropDatabase", "drop databases");
    await engineFor(s.engine).dropDatabase(connOf(s), name);
  }

  async createDbUser(orgId: string, id: string, name: string, password: string, dbs: { name: string; privileges: "read" | "readwrite" | "all" }[]) {
    const s = await this.get(orgId, id);
    assertWritable(s);
    assertCapability(s, "manageRoles", "create roles");
    const conn = connOf(s);
    await engineFor(s.engine).createRole(conn, name, password);
    for (const d of dbs) await engineFor(s.engine).grantTablePrivileges(conn, d.name, name, d.privileges);
  }

  async rotateDbUser(orgId: string, id: string, name: string) {
    const s = await this.get(orgId, id);
    assertWritable(s);
    assertCapability(s, "manageRoles", "alter roles");
    const password = newPassword();
    await engineFor(s.engine).setRolePassword(connOf(s), name, password);
    return { name, password };
  }

  async info(orgId: string, id: string) {
    const s = await this.get(orgId, id);
    return engineFor(s.engine).serverInfo(connOf(s));
  }

  async redisKeys(orgId: string, id: string, database: number, cursor: string, match: string, count: number) {
    const s = await this.get(orgId, id);
    if (s.engine !== "redis") throw new ApiError(422, "FEATURE_GATED", "key browsing is only available for Redis servers");
    return (engineFor(s.engine) as any).scanKeys(connOf(s), database, cursor, match, count);
  }

  async redisDatabaseCatalog(orgId: string, id: string) {
    const s = await this.get(orgId, id);
    if (s.engine !== "redis") throw new ApiError(422, "FEATURE_GATED", "logical database inventory is only available for Redis servers");
    return redis.databaseCatalog(connOf(s));
  }

  async redisKey(orgId: string, id: string, database: number, key: string) {
    const s = await this.get(orgId, id);
    if (s.engine !== "redis") throw new ApiError(422, "FEATURE_GATED", "key inspection is only available for Redis servers");
    return (engineFor(s.engine) as any).readKey(connOf(s), database, key);
  }

  async tables(orgId: string, id: string, dbName: string) {
    const s = await this.get(orgId, id);
    return engineFor(s.engine).listTables(connOf(s), dbName);
  }

  async schemas(orgId: string, id: string, dbName: string) {
    const s = await this.get(orgId, id);
    return engineFor(s.engine).listSchemas(connOf(s), dbName);
  }

  async createSchema(orgId: string, id: string, dbName: string, name: string) {
    const s = await this.get(orgId, id);
    assertWritable(s);
    await engineFor(s.engine).createSchema(connOf(s), dbName, name);
    const managed = await db.query.databases.findFirst({
      where: and(
        eq(schema.databases.orgId, orgId),
        eq(schema.databases.serverId, id),
        eq(schema.databases.database, dbName),
      ),
    });
    if (managed?.dbUser)
      await engineFor(s.engine).alterSchemaOwner(connOf(s), dbName, name, managed.dbUser);
  }

  async dropSchema(orgId: string, id: string, dbName: string, name: string) {
    const s = await this.get(orgId, id);
    assertWritable(s);
    await engineFor(s.engine).dropSchema(connOf(s), dbName, name);
  }

  async activity(orgId: string, id: string) {
    const s = await this.get(orgId, id);
    return engineFor(s.engine).listActivity(connOf(s));
  }

  async terminate(orgId: string, id: string, pid: number) {
    const s = await this.get(orgId, id);
    assertWritable(s);
    assertCapability(s, "terminateBackends", "terminate connections");
    return engineFor(s.engine).terminateBackend(connOf(s), pid);
  }

  async vacuum(orgId: string, id: string, dbName: string, table?: string) {
    const s = await this.get(orgId, id);
    assertWritable(s);
    await engineFor(s.engine).vacuumAnalyze(connOf(s), dbName, table);
  }

  async extensions(orgId: string, id: string, dbName: string) {
    const s = await this.get(orgId, id);
    return engineFor(s.engine).listExtensions(connOf(s), dbName);
  }

  async createExtension(orgId: string, id: string, dbName: string, ext: string) {
    const s = await this.get(orgId, id);
    assertWritable(s);
    await engineFor(s.engine).createExtension(connOf(s), dbName, ext);
  }

  async dropExtension(orgId: string, id: string, dbName: string, ext: string) {
    const s = await this.get(orgId, id);
    assertWritable(s);
    await engineFor(s.engine).dropExtension(connOf(s), dbName, ext);
  }

  async allExtensions(orgId: string, id: string) {
    const s = await this.get(orgId, id);
    return engineFor(s.engine).availableExtensions(connOf(s));
  }

  async listObjects(orgId: string, id: string, dbName: string) {
    const s = await this.get(orgId, id);
    return engineFor(s.engine).listObjects(connOf(s), dbName);
  }

  async createTable(
    orgId: string,
    id: string,
    dbName: string,
    input: { schema: string; name: string; columns: { name: string; type: string; notNull?: boolean; pk?: boolean }[] },
  ) {
    const s = await this.get(orgId, id);
    assertWritable(s);
    const managed = await db.query.databases.findFirst({
      where: and(
        eq(schema.databases.orgId, orgId),
        eq(schema.databases.serverId, id),
        eq(schema.databases.database, dbName),
      ),
    });
    await engineFor(s.engine).createTable(
      connOf(s),
      dbName,
      input.schema || "public",
      input.name,
      input.columns ?? [],
      managed?.dbUser || undefined,
    );
  }

  async describeTable(orgId: string, id: string, dbName: string, table: string) {
    const s = await this.get(orgId, id);
    const [schema, ...rest] = table.split(".");
    const tbl = rest.length ? rest.join(".") : "public";
    const sch = rest.length ? schema : "public";
    return engineFor(s.engine).describeTable(connOf(s), dbName, sch, rest.length ? tbl : schema);
  }

  async tableRows(
    orgId: string,
    id: string,
    dbName: string,
    table: string,
    opts: { limit?: number; offset?: number; sort?: string; dir?: "asc" | "desc"; filters?: any[]; includeTotal?: boolean },
  ) {
    const s = await this.get(orgId, id);
    const [schema, ...rest] = table.split(".");
    const sch = rest.length ? schema : "public";
    const tbl = rest.length ? rest.join(".") : schema;
    return engineFor(s.engine).listRows(connOf(s), dbName, sch, tbl, opts);
  }

  async updateRows(orgId: string, id: string, dbName: string, table: string, edits: { where: Record<string, unknown>; set: Record<string, unknown> }[]) {
    const s = await this.get(orgId, id);
    assertWritable(s);
    const [schema, ...rest] = table.split(".");
    const sch = rest.length ? schema : "public";
    const tbl = rest.length ? rest.join(".") : schema;
    return engineFor(s.engine).updateRows(connOf(s), dbName, sch, tbl, edits);
  }

  async insertRows(orgId: string, id: string, dbName: string, table: string, rows: Record<string, unknown>[]) {
    const s = await this.get(orgId, id);
    assertWritable(s);
    const [schema, ...rest] = table.split(".");
    const sch = rest.length ? schema : "public";
    const tbl = rest.length ? rest.join(".") : schema;
    return engineFor(s.engine).insertRows(connOf(s), dbName, sch, tbl, rows);
  }

  async importCsv(orgId: string, id: string, dbName: string, table: string, data: string) {
    const s = await this.get(orgId, id);
    assertWritable(s);
    const [schema, ...rest] = table.split(".");
    const sch = rest.length ? schema : "public";
    const tbl = rest.length ? rest.join(".") : schema;
    const eng = engineFor(s.engine);
    const conn = connOf(s);

    const parsed = parseCsv(data).filter((r) => !(r.length === 1 && !r[0].q && r[0].v === ""));
    if (!parsed.length) throw new ApiError(422, "VALIDATION_ERROR", "csv is empty");
    const header = parsed[0].map((f) => f.v.trim());
    if (header.some((h) => !h)) throw new ApiError(422, "VALIDATION_ERROR", "csv header has empty column names");
    if (new Set(header).size !== header.length)
      throw new ApiError(422, "VALIDATION_ERROR", "csv header has duplicate columns");
    const valid = new Set(await eng.tableColumns(conn, dbName, sch, tbl));
    if (!valid.size) throw new ApiError(404, "VALIDATION_ERROR", "table not found");
    for (const h of header)
      if (!valid.has(h)) throw new ApiError(422, "VALIDATION_ERROR", `unknown column "${h}"`);

    const dataRows = parsed.slice(1);
    if (dataRows.length > 10_000) throw new ApiError(422, "VALIDATION_ERROR", "csv exceeds 10000 rows");
    const rows = dataRows.map((r, i) => {
      if (r.length !== header.length)
        throw new ApiError(422, "VALIDATION_ERROR", `row ${i + 2} has ${r.length} fields, expected ${header.length}`);
      return Object.fromEntries(header.map((h, j) => [h, !r[j].q && r[j].v === "" ? null : r[j].v]));
    });

    let inserted = 0;
    for (let i = 0; i < rows.length; i += 500)
      inserted += (await eng.insertRows(conn, dbName, sch, tbl, rows.slice(i, i + 500))).inserted;
    return { inserted };
  }

  async schemaMap(orgId: string, id: string, dbName: string) {
    const s = await this.get(orgId, id);
    const cols = await engineFor(s.engine).listColumns(connOf(s), dbName);
    const map: Record<string, string[]> = {};
    for (const c of cols) (map[`${c.schema}.${c.table}`] ??= []).push(c.name);
    return map;
  }

  async deleteRows(orgId: string, id: string, dbName: string, table: string, wheres: Record<string, unknown>[]) {
    const s = await this.get(orgId, id);
    assertWritable(s);
    const [schema, ...rest] = table.split(".");
    const sch = rest.length ? schema : "public";
    const tbl = rest.length ? rest.join(".") : schema;
    return engineFor(s.engine).deleteRows(connOf(s), dbName, sch, tbl, wheres);
  }

  async sqlRoles(orgId: string, id: string, dbName: string) {
    const s = await this.get(orgId, id);
    const managed = await db.query.databases.findFirst({
      where: and(
        eq(schema.databases.orgId, orgId),
        eq(schema.databases.serverId, id),
        eq(schema.databases.database, dbName),
        eq(schema.databases.status, "active"),
      ),
    });
    if (!managed) return [{ name: s.adminUser, label: `${s.adminUser} · server admin`, level: "admin", isDefault: true }];

    const users = await db
      .select({ name: schema.databaseUsers.name, level: schema.databaseUsers.level })
      .from(schema.databaseUsers)
      .where(and(eq(schema.databaseUsers.databaseId, managed.id), ne(schema.databaseUsers.name, managed.dbUser)));
    return [
      { name: managed.dbUser, label: `${managed.dbUser} · owner`, level: "owner", isDefault: true },
      ...users.map((user) => ({
        name: user.name,
        label: `${user.name} · ${user.level}`,
        level: user.level,
        isDefault: false,
      })),
    ];
  }

  async runSql(orgId: string, id: string, dbName: string, sql: string, actor?: string, requestedRole?: string) {
    const s = await this.get(orgId, id);
    if (s.readOnly) assertReadOnlySql(sql);
    const rec = {
      id: randomUUID(),
      orgId,
      serverId: id,
      database: dbName,
      sql: sql.slice(0, 10_000),
      createdAt: new Date(),
      actor,
    };
    const managed = await db.query.databases.findFirst({
      where: and(
        eq(schema.databases.orgId, orgId),
        eq(schema.databases.serverId, id),
        eq(schema.databases.database, dbName),
      ),
    });
    let runAs = s.adminUser;
    let conn = connOf(s);
    if (managed && managed.status === "active") {
      const users = await db
        .select({ name: schema.databaseUsers.name, passwordEnc: schema.databaseUsers.passwordEnc })
        .from(schema.databaseUsers)
        .where(and(eq(schema.databaseUsers.databaseId, managed.id), ne(schema.databaseUsers.name, managed.dbUser)));
      const selected = managedSqlRole(
        { name: managed.dbUser, password: decrypt(managed.dbPasswordEnc) },
        users.map((user) => ({ name: user.name, password: decrypt(user.passwordEnc) })),
        requestedRole,
      );
      runAs = selected.name;
      conn = { ...conn, adminUser: selected.name, adminPassword: selected.password };
    } else {
      const selected = unmanagedSqlRole({ name: s.adminUser, password: decrypt(s.adminPasswordEnc) }, requestedRole);
      runAs = selected.name;
      conn = { ...conn, adminUser: selected.name, adminPassword: selected.password };
    }
    try {
      const r = await engineFor(s.engine).runSql(conn, dbName, sql);
      await this.recordHistory({ ...rec, status: "ok", ms: r.ms, rowCount: r.rowCount });
      return { ...r, role: runAs };
    } catch (e) {
      await this.recordHistory({ ...rec, status: "error", error: e instanceof Error ? e.message.slice(0, 500) : "error" });
      throw e;
    }
  }

  private async recordHistory(rec: typeof schema.sqlHistory.$inferInsert) {
    await db.insert(schema.sqlHistory).values(rec);
    const keep = await db
      .select({ id: schema.sqlHistory.id })
      .from(schema.sqlHistory)
      .where(
        and(
          eq(schema.sqlHistory.orgId, rec.orgId),
          eq(schema.sqlHistory.serverId, rec.serverId),
          eq(schema.sqlHistory.database, rec.database),
        ),
      )
      .orderBy(desc(schema.sqlHistory.createdAt))
      .limit(20);
    await db
      .delete(schema.sqlHistory)
      .where(
        and(
          eq(schema.sqlHistory.orgId, rec.orgId),
          eq(schema.sqlHistory.serverId, rec.serverId),
          eq(schema.sqlHistory.database, rec.database),
          notInArray(schema.sqlHistory.id, keep.map((k) => k.id)),
        ),
      );
  }

  async sqlHistory(orgId: string, id: string, dbName?: string) {
    await this.get(orgId, id);
    return db
      .select()
      .from(schema.sqlHistory)
      .where(
        and(
          eq(schema.sqlHistory.orgId, orgId),
          eq(schema.sqlHistory.serverId, id),
          ...(dbName ? [eq(schema.sqlHistory.database, dbName)] : []),
        ),
      )
      .orderBy(desc(schema.sqlHistory.createdAt))
      .limit(100);
  }

  async savedQueries(orgId: string, id: string) {
    await this.get(orgId, id);
    return db
      .select()
      .from(schema.savedQueries)
      .where(
        and(
          eq(schema.savedQueries.orgId, orgId),
          or(eq(schema.savedQueries.serverId, id), isNull(schema.savedQueries.serverId)),
        ),
      )
      .orderBy(desc(schema.savedQueries.createdAt))
      .limit(200);
  }

  async saveQuery(orgId: string, id: string, input: { name: string; sql: string; database?: string }) {
    await this.get(orgId, id);
    const [q] = await db
      .insert(schema.savedQueries)
      .values({
        id: randomUUID(),
        orgId,
        serverId: id,
        database: input.database ?? null,
        name: input.name,
        sql: input.sql,
        createdAt: new Date(),
      })
      .returning();
    return q;
  }

  async deleteSavedQuery(orgId: string, id: string, qid: string) {
    await this.get(orgId, id);
    const [q] = await db
      .delete(schema.savedQueries)
      .where(
        and(
          eq(schema.savedQueries.id, qid),
          eq(schema.savedQueries.orgId, orgId),
          or(eq(schema.savedQueries.serverId, id), isNull(schema.savedQueries.serverId)),
        ),
      )
      .returning();
    if (!q) throw new ApiError(404, "VALIDATION_ERROR", "saved query not found");
    return q;
  }

  async ops(orgId: string, id: string) {
    const s = await this.get(orgId, id);
    return engineFor(s.engine).opCatalog();
  }

  async runOp(orgId: string, id: string, opId: string, database: string | undefined, args?: Record<string, unknown>) {
    const s = await this.get(orgId, id);
    const eng = engineFor(s.engine);
    const danger = eng.OPS.find((o) => o.id === opId)?.danger;
    if (s.readOnly && danger && danger !== "safe") throw new ApiError(403, "FORBIDDEN", "server is read-only");
    return { result: await eng.runOp(connOf(s), database, opId, args ?? {}), danger };
  }

  async opDanger(orgId: string, id: string, opId: string) {
    const s = await this.get(orgId, id);
    return engineFor(s.engine).OPS.find((o) => o.id === opId)?.danger ?? "safe";
  }

  async dropDbUser(orgId: string, id: string, name: string) {
    const s = await this.get(orgId, id);
    assertWritable(s);
    assertCapability(s, "manageRoles", "drop roles");
    await engineFor(s.engine).dropRole(connOf(s), name);
  }

  async metrics(orgId: string, visibleServerIds?: string[]) {
    const rows = await db.select().from(schema.servers).where(eq(schema.servers.orgId, orgId));
    const visible = visibleServerIds ? rows.filter((server) => visibleServerIds.includes(server.id)) : rows;
    return Promise.all(
      visible.map(async (s) => {
        try {
          const stats = await engineFor(s.engine).serverStats(connOf(s));
          return { serverId: s.id, ...stats, status: "ok" };
        } catch {
          return { serverId: s.id, databaseCount: 0, totalSizeBytes: 0, activeConnections: 0, status: "unreachable" };
        }
      }),
    );
  }
}

