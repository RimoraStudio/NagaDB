import { Body, Controller, Get, Param, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { PLANS } from "@nagadb/shared";
import { BillingService } from "./billing.service.js";
import { RequireScope } from "../auth/scopes.decorator.js";

@Controller("v1/billing")
export class BillingController {
  constructor(private billing: BillingService) {}

  @Post("checkout")
  @RequireScope("billing:write")
  checkout(@Req() req: Request, @Body() body: unknown) {
    const { plan } = z.object({ plan: z.enum(["team", "business", "enterprise"]) }).parse(body);
    const caller = req.caller!;
    return this.billing.createCheckout(caller.orgId, plan, `${caller.kind}:${caller.id}`);
  }

  @Get("checkout/:id")
  @RequireScope("billing:read")
  status(@Req() req: Request, @Param("id") id: string) {
    return this.billing.getCheckout(req.caller!.orgId, id);
  }

  @Post("checkout/:id/check")
  @RequireScope("billing:write")
  check(@Req() req: Request, @Param("id") id: string) {
    const caller = req.caller!;
    return this.billing.checkCheckout(caller.orgId, id, `${caller.kind}:${caller.id}`);
  }

  @Post("change-plan")
  @RequireScope("billing:write")
  changePlan(@Req() req: Request, @Body() body: unknown) {
    const { plan } = z.object({ plan: z.enum(PLANS) }).parse(body);
    const caller = req.caller!;
    return this.billing.changePlan(caller.orgId, plan, `${caller.kind}:${caller.id}`);
  }
}
