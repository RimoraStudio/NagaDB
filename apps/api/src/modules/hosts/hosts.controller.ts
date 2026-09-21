import { Body, Controller, Delete, Get, Param, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { ApiError, createHostSchema } from "@nagadb/shared";
import { RequireScope } from "../auth/scopes.decorator.js";
import { HostsService } from "./hosts.service.js";
import { AuditService } from "../audit/audit.service.js";
import { actor } from "../servers/servers.controller.js";

@Controller("v1/hosts")
export class HostsController {
  constructor(
    private hosts: HostsService,
    private audit: AuditService,
  ) {}

  @Post()
  @RequireScope("servers:write")
  async create(@Req() req: Request, @Body() body: unknown) {
    const input = createHostSchema.parse(body);
    const h = await this.hosts.create(req.caller!.orgId, input);
    await this.audit.log(req.caller!.orgId, "host.create", h.id, { host: h.host }, actor(req));
    return h;
  }

  @Get()
  @RequireScope("servers:read")
  list(@Req() req: Request) {
    return this.hosts.list(req.caller!.orgId);
  }

  @Get(":id")
  @RequireScope("servers:read")
  async get(@Req() req: Request, @Param("id") id: string) {
    const h = await this.hosts.get(req.caller!.orgId, id);
    const { secretEnc, ...rest } = h;
    return rest;
  }

  @Delete(":id")
  @RequireScope("servers:write")
  async remove(@Req() req: Request, @Param("id") id: string) {
    await this.hosts.remove(req.caller!.orgId, id);
    await this.audit.log(req.caller!.orgId, "host.delete", id, undefined, actor(req));
    return { ok: true };
  }

  @Post(":id/test")
  @RequireScope("servers:read")
  test(@Req() req: Request, @Param("id") id: string) {
    return this.hosts.test(req.caller!.orgId, id);
  }

  @Get(":id/metrics")
  @RequireScope("servers:read")
  metrics(@Req() req: Request, @Param("id") id: string) {
    return this.hosts.metrics(req.caller!.orgId, id);
  }

  @Post(":id/provision")
  @RequireScope("servers:write")
  async provision(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const b = (body ?? {}) as { reuse?: unknown; env?: unknown };
    const env =
      b.env === undefined || b.env === null
        ? undefined
        : typeof b.env === "string" && ["dev", "staging", "prod", "other"].includes(b.env)
          ? b.env
          : (() => {
              throw new ApiError(422, "VALIDATION_ERROR", "env must be dev, staging, prod, or other");
            })();
    const r = await this.hosts.provision(req.caller!.orgId, id, { reuse: b.reuse === true, env });
    await this.audit.log(req.caller!.orgId, "host.provision", id, { serverId: r.server.id, reused: r.reused }, actor(req));
    return r;
  }
}
