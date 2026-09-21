import { Body, Controller, Delete, Get, Param, Patch, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { ApiError } from "@nagadb/shared";
import { RequireScope } from "../auth/scopes.decorator.js";
import { NotificationsService } from "./notifications.service.js";
import { AuditService } from "../audit/audit.service.js";
import { actor } from "../servers/servers.controller.js";

@Controller("v1/notifications")
export class NotificationsController {
  constructor(
    private notifications: NotificationsService,
    private audit: AuditService,
  ) {}

  private uid(req: Request) {
    return req.caller?.kind === "user" ? req.caller.id : undefined;
  }

  @Get()
  list(@Req() req: Request) {
    return this.notifications.list(req.caller!.orgId, this.uid(req));
  }

  @Patch("read-all")
  async readAll(@Req() req: Request) {
    await this.notifications.markAllRead(req.caller!.orgId, this.uid(req));
    return { ok: true };
  }

  @Patch(":id/read")
  async read(@Req() req: Request, @Param("id") id: string) {
    await this.notifications.markRead(req.caller!.orgId, this.uid(req), id);
    return { ok: true };
  }

  @Get("webhooks")
  @RequireScope("clients:read")
  listWebhooks(@Req() req: Request) {
    return this.notifications.listWebhooks(req.caller!.orgId);
  }

  @Post("webhooks")
  @RequireScope("clients:write")
  async createWebhook(@Req() req: Request, @Body() body: unknown) {
    const url = (body as { url?: string })?.url;
    if (typeof url !== "string" || !url.trim()) throw new ApiError(422, "VALIDATION_ERROR", "url required");
    const w = await this.notifications.createWebhook(req.caller!.orgId, url.trim());
    await this.audit.log(req.caller!.orgId, "webhook.create", w.id, { url: w.url }, actor(req));
    return w;
  }

  @Delete("webhooks/:id")
  @RequireScope("clients:write")
  async removeWebhook(@Req() req: Request, @Param("id") id: string) {
    await this.notifications.removeWebhook(req.caller!.orgId, id);
    await this.audit.log(req.caller!.orgId, "webhook.delete", id, undefined, actor(req));
    return { ok: true };
  }
}
