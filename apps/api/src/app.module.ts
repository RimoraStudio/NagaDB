import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { AuthGuard } from "./modules/auth/auth.guard.js";
import { AuthService } from "./modules/auth/auth.service.js";
import { AuthController } from "./modules/auth/auth.controller.js";
import { AuditService } from "./modules/audit/audit.service.js";
import { PlanService } from "./modules/plans/plan.service.js";
import { ServersService } from "./modules/servers/servers.service.js";
import { MetricsService } from "./modules/servers/metrics.service.js";
import { ServersController } from "./modules/servers/servers.controller.js";
import { DatabasesService } from "./modules/databases/databases.service.js";
import { DatabasesController } from "./modules/databases/databases.controller.js";
import { ImportsService } from "./modules/imports/imports.service.js";
import { ImportsController } from "./modules/imports/imports.controller.js";
import { ApiClientsController } from "./modules/apiclients/apiclients.controller.js";
import { UsersController } from "./modules/users/users.controller.js";
import { TeamsController } from "./modules/users/teams.controller.js";
import { OrgsController } from "./modules/orgs/orgs.controller.js";
import { AdminController } from "./modules/admin/admin.controller.js";
import { OrgMemberInvitesController } from "./modules/admin/org-member-invites.controller.js";
import { NotificationsService } from "./modules/notifications/notifications.service.js";
import { NotificationsController } from "./modules/notifications/notifications.controller.js";
import { JobsService } from "./modules/jobs/jobs.service.js";
import { HostsService } from "./modules/hosts/hosts.service.js";
import { HostsController } from "./modules/hosts/hosts.controller.js";
import { BillingService } from "./modules/billing/billing.service.js";
import { BillingController } from "./modules/billing/billing.controller.js";
import { SchedulerService } from "./modules/scheduler/scheduler.service.js";
import { MongoDatabasesService } from "./modules/databases/mongo-databases.service.js";
import { RedisDatabasesService } from "./modules/databases/redis-databases.service.js";
import { ErrorFilter } from "./common/error.filter.js";

@Module({
  controllers: [
    AuthController,
    OrgsController,
    ServersController,
    DatabasesController,
    ImportsController,
    ApiClientsController,
    UsersController,
    TeamsController,
    AdminController,
    OrgMemberInvitesController,
    NotificationsController,
    HostsController,
    BillingController,
  ],
  providers: [
    AuthService,
    SchedulerService,
    AuditService,
    PlanService,
    ServersService,
    MetricsService,
    DatabasesService,
    MongoDatabasesService,
    RedisDatabasesService,
    ImportsService,
    JobsService,
    NotificationsService,
    HostsService,
    BillingService,
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: ErrorFilter },
  ],
})
export class AppModule {}
