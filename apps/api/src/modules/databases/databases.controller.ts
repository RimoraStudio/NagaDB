import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, Patch, Post, Query, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { createReadStream } from "node:fs";
import {
  ApiError,
  mongoCollectionQuerySchema,
  mongoCreateCollectionSchema,
  mongoCreateIndexSchema,
  mongoDropIndexQuerySchema,
  mongoRenameCollectionSchema,
  provisionDatabaseSchema,
  redisCommandPolicy,
  scopeAllows,
  type ScopeName,
} from "@nagadb/shared";
import { DatabasesService } from "./databases.service.js";
import { JobsService } from "../jobs/jobs.service.js";
import { PlanService } from "../plans/plan.service.js";
import { AuditService } from "../audit/audit.service.js";
import { MetricsService } from "../servers/metrics.service.js";
import { actor } from "../servers/servers.controller.js";

@Controller("v1/databases")
export class DatabasesController {
  constructor(
    private databases: DatabasesService,
    private jobs: JobsService,
    private plans: PlanService,
    private audit: AuditService,
    private metrics: MetricsService,
  ) {}

  @Post()
  async create(@Req() req: Request, @Res() res: Response, @Body() body: unknown) {
    const input = provisionDatabaseSchema.parse(body);
    requireScope(req, "databases:write", { serverId: input.serverId, dbKey: input.key });
    await this.plans.assertCan(req.caller!.orgId, "databases");
    const r = await this.databases.provision(
      req.caller!.orgId,
      input.key,
      input.serverId,
      req.caller!.kind === "user" ? req.caller!.id : undefined,
      input.databaseIndex,
      input.initialCollection,
    );
    await this.audit.log(req.caller!.orgId, "database.provision", input.key, {
      status: r.statusCode,
      ...(input.initialCollection ? { initialCollection: input.initialCollection } : {}),
    }, actor(req));
    res.status(r.statusCode).json(r.body);
  }

  @Post("adopt")
  async adopt(@Req() req: Request, @Body() body: unknown) {
    const b = (body ?? {}) as { serverId?: string; database?: string; key?: string; credentialMode?: string };
    requireScope(req, "databases:write", { serverId: b.serverId });
    await this.plans.assertCan(req.caller!.orgId, "databases");
    const r = await this.databases.adopt(req.caller!.orgId, String(b.serverId ?? ""), String(b.database ?? ""), b.key, b.credentialMode);
    await this.audit.log(req.caller!.orgId, "database.adopt", r.key, { serverId: b.serverId, database: b.database, credentialMode: r.credentialMode, keptUser: r.keptUser }, actor(req));
    return r;
  }

  @Get(":key/redis/keys")
  async redisKeys(
    @Req() req: Request,
    @Param("key") key: string,
    @Query("cursor") cursor = "0",
    @Query("match") match = "*",
    @Query("count") count = "50",
  ) {
    const target = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: target.serverId, dbKey: key });
    return this.databases.redisKeys(req.caller!.orgId, key, cursor, match, Number(count));
  }

  @Get(":key/redis/info")
  async redisSummary(@Req() req: Request, @Param("key") key: string) {
    const target = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: target.serverId, dbKey: key });
    return this.databases.redisSummary(req.caller!.orgId, key);
  }

  @Post(":key/redis/command")
  async redisCommand(@Req() req: Request, @Param("key") key: string, @Body() body: unknown) {
    const target = await this.databases.get(req.caller!.orgId, key);
    const input = (body ?? {}) as { args?: unknown; confirmed?: unknown };
    if (!Array.isArray(input.args) || input.args.some((arg) => typeof arg !== "string"))
      throw new ApiError(422, "VALIDATION_ERROR", "args must be an array of command argument strings");
    const args = input.args as string[];
    if (!args.length || args.length > 64 || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(args[0]) || args.some((arg) => arg.length > 4_096))
      throw new ApiError(422, "VALIDATION_ERROR", "Redis command must have a valid name and contain at most 64 arguments of at most 4096 characters each");
    const policy = redisCommandPolicy(args, Number(target.database));
    requireScope(req, "databases:read", { serverId: target.serverId, dbKey: key });
    if (policy.writes) requireScope(req, "databases:write", { serverId: target.serverId, dbKey: key });
    if (policy.scope === "server-read") requireScope(req, "servers:read", { serverId: target.serverId });
    if (policy.scope === "server-write") requireScope(req, "servers:write", { serverId: target.serverId });
    if (policy.confirm && input.confirmed !== true)
      throw new ApiError(422, "VALIDATION_ERROR", `confirmation is required to run ${policy.command}`);
    const action = `redis.command.${policy.command.toLowerCase()}`;
    try {
      const result = await this.databases.redisCommand(req.caller!.orgId, key, args);
      await this.audit.log(req.caller!.orgId, action, key, {
        database: target.database,
        writes: policy.writes,
        scope: policy.scope,
        outcome: "success",
      }, actor(req));
      return result;
    } catch (error) {
      await this.audit.log(req.caller!.orgId, action, key, {
        database: target.database,
        writes: policy.writes,
        scope: policy.scope,
        outcome: "failed",
      }, actor(req));
      throw error;
    }
  }

  @Get(":key/redis/key")
  async redisKey(@Req() req: Request, @Param("key") key: string, @Query("key") redisKey = "") {
    const target = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: target.serverId, dbKey: key });
    return this.databases.redisKey(req.caller!.orgId, key, redisKey);
  }

  @Patch(":key/redis/key")
  async updateRedisString(@Req() req: Request, @Param("key") key: string, @Body() body: unknown) {
    const target = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: target.serverId, dbKey: key });
    const input = (body ?? {}) as { key?: unknown; value?: unknown };
    if (typeof input.key !== "string" || typeof input.value !== "string")
      throw new ApiError(422, "VALIDATION_ERROR", "key and string value are required");
    const result = await this.databases.updateRedisString(req.caller!.orgId, key, input.key, input.value);
    await this.audit.log(req.caller!.orgId, "redis.key.update", key, {
      database: target.database,
      type: "string",
      outcome: "success",
    }, actor(req));
    return result;
  }

  @Post(":key/redis/key")
  async createRedisString(@Req() req: Request, @Param("key") key: string, @Body() body: unknown) {
    const target = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: target.serverId, dbKey: key });
    const input = (body ?? {}) as { key?: unknown; value?: unknown };
    if (typeof input.key !== "string" || typeof input.value !== "string")
      throw new ApiError(422, "VALIDATION_ERROR", "key and string value are required");
    const result = await this.databases.createRedisString(req.caller!.orgId, key, input.key, input.value);
    await this.audit.log(req.caller!.orgId, "redis.key.create", key, {
      database: target.database,
      type: "string",
      outcome: "success",
    }, actor(req));
    return result;
  }

  @Patch(":key/redis/key-name")
  async renameRedisKey(@Req() req: Request, @Param("key") key: string, @Body() body: unknown) {
    const target = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: target.serverId, dbKey: key });
    const input = (body ?? {}) as { key?: unknown; nextKey?: unknown };
    if (typeof input.key !== "string" || typeof input.nextKey !== "string")
      throw new ApiError(422, "VALIDATION_ERROR", "current and new Redis key names are required");
    const result = await this.databases.renameRedisKey(req.caller!.orgId, key, input.key, input.nextKey);
    await this.audit.log(req.caller!.orgId, "redis.key.rename", key, {
      database: target.database,
      outcome: result.renamed ? "success" : "unchanged",
    }, actor(req));
    return result;
  }

  @Get(":key/mongo/collections")
  async mongoCollections(@Req() req: Request, @Param("key") key: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: t.serverId, dbKey: key });
    return this.databases.mongoCollections(req.caller!.orgId, key);
  }

  @Get(":key/mongo/stats")
  async mongoDatabaseStats(@Req() req: Request, @Param("key") key: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: t.serverId, dbKey: key });
    return this.databases.mongoDatabaseStats(req.caller!.orgId, key);
  }

  @Post(":key/mongo/collections")
  async mongoCreateCollection(@Req() req: Request, @Param("key") key: string, @Body() body: unknown) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const input = mongoCreateCollectionSchema.parse(body);
    const result = await this.databases.mongoCreateCollection(req.caller!.orgId, key, input.name);
    await this.audit.log(req.caller!.orgId, "mongo.collection.create", input.name, { database: t.database }, actor(req));
    return result;
  }

  @Patch(":key/mongo/collections/:name")
  async mongoRenameCollection(@Req() req: Request, @Param("key") key: string, @Param("name") name: string, @Body() body: unknown) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const source = mongoCollectionQuerySchema.parse({ collection: name }).collection;
    const input = mongoRenameCollectionSchema.parse(body);
    const result = await this.databases.mongoRenameCollection(req.caller!.orgId, key, source, input.name);
    await this.audit.log(req.caller!.orgId, "mongo.collection.rename", source, { database: t.database, name: input.name }, actor(req));
    return result;
  }

  @Delete(":key/mongo/collections/:name")
  async mongoDropCollection(@Req() req: Request, @Param("key") key: string, @Param("name") name: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const collection = mongoCollectionQuerySchema.parse({ collection: name }).collection;
    const result = await this.databases.mongoDropCollection(req.caller!.orgId, key, collection);
    await this.audit.log(req.caller!.orgId, "mongo.collection.drop", collection, { database: t.database }, actor(req));
    return result;
  }

  @Get(":key/mongo/collection-stats")
  async mongoCollectionStats(@Req() req: Request, @Param("key") key: string, @Query("collection") collection?: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: t.serverId, dbKey: key });
    const input = mongoCollectionQuerySchema.parse({ collection });
    return this.databases.mongoCollectionStats(req.caller!.orgId, key, input.collection);
  }

  @Get(":key/mongo/indexes")
  async mongoIndexes(@Req() req: Request, @Param("key") key: string, @Query("collection") collection?: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: t.serverId, dbKey: key });
    const input = mongoCollectionQuerySchema.parse({ collection });
    return this.databases.mongoIndexes(req.caller!.orgId, key, input.collection);
  }

  @Post(":key/mongo/indexes")
  async mongoCreateIndex(@Req() req: Request, @Param("key") key: string, @Body() body: unknown) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const input = mongoCreateIndexSchema.parse(body);
    const result = await this.databases.mongoCreateIndex(req.caller!.orgId, key, input);
    await this.audit.log(req.caller!.orgId, "mongo.index.create", result.name, {
      database: t.database,
      collection: input.collection,
      keys: input.keys,
      unique: input.unique,
      sparse: input.sparse,
    }, actor(req));
    return result;
  }

  @Delete(":key/mongo/indexes")
  async mongoDropIndex(
    @Req() req: Request,
    @Param("key") key: string,
    @Query("collection") collection?: string,
    @Query("name") name?: string,
  ) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const input = mongoDropIndexQuerySchema.parse({ collection, name });
    const result = await this.databases.mongoDropIndex(req.caller!.orgId, key, input.collection, input.name);
    await this.audit.log(req.caller!.orgId, "mongo.index.drop", input.name, {
      database: t.database,
      collection: input.collection,
    }, actor(req));
    return result;
  }

  @Get(":key/mongo/documents")
  async mongoDocuments(
    @Req() req: Request,
    @Param("key") key: string,
    @Query("collection") collection?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
    @Query("filter") filter?: string,
  ) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: t.serverId, dbKey: key });
    return this.databases.mongoDocuments(req.caller!.orgId, key, collection ?? "", {
      limit: limit === undefined ? undefined : Number(limit),
      offset: offset === undefined ? undefined : Number(offset),
      filter,
    });
  }

  @Post(":key/mongo/documents")
  async mongoInsertDocument(@Req() req: Request, @Param("key") key: string, @Body() body: unknown) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const input = (body ?? {}) as { collection?: unknown; document?: unknown };
    if (typeof input.collection !== "string" || typeof input.document !== "string")
      throw new ApiError(422, "VALIDATION_ERROR", "collection and Extended JSON document are required");
    const result = await this.databases.mongoInsertDocument(req.caller!.orgId, key, input.collection, input.document);
    await this.audit.log(req.caller!.orgId, "mongo.document.insert", input.collection, { database: t.database }, actor(req));
    return result;
  }

  @Patch(":key/mongo/documents")
  async mongoReplaceDocument(@Req() req: Request, @Param("key") key: string, @Body() body: unknown) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const input = (body ?? {}) as { collection?: unknown; id?: unknown; document?: unknown };
    if (typeof input.collection !== "string" || typeof input.id !== "string" || typeof input.document !== "string")
      throw new ApiError(422, "VALIDATION_ERROR", "collection, document id, and Extended JSON document are required");
    const result = await this.databases.mongoReplaceDocument(
      req.caller!.orgId,
      key,
      input.collection,
      input.id,
      input.document,
    );
    await this.audit.log(req.caller!.orgId, "mongo.document.update", input.collection, { database: t.database }, actor(req));
    return result;
  }

  @Delete(":key/mongo/documents")
  async mongoDeleteDocument(@Req() req: Request, @Param("key") key: string, @Body() body: unknown) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const input = (body ?? {}) as { collection?: unknown; id?: unknown };
    if (typeof input.collection !== "string" || typeof input.id !== "string")
      throw new ApiError(422, "VALIDATION_ERROR", "collection and document id are required");
    const result = await this.databases.mongoDeleteDocument(req.caller!.orgId, key, input.collection, input.id);
    await this.audit.log(req.caller!.orgId, "mongo.document.delete", input.collection, { database: t.database }, actor(req));
    return result;
  }

  @Get()
  async list(@Req() req: Request, @Query("serverId") serverId?: string, @Query("status") status?: string, @Query("branches") branches?: string) {
    const rows = await this.databases.list(req.caller!.orgId, { serverId, status, branches: branches === "1" || branches === "true" });
    return rows.filter((database) => scopeAllows(req.caller!.scopes, "databases:read", { serverId: database.serverId, dbKey: database.key }));
  }

  @Get(":key/branches")
  async branches(@Req() req: Request, @Param("key") key: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: t.serverId, dbKey: key });
    return this.databases.branches(req.caller!.orgId, key);
  }

  @Get(":key/metrics")
  async metricsHistory(@Req() req: Request, @Param("key") key: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: t.serverId, dbKey: key });
    const [series, heatmap] = await Promise.all([
      this.metrics.dbHistory(t.serverId, t.database),
      this.metrics.dbHeatmap(t.serverId, t.database),
    ]);
    return { series, heatmap };
  }

  @Get(":key/diff")
  async diff(@Req() req: Request, @Param("key") key: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: t.serverId, dbKey: key });
    return this.databases.diff(req.caller!.orgId, key);
  }

  @Post(":key/branch")
  async branch(@Req() req: Request, @Param("key") key: string, @Body() body: unknown) {
    const b = (body ?? {}) as { key?: string; mode?: string };
    const t = await this.databases.get(req.caller!.orgId, key);
    const branchKey = String(b.key ?? "");
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: branchKey });
    await this.plans.assertCan(req.caller!.orgId, "databases");
    const r = await this.databases.branch(
      req.caller!.orgId,
      key,
      branchKey,
      b.mode as any,
      req.caller!.kind === "user" ? req.caller!.id : undefined,
    );
    await this.audit.log(req.caller!.orgId, "database.branch", key, { branch: r.key, mode: b.mode }, actor(req));
    return r;
  }

  @Post(":key/reset")
  async reset(@Req() req: Request, @Param("key") key: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const r = await this.databases.resetBranch(req.caller!.orgId, key);
    await this.audit.log(req.caller!.orgId, "database.reset", key, undefined, actor(req));
    return r;
  }

  @Get(":key")
  async get(@Req() req: Request, @Param("key") key: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: t.serverId, dbKey: key });
    return t;
  }

  @Delete(":key")
  @HttpCode(204)
  async remove(@Req() req: Request, @Param("key") key: string, @Query("force") force?: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const forced = force === "1" || force === "true";
    await this.databases.deprovision(req.caller!.orgId, key, forced);
    await this.audit.log(req.caller!.orgId, "database.deprovision", key, forced ? { force: true } : undefined, actor(req));
  }

  @Patch(":key")
  async rename(@Req() req: Request, @Param("key") key: string, @Body() body: unknown) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const newName = String((body as any)?.database ?? "").trim();
    if (!newName) throw new ApiError(422, "VALIDATION_ERROR", "database name required");
    const r = await this.databases.rename(req.caller!.orgId, key, newName);
    await this.audit.log(req.caller!.orgId, "database.rename", key, { database: newName }, actor(req));
    return r;
  }

  @Get(":key/export")
  async exportDump(@Req() req: Request, @Param("key") key: string, @Res() res: Response) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: t.serverId, dbKey: key });
    const { proc, filename, password } = await this.databases.exportDump(req.caller!.orgId, key);
    res.setHeader("content-type", "application/octet-stream");
    res.setHeader("content-disposition", `attachment; filename="${filename}"`);
    let stderr = "";
    proc.stderr.on("data", (d) => (stderr += d));
    proc.stdout.pipe(res);
    proc.on("close", async (code) => {
      await this.audit
        .log(req.caller!.orgId, "database.export", key, code === 0 ? undefined : { code }, actor(req))
        .catch(() => {});
      if (code !== 0 && !res.headersSent) {
        res.status(500).json({ error: stderr.replaceAll(password, "***").slice(-500) || "pg_dump failed", code: "EXPORT_FAILED" });
      } else if (code !== 0) {
        res.destroy();
      }
      res.end();
    });
  }

  @Post(":key/reveal")
  async reveal(@Req() req: Request, @Param("key") key: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: t.serverId, dbKey: key });
    requireScope(req, "secrets:read", { serverId: t.serverId, dbKey: key });
    const r = await this.databases.reveal(req.caller!.orgId, key);
    await this.audit.log(req.caller!.orgId, "database.reveal", key, undefined, actor(req));
    return r;
  }

  @Post(":key/rotate")
  async rotate(@Req() req: Request, @Param("key") key: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    requireScope(req, "secrets:read", { serverId: t.serverId, dbKey: key });
    const r = await this.databases.rotate(req.caller!.orgId, key);
    await this.audit.log(req.caller!.orgId, "created" in r && r.created ? "database.connection_user.setup" : "database.rotate", key, undefined, actor(req));
    return r;
  }

  @Get(":key/users")
  async users(@Req() req: Request, @Param("key") key: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: t.serverId, dbKey: key });
    return this.databases.listUsers(req.caller!.orgId, key);
  }

  @Post(":key/clear")
  async clear(@Req() req: Request, @Param("key") key: string, @Body() body: unknown) {
    const mode = (body as any)?.mode === "data" ? "data" : "all";
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const r = await this.databases.clear(req.caller!.orgId, key, mode);
    await this.audit.log(req.caller!.orgId, "database.clear", key, { mode }, actor(req));
    return r;
  }

  @Post(":key/users")
  async createUser(@Req() req: Request, @Param("key") key: string, @Body() body: unknown) {
    const b = (body ?? {}) as { name?: string; level?: string };
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const r = await this.databases.createUser(req.caller!.orgId, key, String(b.name ?? ""), String(b.level ?? "readwrite"));
    await this.audit.log(req.caller!.orgId, "database.user.create", key, { user: r.user, level: b.level }, actor(req));
    return r;
  }

  @Patch(":key/users/:userId")
  async updateUser(@Req() req: Request, @Param("key") key: string, @Param("userId") userId: string, @Body() body: unknown) {
    const level = String((body as any)?.level ?? "");
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const r = await this.databases.setUserLevel(req.caller!.orgId, key, userId, level);
    await this.audit.log(req.caller!.orgId, "database.user.update", key, { userId, level }, actor(req));
    return r;
  }

  @Delete(":key/users/:userId")
  @HttpCode(204)
  async deleteUser(@Req() req: Request, @Param("key") key: string, @Param("userId") userId: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    await this.databases.deleteUser(req.caller!.orgId, key, userId);
    await this.audit.log(req.caller!.orgId, "database.user.delete", key, { userId }, actor(req));
  }

  @Post(":key/users/:userId/reveal")
  async revealUser(@Req() req: Request, @Param("key") key: string, @Param("userId") userId: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: t.serverId, dbKey: key });
    requireScope(req, "secrets:read", { serverId: t.serverId, dbKey: key });
    const r = await this.databases.revealUser(req.caller!.orgId, key, userId);
    await this.audit.log(req.caller!.orgId, "database.user.reveal", key, { userId }, actor(req));
    return r;
  }

  @Post(":key/users/:userId/rotate")
  async rotateUser(@Req() req: Request, @Param("key") key: string, @Param("userId") userId: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    requireScope(req, "secrets:read", { serverId: t.serverId, dbKey: key });
    const r = await this.databases.rotateUser(req.caller!.orgId, key, userId);
    await this.audit.log(req.caller!.orgId, "database.user.rotate", key, { userId }, actor(req));
    return r;
  }

  @Get(":key/users/:userId/grants")
  async userGrants(@Req() req: Request, @Param("key") key: string, @Param("userId") userId: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: t.serverId, dbKey: key });
    return this.databases.getUserGrants(req.caller!.orgId, key, userId);
  }

  @Patch(":key/users/:userId/grants")
  async setUserGrants(
    @Req() req: Request,
    @Param("key") key: string,
    @Param("userId") userId: string,
    @Body() body: unknown,
  ) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const b = (body ?? {}) as { schema?: unknown; table?: unknown; privileges?: unknown };
    const r = await this.databases.setUserGrants(req.caller!.orgId, key, userId, b);
    await this.audit.log(req.caller!.orgId, "database.user.grants", key, { userId, schema: b.schema, table: b.table, privileges: b.privileges }, actor(req));
    return r;
  }

  @Post(":key/backup")
  async backup(@Req() req: Request, @Param("key") key: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const r = await this.databases.backup(
      req.caller!.orgId,
      key,
      req.caller!.kind === "user" ? req.caller!.id : undefined,
    );
    await this.audit.log(req.caller!.orgId, "database.backup", key, { file: r.file }, actor(req));
    return r;
  }

  @Get(":key/backups")
  async backups(@Req() req: Request, @Param("key") key: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: t.serverId, dbKey: key });
    return this.databases.listBackups(req.caller!.orgId, key);
  }

  @Get(":key/backups/:file")
  async backupFile(@Req() req: Request, @Param("key") key: string, @Param("file") file: string, @Res() res: Response) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: t.serverId, dbKey: key });
    const b = await this.databases.backupFile(req.caller!.orgId, key, file);
    res.setHeader("content-type", "application/octet-stream");
    res.setHeader("content-disposition", `attachment; filename="${b.file}"`);
    createReadStream(b.path).pipe(res);
  }

  @Post(":key/backups/:backupId/revert")
  async revertBackup(@Req() req: Request, @Param("key") key: string, @Param("backupId") backupId: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const r = await this.databases.revertBackup(
      req.caller!.orgId,
      key,
      backupId,
      req.caller!.kind === "user" ? req.caller!.id : undefined,
    );
    await this.audit.log(req.caller!.orgId, "database.revert", key, { backupId }, actor(req));
    return r;
  }

  @Get(":key/snapshots")
  async snapshots(@Req() req: Request, @Param("key") key: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: t.serverId, dbKey: key });
    return this.databases.listSnapshots(req.caller!.orgId, key);
  }

  @Post(":key/snapshots")
  async createSnapshot(@Req() req: Request, @Param("key") key: string, @Body() body: unknown) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const label = (body as any)?.label === undefined ? undefined : String((body as any).label);
    const r = await this.databases.createSnapshot(req.caller!.orgId, key, label);
    await this.audit.log(req.caller!.orgId, "database.snapshot", key, { snapshotId: r.id, label: r.label }, actor(req));
    return r;
  }

  @Delete(":key/snapshots/:snapshotId")
  async deleteSnapshot(@Req() req: Request, @Param("key") key: string, @Param("snapshotId") snapshotId: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const r = await this.databases.deleteSnapshot(req.caller!.orgId, key, snapshotId);
    await this.audit.log(req.caller!.orgId, "database.snapshot.delete", key, { snapshotId }, actor(req));
    return r;
  }

  @Post(":key/snapshots/:snapshotId/restore")
  async restoreSnapshot(@Req() req: Request, @Param("key") key: string, @Param("snapshotId") snapshotId: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const r = await this.databases.restoreSnapshot(
      req.caller!.orgId,
      key,
      snapshotId,
      req.caller!.kind === "user" ? req.caller!.id : undefined,
    );
    await this.audit.log(req.caller!.orgId, "database.revert", key, { snapshotId }, actor(req));
    return r;
  }

  @Get(":key/insights")
  async insights(@Req() req: Request, @Param("key") key: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: t.serverId, dbKey: key });
    return this.databases.insights(req.caller!.orgId, key);
  }

  @Get(":key/jobs")
  async listJobs(@Req() req: Request, @Param("key") key: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:read", { serverId: t.serverId, dbKey: key });
    return this.jobs.list(req.caller!.orgId, t.serverId, t.database);
  }

  @Post(":key/jobs")
  async createJob(@Req() req: Request, @Param("key") key: string, @Body() body: unknown) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const b = (body ?? {}) as { kind?: unknown; intervalMin?: unknown; enabled?: unknown; keepLast?: unknown; retentionDays?: unknown };
    const r = await this.jobs.create(req.caller!.orgId, t.serverId, t.database, b);
    await this.audit.log(req.caller!.orgId, "job.create", key, { kind: b.kind, intervalMin: b.intervalMin }, actor(req));
    return r;
  }

  @Patch(":key/jobs/:jobId")
  async updateJob(@Req() req: Request, @Param("key") key: string, @Param("jobId") jobId: string, @Body() body: unknown) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    const b = (body ?? {}) as { intervalMin?: unknown; enabled?: unknown; keepLast?: unknown; retentionDays?: unknown };
    const r = await this.jobs.update(req.caller!.orgId, t.serverId, t.database, jobId, b);
    await this.audit.log(req.caller!.orgId, "job.update", key, { jobId }, actor(req));
    return r;
  }

  @Delete(":key/jobs/:jobId")
  async deleteJob(@Req() req: Request, @Param("key") key: string, @Param("jobId") jobId: string) {
    const t = await this.databases.get(req.caller!.orgId, key);
    requireScope(req, "databases:write", { serverId: t.serverId, dbKey: key });
    await this.jobs.remove(req.caller!.orgId, t.serverId, t.database, jobId);
    await this.audit.log(req.caller!.orgId, "job.delete", key, { jobId }, actor(req));
    return { ok: true };
  }
}

function requireScope(req: Request, scope: ScopeName, target?: { serverId?: string; dbKey?: string }) {
  if (!scopeAllows(req.caller!.scopes, scope, target))
    throw new ForbiddenException({ error: "forbidden", code: "FORBIDDEN" });
}
