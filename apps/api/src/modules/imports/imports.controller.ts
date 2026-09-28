import { Body, Controller, Delete, Get, Param, Post, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import { ApiError, createImportSchema } from "@nagadb/shared";
import { RequireScope } from "../auth/scopes.decorator.js";
import { ImportsService } from "./imports.service.js";
import { PlanService } from "../plans/plan.service.js";
import { AuditService } from "../audit/audit.service.js";
import { actor } from "../servers/servers.controller.js";

@Controller("v1/imports")
export class ImportsController {
  constructor(
    private imports: ImportsService,
    private plans: PlanService,
    private audit: AuditService,
  ) {}

  @Post()
  @RequireScope("imports:write")
  async create(@Req() req: Request, @Body() body: unknown) {
    await this.plans.assertCan(req.caller!.orgId, "imports");
    const input = createImportSchema.parse(body);
    const r = await this.imports.start(
      req.caller!.orgId,
      input.serverId,
      input.database,
      input.sourceUrl,
      req.caller!.kind === "user" ? req.caller!.id : undefined,
    );
    await this.audit.log(req.caller!.orgId, "import.start", input.database, { serverId: input.serverId }, actor(req));
    return r;
  }

  @Post("file")
  @RequireScope("imports:write")
  async createFile(
    @Req() req: Request,
    @Query("serverId") serverId?: string,
    @Query("database") database?: string,
    @Query("filename") filename?: string,
  ) {
    await this.plans.assertCan(req.caller!.orgId, "imports");
    if (!serverId || !database || !filename)
      throw new ApiError(422, "VALIDATION_ERROR", "serverId, database, and filename are required");
    const r = await this.imports.startFile(
      req.caller!.orgId,
      serverId,
      database,
      filename,
      req,
      req.caller!.kind === "user" ? req.caller!.id : undefined,
    );
    await this.audit.log(req.caller!.orgId, "import.start", database, { serverId, file: filename.slice(0, 120) }, actor(req));
    return r;
  }

  @Get()
  @RequireScope("imports:read")
  list(@Req() req: Request, @Query("serverId") serverId?: string, @Query("database") database?: string) {
    return this.imports.list(req.caller!.orgId, serverId, database);
  }

  @Get(":id")
  @RequireScope("imports:read")
  get(@Req() req: Request, @Param("id") id: string) {
    return this.imports.get(req.caller!.orgId, id);
  }

  @Get(":id/log")
  @RequireScope("imports:read")
  log(@Req() req: Request, @Param("id") id: string) {
    return this.imports.log(req.caller!.orgId, id);
  }

  @Delete(":id")
  @RequireScope("imports:write")
  async cancel(@Req() req: Request, @Param("id") id: string) {
    const r = await this.imports.cancel(req.caller!.orgId, id);
    await this.audit.log(req.caller!.orgId, "import.cancel", id, undefined, actor(req));
    return r;
  }
}
