import { Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import { and, eq, isNull } from "drizzle-orm";
import { ApiError, createServerSchema, createRawDatabaseSchema, createDbUserSchema, scopeAllows } from "@nagadb/shared";
import { db, schema } from "../../registry/db.js";
import { RequireScope } from "../auth/scopes.decorator.js";
import { ServersService } from "./servers.service.js";
import { DatabasesService } from "../databases/databases.service.js";
import { MetricsService } from "./metrics.service.js";
import { PlanService } from "../plans/plan.service.js";
import { AuditService } from "../audit/audit.service.js";

@Controller("v1/servers")
export class ServersController {
  constructor(
    private servers: ServersService,
    private metrics: MetricsService,
    private plans: PlanService,
    private audit: AuditService,
    private databasesSvc: DatabasesService,
  ) {}

  private async grantCreatorAccess(req: Request, serverId: string) {
    const grant = `servers:write@server:${serverId}`;
    if (scopeAllows(req.caller!.scopes, "servers:write", { serverId })) return;
    if (req.caller!.kind === "user") {
      await db.transaction(async (tx) => {
        const [user] = await tx
          .select()
          .from(schema.users)
          .where(and(eq(schema.users.id, req.caller!.id), eq(schema.users.orgId, req.caller!.orgId), isNull(schema.users.disabledAt)));
        if (!user) throw new ApiError(403, "FORBIDDEN", "server creator account is no longer active");
        const current = user.extraScopes ? (JSON.parse(user.extraScopes) as string[]) : [];
        if (current.includes(grant)) return;
        const [updated] = await tx
          .update(schema.users)
          .set({ extraScopes: JSON.stringify([...current, grant]) })
          .where(and(
            eq(schema.users.id, user.id),
            eq(schema.users.orgId, user.orgId),
            user.extraScopes ? eq(schema.users.extraScopes, user.extraScopes) : isNull(schema.users.extraScopes),
            isNull(schema.users.disabledAt),
          ))
          .returning({ id: schema.users.id });
        if (!updated) throw new ApiError(409, "VALIDATION_ERROR", "server access changed during creation; reload and retry");
      });
      return;
    }
    await db.transaction(async (tx) => {
      const [client] = await tx
        .select()
        .from(schema.apiClients)
        .where(and(eq(schema.apiClients.id, req.caller!.id), eq(schema.apiClients.orgId, req.caller!.orgId), isNull(schema.apiClients.revokedAt)));
      if (!client) throw new ApiError(403, "FORBIDDEN", "API key was revoked during server creation");
      const current = JSON.parse(client.scopes) as string[];
      if (current.includes(grant)) return;
      const [updated] = await tx
        .update(schema.apiClients)
        .set({ scopes: JSON.stringify([...current, grant]) })
        .where(and(eq(schema.apiClients.id, client.id), eq(schema.apiClients.scopes, client.scopes), isNull(schema.apiClients.revokedAt)))
        .returning({ id: schema.apiClients.id });
      if (!updated) throw new ApiError(409, "VALIDATION_ERROR", "API key scopes changed during creation; retry");
    });
  }

  @Post()
  @RequireScope("servers:create")
  async create(@Req() req: Request, @Body() body: unknown) {
    await this.plans.assertCan(req.caller!.orgId, "servers");
    const input = createServerSchema.parse(body);
    if (input.isDefault && !scopeAllows(req.caller!.scopes, "servers:write"))
      throw new ForbiddenException({ error: "forbidden", code: "FORBIDDEN" });
    const s = await this.servers.create(req.caller!.orgId, input);
    await this.grantCreatorAccess(req, s.id);
    await this.audit.log(req.caller!.orgId, "server.create", s.id, { host: s.host, creatorAccess: true }, actor(req));
    return s;
  }

  @Get()
  async list(@Req() req: Request) {
    const rows = await this.servers.list(req.caller!.orgId);
    return rows.filter((server) => scopeAllows(req.caller!.scopes, "servers:read", { serverId: server.id }));
  }

  @Get(":id")
  @RequireScope("servers:read")
  async get(@Req() req: Request, @Param("id") id: string) {
    const s = await this.servers.get(req.caller!.orgId, id);
    const { adminPasswordEnc, ...rest } = s;
    return rest;
  }

  @Patch(":id")
  @RequireScope("servers:write")
  async update(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const input = createServerSchema.partial().parse(body);
    const b = (body ?? {}) as { readOnly?: unknown; env?: unknown };
    let readOnly: boolean | undefined;
    if (b.readOnly !== undefined) {
      if (typeof b.readOnly !== "boolean") throw new ApiError(422, "VALIDATION_ERROR", "readOnly must be a boolean");
      readOnly = b.readOnly;
    }
    let env: string | null | undefined;
    if (b.env !== undefined) {
      if (b.env === null) env = null;
      else if (typeof b.env === "string" && ["dev", "staging", "prod", "other"].includes(b.env)) env = b.env;
      else throw new ApiError(422, "VALIDATION_ERROR", "env must be dev, staging, prod, or other");
    }
    const s = await this.servers.update(req.caller!.orgId, id, input, { readOnly, env });
    await this.audit.log(req.caller!.orgId, "server.update", id, undefined, actor(req));
    return s;
  }

  @Delete(":id")
  @RequireScope("servers:write")
  async remove(@Req() req: Request, @Param("id") id: string) {
    await this.servers.remove(req.caller!.orgId, id);
    await this.audit.log(req.caller!.orgId, "server.delete", id, undefined, actor(req));
    return { ok: true };
  }

  @Post(":id/test")
  @RequireScope("servers:read")
  async test(@Req() req: Request, @Param("id") id: string) {
    const r = await this.servers.test(req.caller!.orgId, id);
    // connectivity checks are routine diagnostics, not audited events
    return r;
  }

  @Get(":id/databases")
  @RequireScope("servers:read")
  databases(@Req() req: Request, @Param("id") id: string) {
    return this.servers.databases(req.caller!.orgId, id);
  }

  @Get(":id/users")
  @RequireScope("servers:read")
  users(@Req() req: Request, @Param("id") id: string) {
    return this.servers.users(req.caller!.orgId, id);
  }

  @Get(":id/info")
  @RequireScope("servers:read")
  info(@Req() req: Request, @Param("id") id: string) {
    return this.servers.info(req.caller!.orgId, id);
  }

  @Get(":id/redis/keys")
  @RequireScope("servers:read")
  redisKeys(
    @Req() req: Request,
    @Param("id") id: string,
    @Query("db") dbIndex = "0",
    @Query("cursor") cursor = "0",
    @Query("match") match = "*",
    @Query("count") count = "50",
  ) {
    return this.servers.redisKeys(req.caller!.orgId, id, Number(dbIndex), cursor, match, Number(count));
  }

  @Get(":id/redis/databases")
  @RequireScope("servers:read")
  redisDatabases(@Req() req: Request, @Param("id") id: string) {
    return this.servers.redisDatabaseCatalog(req.caller!.orgId, id);
  }

  @Get(":id/redis/key")
  @RequireScope("servers:read")
  redisKey(@Req() req: Request, @Param("id") id: string, @Query("db") dbIndex = "0", @Query("key") key = "") {
    return this.servers.redisKey(req.caller!.orgId, id, Number(dbIndex), key);
  }

  @Get(":id/orphans")
  @RequireScope("servers:read")
  orphans(@Req() req: Request, @Param("id") id: string) {
    return this.servers.orphans(req.caller!.orgId, id);
  }

  @Post(":id/databases")
  @RequireScope("databases:write")
  async createDb(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const input = createRawDatabaseSchema.parse(body);
    const r = await this.servers.createDatabase(req.caller!.orgId, id, input.name, input.ownerUser);
    await this.audit.log(req.caller!.orgId, "database.create", input.name, { serverId: id }, actor(req));
    return r;
  }

  @Delete(":id/databases/:name")
  @RequireScope("databases:write")
  async dropDb(@Req() req: Request, @Param("id") id: string, @Param("name") name: string) {
    await this.servers.dropDatabase(req.caller!.orgId, id, name);
    await this.audit.log(req.caller!.orgId, "database.drop", name, { serverId: id }, actor(req));
    return { ok: true };
  }

  @Post(":id/databases/:name/backups/:backupId/restore")
  async restoreBackup(
    @Req() req: Request,
    @Param("id") id: string,
    @Param("name") name: string,
    @Param("backupId") backupId: string,
    @Body() body: unknown,
  ) {
    const managed = await this.databasesSvc.findManaged(req.caller!.orgId, id, name);
    if (!scopeAllows(req.caller!.scopes, "databases:write", { serverId: id, dbKey: managed?.key }))
      throw new ForbiddenException({ error: "forbidden", code: "FORBIDDEN" });
    const b = (body ?? {}) as { targetKey?: unknown; key?: unknown; newDatabase?: unknown };
    const targetKey = typeof b.targetKey === "string" ? b.targetKey : typeof b.key === "string" ? b.key : undefined;
    if (targetKey && !scopeAllows(req.caller!.scopes, "databases:write", { serverId: id, dbKey: targetKey }))
      throw new ForbiddenException({ error: "forbidden", code: "FORBIDDEN" });
    if (b.newDatabase === true && !scopeAllows(req.caller!.scopes, "databases:write", { serverId: id }))
      throw new ForbiddenException({ error: "forbidden", code: "FORBIDDEN" });
    await this.plans.assertCan(req.caller!.orgId, "databases");
    const r = await this.databasesSvc.restoreBackup(req.caller!.orgId, id, name, backupId, {
      targetKey,
      newDatabase: b.newDatabase === true,
      actorId: req.caller!.kind === "user" ? req.caller!.id : undefined,
    });
    await this.audit.log(
      req.caller!.orgId,
      "database.restore",
      name,
      { serverId: id, backupId, targetKey: r.key },
      actor(req),
    );
    return r;
  }

  @Post(":id/users")
  @RequireScope("databases:write")
  async createUser(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const input = createDbUserSchema.parse(body);
    const password = input.password ?? randomPassword();
    await this.servers.createDbUser(req.caller!.orgId, id, input.name, password, input.databases);
    await this.audit.log(req.caller!.orgId, "dbuser.create", input.name, { serverId: id }, actor(req));
    return { name: input.name, password };
  }

  @Post(":id/users/:name/rotate")
  @RequireScope("databases:write")
  async rotateUser(@Req() req: Request, @Param("id") id: string, @Param("name") name: string) {
    const r = await this.servers.rotateDbUser(req.caller!.orgId, id, name);
    await this.audit.log(req.caller!.orgId, "dbuser.rotate", name, { serverId: id }, actor(req));
    return r;
  }

  @Delete(":id/users/:name")
  @RequireScope("databases:write")
  async dropUser(@Req() req: Request, @Param("id") id: string, @Param("name") name: string) {
    await this.servers.dropDbUser(req.caller!.orgId, id, name);
    await this.audit.log(req.caller!.orgId, "dbuser.drop", name, { serverId: id }, actor(req));
    return { ok: true };
  }

  @Get(":id/activity")
  @RequireScope("servers:read")
  activity(@Req() req: Request, @Param("id") id: string) {
    return this.servers.activity(req.caller!.orgId, id);
  }

  @Post(":id/activity/:pid/terminate")
  @RequireScope("databases:write")
  async terminate(@Req() req: Request, @Param("id") id: string, @Param("pid") pid: string) {
    const n = Number(pid);
    if (!Number.isInteger(n)) throw new ApiError(422, "VALIDATION_ERROR", "invalid pid");
    const r = await this.servers.terminate(req.caller!.orgId, id, n);
    await this.audit.log(req.caller!.orgId, "connection.terminate", pid, { serverId: id }, actor(req));
    return r;
  }

  @Get(":id/databases/:name/tables")
  @RequireScope("databases:read")
  tables(@Req() req: Request, @Param("id") id: string, @Param("name") name: string) {
    return this.servers.tables(req.caller!.orgId, id, name);
  }

  @Get(":id/databases/:name/schema-map")
  @RequireScope("databases:read")
  schemaMap(@Req() req: Request, @Param("id") id: string, @Param("name") name: string) {
    return this.servers.schemaMap(req.caller!.orgId, id, name);
  }

  @Get(":id/databases/:name/schemas")
  @RequireScope("databases:read")
  schemas(@Req() req: Request, @Param("id") id: string, @Param("name") name: string) {
    return this.servers.schemas(req.caller!.orgId, id, name);
  }

  @Post(":id/databases/:name/schemas")
  @RequireScope("databases:write")
  async createSchema(@Req() req: Request, @Param("id") id: string, @Param("name") name: string, @Body() body: unknown) {
    const sName = String((body as any)?.name ?? "").trim();
    if (!sName) throw new ApiError(422, "VALIDATION_ERROR", "name required");
    await this.servers.createSchema(req.caller!.orgId, id, name, sName);
    await this.audit.log(req.caller!.orgId, "schema.create", sName, { serverId: id, database: name }, actor(req));
    return { ok: true };
  }

  @Delete(":id/databases/:name/schemas/:schema")
  @RequireScope("databases:write")
  async dropSchema(
    @Req() req: Request,
    @Param("id") id: string,
    @Param("name") name: string,
    @Param("schema") schema: string,
  ) {
    await this.servers.dropSchema(req.caller!.orgId, id, name, schema);
    await this.audit.log(req.caller!.orgId, "schema.drop", schema, { serverId: id, database: name }, actor(req));
    return { ok: true };
  }

  @Post(":id/databases/:name/vacuum")
  @RequireScope("databases:write")
  async vacuum(
    @Req() req: Request,
    @Param("id") id: string,
    @Param("name") name: string,
    @Body() body: unknown,
  ) {
    const table = (body as any)?.table as string | undefined;
    await this.servers.vacuum(req.caller!.orgId, id, name, table);
    await this.audit.log(req.caller!.orgId, "database.vacuum", name, { serverId: id, table }, actor(req));
    return { ok: true };
  }

  @Get(":id/databases/:name/objects")
  @RequireScope("databases:read")
  objects(@Req() req: Request, @Param("id") id: string, @Param("name") name: string) {
    return this.servers.listObjects(req.caller!.orgId, id, name);
  }

  @Get(":id/extensions")
  @RequireScope("databases:read")
  allExtensions(@Req() req: Request, @Param("id") id: string) {
    return this.servers.allExtensions(req.caller!.orgId, id);
  }

  @Post(":id/extensions/:name")
  @RequireScope("databases:write")
  async installExtension(@Req() req: Request, @Param("id") id: string, @Param("name") name: string, @Body() body: unknown) {
    const database = String((body as any)?.database ?? "postgres");
    await this.servers.createExtension(req.caller!.orgId, id, database, name);
    await this.audit.log(req.caller!.orgId, "extension.create", name, { serverId: id, database }, actor(req));
    return { ok: true };
  }

  @Delete(":id/extensions/:name")
  @RequireScope("databases:write")
  async uninstallExtension(@Req() req: Request, @Param("id") id: string, @Param("name") name: string, @Body() body: unknown) {
    const database = String((body as any)?.database ?? "postgres");
    await this.servers.dropExtension(req.caller!.orgId, id, database, name);
    await this.audit.log(req.caller!.orgId, "extension.drop", name, { serverId: id, database }, actor(req));
    return { ok: true };
  }

  @Get(":id/databases/:name/extensions")
  @RequireScope("databases:read")
  extensions(@Req() req: Request, @Param("id") id: string, @Param("name") name: string) {
    return this.servers.extensions(req.caller!.orgId, id, name);
  }

  @Post(":id/databases/:name/extensions")
  @RequireScope("databases:write")
  async createExt(@Req() req: Request, @Param("id") id: string, @Param("name") name: string, @Body() body: unknown) {
    const ext = String((body as any)?.extension ?? "");
    await this.servers.createExtension(req.caller!.orgId, id, name, ext);
    await this.audit.log(req.caller!.orgId, "extension.create", ext, { serverId: id, database: name }, actor(req));
    return { ok: true };
  }

  @Delete(":id/databases/:name/extensions/:ext")
  @RequireScope("databases:write")
  async dropExt(
    @Req() req: Request,
    @Param("id") id: string,
    @Param("name") name: string,
    @Param("ext") ext: string,
  ) {
    await this.servers.dropExtension(req.caller!.orgId, id, name, ext);
    await this.audit.log(req.caller!.orgId, "extension.drop", ext, { serverId: id, database: name }, actor(req));
    return { ok: true };
  }

  @Post(":id/databases/:name/tables")
  @RequireScope("databases:write")
  async createTable(@Req() req: Request, @Param("id") id: string, @Param("name") name: string, @Body() body: unknown) {
    const b = (body ?? {}) as { schema?: string; name?: string; columns?: any[] };
    await this.servers.createTable(req.caller!.orgId, id, name, {
      schema: String(b.schema ?? "public"),
      name: String(b.name ?? ""),
      columns: Array.isArray(b.columns) ? b.columns : [],
    });
    await this.audit.log(req.caller!.orgId, "table.create", String(b.name ?? ""), { serverId: id, database: name }, actor(req));
    return { ok: true };
  }

  @Get(":id/databases/:name/tables/:table")
  @RequireScope("databases:read")
  describeTable(@Req() req: Request, @Param("id") id: string, @Param("name") name: string, @Param("table") table: string) {
    return this.servers.describeTable(req.caller!.orgId, id, name, table);
  }

  @Get(":id/databases/:name/tables/:table/rows")
  @RequireScope("databases:read")
  tableRows(
    @Req() req: Request,
    @Param("id") id: string,
    @Param("name") name: string,
    @Param("table") table: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
    @Query("sort") sort?: string,
    @Query("dir") dir?: string,
    @Query("filters") filters?: string,
    @Query("includeTotal") includeTotal?: string,
  ) {
    let parsed: any[] = [];
    try {
      parsed = filters ? JSON.parse(filters) : [];
    } catch {
      parsed = [];
    }
    return this.servers.tableRows(req.caller!.orgId, id, name, table, {
      limit: limit ? parseInt(limit, 10) : undefined,
      offset: offset ? parseInt(offset, 10) : undefined,
      sort,
      dir: dir === "desc" ? "desc" : "asc",
      filters: Array.isArray(parsed) ? parsed.slice(0, 20) : [],
      includeTotal: includeTotal === "1",
    });
  }

  @Post(":id/databases/:name/tables/:table/rows")
  @RequireScope("databases:write")
  async insertRows(
    @Req() req: Request,
    @Param("id") id: string,
    @Param("name") name: string,
    @Param("table") table: string,
    @Body() body: unknown,
  ) {
    const rows = ((body as any)?.rows ?? []) as Record<string, unknown>[];
    if (!Array.isArray(rows)) throw new ApiError(422, "VALIDATION_ERROR", "rows must be an array");
    const r = await this.servers.insertRows(req.caller!.orgId, id, name, table, rows.slice(0, 500));
    await this.audit.log(req.caller!.orgId, "table.insertRows", table, { serverId: id, database: name, count: r.inserted }, actor(req));
    return r;
  }

  @Post(":id/databases/:name/tables/:table/import")
  @RequireScope("databases:write")
  async importCsv(
    @Req() req: Request,
    @Param("id") id: string,
    @Param("name") name: string,
    @Param("table") table: string,
    @Body() body: unknown,
  ) {
    const data = String((body as any)?.data ?? "");
    if (!data.trim()) throw new ApiError(422, "VALIDATION_ERROR", "data required");
    if (data.length > 20_000_000) throw new ApiError(422, "VALIDATION_ERROR", "csv too large");
    const r = await this.servers.importCsv(req.caller!.orgId, id, name, table, data);
    await this.audit.log(req.caller!.orgId, "table.importCsv", table, { serverId: id, database: name, inserted: r.inserted }, actor(req));
    return r;
  }

  @Patch(":id/databases/:name/tables/:table/rows")
  @RequireScope("databases:write")
  async updateRows(
    @Req() req: Request,
    @Param("id") id: string,
    @Param("name") name: string,
    @Param("table") table: string,
    @Body() body: unknown,
  ) {
    const edits = ((body as any)?.edits ?? []) as { where: Record<string, unknown>; set: Record<string, unknown> }[];
    if (!Array.isArray(edits)) throw new ApiError(422, "VALIDATION_ERROR", "edits must be an array");
    const r = await this.servers.updateRows(req.caller!.orgId, id, name, table, edits.slice(0, 500));
    await this.audit.log(req.caller!.orgId, "table.update", table, { serverId: id, database: name, edited: edits.length }, actor(req));
    return r;
  }

  @Delete(":id/databases/:name/tables/:table/rows")
  @RequireScope("databases:write")
  async deleteRows(
    @Req() req: Request,
    @Param("id") id: string,
    @Param("name") name: string,
    @Param("table") table: string,
    @Body() body: unknown,
  ) {
    const wheres = ((body as any)?.wheres ?? []) as Record<string, unknown>[];
    if (!Array.isArray(wheres)) throw new ApiError(422, "VALIDATION_ERROR", "wheres must be an array");
    const r = await this.servers.deleteRows(req.caller!.orgId, id, name, table, wheres.slice(0, 500));
    await this.audit.log(req.caller!.orgId, "table.deleteRows", table, { serverId: id, database: name, count: r.deleted }, actor(req));
    return r;
  }

  @Post(":id/query")
  @RequireScope("databases:write")
  async sql(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const b = (body ?? {}) as { database?: string; sql?: string; role?: string };
    const sql = String(b.sql ?? "").trim();
    if (!sql) throw new ApiError(422, "VALIDATION_ERROR", "sql required");
    if (sql.length > 50_000) throw new ApiError(422, "VALIDATION_ERROR", "sql too long");
    const dbName = String(b.database ?? "postgres");
    const role = typeof b.role === "string" ? b.role.trim() : undefined;
    if (role && (role.length > 128 || /[\u0000-\u001f]/.test(role)))
      throw new ApiError(422, "VALIDATION_ERROR", "invalid SQL role");
    const r = await this.servers.runSql(req.caller!.orgId, id, dbName, sql, actor(req), role || undefined);
    await this.audit.log(req.caller!.orgId, "sql.run", dbName, { ms: r.ms, rows: r.rowCount, role: r.role }, actor(req));
    return r;
  }

  @Get(":id/sql-roles")
  @RequireScope("databases:write")
  sqlRoles(@Req() req: Request, @Param("id") id: string, @Query("database") database?: string) {
    if (!database) throw new ApiError(422, "VALIDATION_ERROR", "database is required");
    return this.servers.sqlRoles(req.caller!.orgId, id, database);
  }

  @Get(":id/query/history")
  @RequireScope("databases:read")
  sqlHistory(@Req() req: Request, @Param("id") id: string, @Query("database") database?: string) {
    return this.servers.sqlHistory(req.caller!.orgId, id, database);
  }

  @Get(":id/queries")
  @RequireScope("databases:read")
  savedQueries(@Req() req: Request, @Param("id") id: string) {
    return this.servers.savedQueries(req.caller!.orgId, id);
  }

  @Post(":id/queries")
  @RequireScope("databases:write")
  async saveQuery(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const b = (body ?? {}) as { name?: string; sql?: string; database?: string };
    const name = String(b.name ?? "").trim();
    const sql = String(b.sql ?? "");
    if (!name || name.length > 80) throw new ApiError(422, "VALIDATION_ERROR", "name must be 1-80 characters");
    if (!sql.trim() || sql.length > 50_000) throw new ApiError(422, "VALIDATION_ERROR", "sql must be 1-50000 characters");
    const database = b.database ? String(b.database).trim() || undefined : undefined;
    const q = await this.servers.saveQuery(req.caller!.orgId, id, { name, sql, database });
    await this.audit.log(req.caller!.orgId, "query.save", q.id, { serverId: id, name }, actor(req));
    return q;
  }

  @Delete(":id/queries/:qid")
  @RequireScope("databases:write")
  async deleteSavedQuery(@Req() req: Request, @Param("id") id: string, @Param("qid") qid: string) {
    await this.servers.deleteSavedQuery(req.caller!.orgId, id, qid);
    await this.audit.log(req.caller!.orgId, "query.delete", qid, { serverId: id }, actor(req));
    return { ok: true };
  }

  @Get(":id/metrics")
  @RequireScope("servers:read")
  async metricsHistory(@Req() req: Request, @Param("id") id: string) {
    await this.servers.get(req.caller!.orgId, id);
    return this.metrics.history(id);
  }

  @Get(":id/metrics/heatmap")
  @RequireScope("servers:read")
  async metricsHeatmap(@Req() req: Request, @Param("id") id: string) {
    await this.servers.get(req.caller!.orgId, id);
    return this.metrics.heatmap(id);
  }

  @Get(":id/ops")
  @RequireScope("servers:read")
  ops(@Req() req: Request, @Param("id") id: string) {
    return this.servers.ops(req.caller!.orgId, id);
  }

  @Post(":id/ops/:op")
  @RequireScope("databases:read")
  async runOp(
    @Req() req: Request,
    @Param("id") id: string,
    @Param("op") op: string,
    @Body() body: unknown,
  ) {
    const b = (body ?? {}) as { database?: string; args?: Record<string, unknown> };
    const database = b.database ?? "postgres";
    const managed = await this.databasesSvc.findManaged(req.caller!.orgId, id, database);
    if ((await this.servers.opDanger(req.caller!.orgId, id, op)) !== "safe" &&
        !scopeAllows(req.caller!.scopes, "databases:write", { serverId: id, dbKey: managed?.key }))
      throw new ForbiddenException({ error: "forbidden", code: "FORBIDDEN" });
    const r = await this.servers.runOp(req.caller!.orgId, id, op, database, b.args);
    if (r.danger !== "safe")
      await this.audit.log(req.caller!.orgId, "op.run", op, { serverId: id, database: b.database }, actor(req));
    return { result: r.result };
  }
}

import { randomBytes } from "node:crypto";
function randomPassword() {
  return randomBytes(24).toString("base64url");
}

export function actor(req: Request) {
  return req.caller ? `${req.caller.kind}:${req.caller.id}` : "anonymous";
}
