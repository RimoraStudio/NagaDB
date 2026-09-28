import { Body, Controller, Get, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { loginSchema } from "@nagadb/shared";
import { z } from "zod";
import { AuthService } from "./auth.service.js";
import { AuditService } from "../audit/audit.service.js";
import { Public } from "./public.decorator.js";

@Controller("v1/auth")
export class AuthController {
  constructor(
    private auth: AuthService,
    private audit: AuditService,
  ) {}

  @Post("login")
  @Public()
  async login(@Body() body: unknown) {
    const input = loginSchema.parse(body);
    const r = await this.auth.login(input.email, input.password);
    await this.audit.log(r.user.orgId, "user.login", r.user.id, undefined, `user:${r.user.id}`);
    return r;
  }

  @Post("logout")
  logout(@Req() req: Request) {
    const token = req.headers.authorization?.slice(7);
    if (token) this.auth.logout(token);
    return { ok: true };
  }

  @Get("me")
  me(@Req() req: Request) {
    return { caller: req.caller };
  }

  @Get("orgs")
  orgs(@Req() req: Request) {
    return this.auth.listOrgs(req.caller!.id);
  }

  @Post("switch")
  async switch(@Req() req: Request, @Body() body: unknown) {
    const { orgId } = z.object({ orgId: z.string().uuid() }).parse(body);
    const r = await this.auth.switchOrg(req.caller!.id, orgId);
    await this.audit.log(req.caller!.orgId, "org.switch", r.user.id, { targetOrgId: orgId }, `user:${r.user.id}`);
    return r;
  }
}
