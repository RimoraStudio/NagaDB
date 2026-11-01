import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  redirect,
  RouterProvider,
} from "@tanstack/react-router";
import "./index.css";
import { Layout } from "./Layout";
import { get, getToken, initEdition, isCommunity } from "./api";
import { LoginPage } from "./pages/Login";
import { DashboardPage } from "./pages/Dashboard";
import { ServersPage } from "./pages/Servers";
import { HostsPage } from "./pages/Hosts";
import { ServerDetailPage } from "./pages/ServerDetail";
import { NewServerPage } from "./pages/ServerNew";
import { DatabasesPage } from "./pages/Databases";
import { DatabaseDetailPage } from "./pages/DatabaseDetail";
import { ImportsPage } from "./pages/Imports";
import { UsersPage } from "./pages/Users";
import { TeamsPage, TeamDetailPage } from "./pages/Teams";
import { UserDetailPage } from "./pages/UserDetail";
import { AccessEditorPage } from "./pages/AccessEditor";
import { ClientsPage } from "./pages/Clients";
import { AuditPage } from "./pages/Audit";
import { OrgPage } from "./pages/Org";
import { BillingPage } from "./pages/Billing";
import { AdminLayout } from "./AdminLayout";
import { AdminOverviewPage } from "./pages/AdminOverview";
import { AdminOrgsPage } from "./pages/AdminOrgs";
import { AdminOrgDetailPage } from "./pages/AdminOrgDetail";
import { AdminBillingPage } from "./pages/AdminBilling";
import { AdminPlansPage } from "./pages/AdminPlans";
import { AdminSystemPage } from "./pages/AdminSystem";
import { AdminUsersPage } from "./pages/AdminUsers";
import { AdminServersPage } from "./pages/AdminServers";
import { AdminDatabasesPage } from "./pages/AdminDatabases";
import { AdminAuditPage } from "./pages/AdminAudit";
import { AdminSettingsPage } from "./pages/AdminSettings";
import { MemberInvitePage } from "./pages/MemberInvite";
import { LandingPage } from "./pages/Landing";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { toast } from "sonner";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
    mutations: {
      onError: (e: any) => toast.error(e.message ?? "Request failed", { description: e.code }),
    },
  },
});

function guard() {
  if (!getToken()) throw redirect({ to: "/login" });
}

const rootRoute = createRootRoute({ component: Outlet });
const landingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: LandingPage,
  beforeLoad: () => {
    if (isCommunity()) throw redirect({ to: "/dashboard" });
  },
});
const loginRoute = createRoute({ getParentRoute: () => rootRoute, path: "/login", component: LoginPage });
const memberInviteRoute = createRoute({ getParentRoute: () => rootRoute, path: "/member-invites/$token", component: MemberInvitePage });

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "dashboard",
  component: Layout,
  beforeLoad: guard,
});
const dashboardRoute = createRoute({ getParentRoute: () => appRoute, path: "/", component: DashboardPage });
const serversRoute = createRoute({ getParentRoute: () => appRoute, path: "/servers", component: ServersPage });
const serverNewRoute = createRoute({ getParentRoute: () => appRoute, path: "/servers/new", component: NewServerPage });
const serverDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/servers/$id",
  component: ServerDetailPage,
  validateSearch: (s: Record<string, unknown>) => ({ tab: (s.tab as string) || "overview", ...(s.db ? { db: s.db as string } : {}) }),
});
const hostsRoute = createRoute({ getParentRoute: () => appRoute, path: "/hosts", component: HostsPage });
const databasesRoute = createRoute({ getParentRoute: () => appRoute, path: "/databases", component: DatabasesPage });
const databaseDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/databases/$key",
  component: DatabaseDetailPage,
  validateSearch: (s: Record<string, unknown>) => ({
    tab: (s.tab as string) || "overview",
    ...(s.collection ? { collection: s.collection as string } : {}),
    ...(s.t ? { t: s.t as string } : {}),
    ...(s.b ? { b: s.b as string } : {}),
    ...(s.s ? { s: s.s as string } : {}),
  }),
});
const importsRoute = createRoute({ getParentRoute: () => appRoute, path: "/imports", component: ImportsPage });
const usersRoute = createRoute({ getParentRoute: () => appRoute, path: "/users", component: UsersPage });
const userDetailRoute = createRoute({ getParentRoute: () => appRoute, path: "/users/$id", component: UserDetailPage });
const teamsRoute = createRoute({ getParentRoute: () => appRoute, path: "/teams", component: TeamsPage });
const teamDetailRoute = createRoute({ getParentRoute: () => appRoute, path: "/teams/$id", component: TeamDetailPage });
const accessEditorRoute = createRoute({ getParentRoute: () => appRoute, path: "/access/$type/$id", component: AccessEditorPage });
const clientsRoute = createRoute({ getParentRoute: () => appRoute, path: "/clients", component: ClientsPage });
const auditRoute = createRoute({ getParentRoute: () => appRoute, path: "/audit", component: AuditPage });
const orgRoute = createRoute({ getParentRoute: () => appRoute, path: "/org", component: OrgPage });
const billingRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/billing",
  component: BillingPage,
  beforeLoad: () => {
    if (isCommunity()) throw redirect({ to: "/dashboard/org" });
  },
});

const adminRoot = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin",
  component: AdminLayout,
  beforeLoad: async () => {
    if (!getToken()) throw redirect({ to: "/login" });
    const me = await get("/v1/auth/me").catch(() => null);
    if (!me?.caller?.isAdmin) throw redirect({ to: "/dashboard" });
  },
});
const adminOverviewRoute = createRoute({ getParentRoute: () => adminRoot, path: "/", component: AdminOverviewPage });
const adminOrgsRoute = createRoute({ getParentRoute: () => adminRoot, path: "/orgs", component: AdminOrgsPage });
const adminOrgDetailRoute = createRoute({ getParentRoute: () => adminRoot, path: "/orgs/$id", component: AdminOrgDetailPage });
const adminBillingRoute = createRoute({ getParentRoute: () => adminRoot, path: "/billing", component: AdminBillingPage });
const adminPlansRoute = createRoute({ getParentRoute: () => adminRoot, path: "/plans", component: AdminPlansPage });
const adminSystemRoute = createRoute({ getParentRoute: () => adminRoot, path: "/system", component: AdminSystemPage });
const adminUsersRoute = createRoute({ getParentRoute: () => adminRoot, path: "/users", component: AdminUsersPage });
const adminServersRoute = createRoute({ getParentRoute: () => adminRoot, path: "/servers", component: AdminServersPage });
const adminDatabasesRoute = createRoute({ getParentRoute: () => adminRoot, path: "/databases", component: AdminDatabasesPage });
const adminAuditRoute = createRoute({ getParentRoute: () => adminRoot, path: "/audit", component: AdminAuditPage });
const adminSettingsRoute = createRoute({ getParentRoute: () => adminRoot, path: "/settings", component: AdminSettingsPage });
const adminRedirectRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/dashboard/admin",
  beforeLoad: () => {
    throw redirect({ to: "/admin" });
  },
});

const router = createRouter({
  routeTree: rootRoute.addChildren([
    landingRoute,
    loginRoute,
    memberInviteRoute,
    adminRedirectRoute,
    adminRoot.addChildren([
      adminOverviewRoute,
      adminOrgsRoute,
      adminOrgDetailRoute,
      adminBillingRoute,
      adminPlansRoute,
      adminSystemRoute,
      adminUsersRoute,
      adminServersRoute,
      adminDatabasesRoute,
      adminAuditRoute,
      adminSettingsRoute,
    ]),
    appRoute.addChildren([
      dashboardRoute,
      serversRoute,
      serverNewRoute,
      serverDetailRoute,
      hostsRoute,
      databasesRoute,
      databaseDetailRoute,
      importsRoute,
      usersRoute,
      userDetailRoute,
      teamsRoute,
      teamDetailRoute,
      accessEditorRoute,
      clientsRoute,
      auditRoute,
      orgRoute,
      billingRoute,
    ]),
  ]),
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

await initEdition();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router} />
        <Toaster position="bottom-right" />
      </TooltipProvider>
    </QueryClientProvider>
  </StrictMode>,
);

