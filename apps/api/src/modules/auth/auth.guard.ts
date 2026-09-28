import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { and, eq } from "drizzle-orm";
import { ApiError, scopeAllows, type ScopeName } from "@nagadb/shared";
import { db, schema } from "../../registry/db.js";
import { AuthService } from "./auth.service.js";
import { REQUIRED_SCOPE } from "./scopes.decorator.js";
import { IS_PUBLIC } from "./public.decorator.js";
import { AuditService } from "../audit/audit.service.js";

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private auth: AuthService,
    private reflector: Reflector,
    private audit: AuditService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    const req = ctx.switchToHttp().getRequest<Request>();

    const apiKey = req.headers["x-api-key"];
    const bearer = req.headers.authorization?.startsWith("Bearer ")
      ? req.headers.authorization.slice(7)
      : undefined;

    let caller = null;
    if (typeof apiKey === "string") caller = await this.auth.resolveApiKey(apiKey);
    else if (bearer) caller = await this.auth.resolveSession(bearer);

    if (isPublic) {
      if (caller) req.caller = caller;
      return true;
    }

    if (!caller) {
      await this.audit.log(null, "auth.failed", req.path, { ip: req.ip });
      throw new UnauthorizedException({ error: "unauthorized", code: "UNAUTHORIZED" });
    }
    req.caller = caller;

    if (!caller.isAdmin) {
      const [m] = await db.select().from(schema.settings).where(eq(schema.settings.key, "maintenance_mode"));
      if (m?.value === "1") {
        const [msg] = await db.select().from(schema.settings).where(eq(schema.settings.key, "maintenance_message"));
        throw new ApiError(503, "MAINTENANCE", msg?.value || "service is under maintenance");
      }
    }

    const required = this.reflector.getAllAndOverride<ScopeName | undefined>(REQUIRED_SCOPE, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    let targetServerId =
      typeof req.params.id === "string" ? req.params.id :
      typeof (req.body as any)?.serverId === "string" ? (req.body as any).serverId :
      typeof req.query.serverId === "string" ? req.query.serverId : undefined;
    let targetDatabaseKey = typeof req.params.key === "string" ? req.params.key : undefined;
    let databaseName = req.params.name ?? (req.body as any)?.database ?? req.query.database;
    if (required?.startsWith("imports:") && typeof req.params.id === "string") {
      const [job] = await db
        .select({ serverId: schema.importJobs.serverId, database: schema.importJobs.database })
        .from(schema.importJobs)
        .where(and(eq(schema.importJobs.id, req.params.id), eq(schema.importJobs.orgId, caller.orgId)));
      if (job) {
        targetServerId = job.serverId;
        databaseName = job.database;
      }
    }
    if (targetServerId && !targetDatabaseKey && typeof databaseName === "string") {
      const [managed] = await db
        .select({ key: schema.databases.key })
        .from(schema.databases)
        .where(and(
          eq(schema.databases.orgId, caller.orgId),
          eq(schema.databases.serverId, targetServerId),
          eq(schema.databases.database, databaseName),
        ));
      targetDatabaseKey = managed?.key;
    }
    if (required && !scopeAllows(caller.scopes, required, { serverId: targetServerId, dbKey: targetDatabaseKey })) {
      throw new ForbiddenException({ error: "forbidden", code: "FORBIDDEN" });
    }
    return true;
  }
}
