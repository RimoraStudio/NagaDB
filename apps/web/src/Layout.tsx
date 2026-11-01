import { useEffect, useRef, useState } from "react";
import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  Archive,
  ArrowLeft,
  Database,
  FileStack,
  KeyRound,
  ListChecks,
  Server,
  Users,
  LogOut,
  Boxes,
  UserCog,
  AlertTriangle,
  Activity,
  Wrench,
  Puzzle,
  Terminal,
  Table2,
  GitBranch,
  Layers,
  Camera,
  Gauge,
  Settings,
  CreditCard,
  ChevronsUpDown,
  ChevronRight,
  Plus,
  Copy,
  Check,
  CheckCheck,
  Search,
  Bell,
  Cable,
  ServerCog,
  Shield,
  Download,
  X,
  BookOpen,
} from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { post, get, patch, setToken, isCommunity, getMaintenance } from "./api";
import { ThemeToggle } from "./theme";
import { TableNav } from "./components/TableNav";
import { ConnString } from "./pages/DatabaseDetail";
import { MaintenanceScreen } from "./pages/Maintenance";
import { EngineIcon, engineIconFor } from "./pages/Servers";
import { Button, EngineLogo, Field, Input, MiniSelect, Modal, StatusDot } from "./components/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import clsx from "clsx";
import { scopeAllows, type ScopeName } from "@nagadb/shared";

const NAV_GROUPS = [
  {
    label: "Workspace",
    items: [
      { to: "/dashboard", label: "Overview", icon: Activity, count: undefined },
      { to: "/dashboard/servers", label: "Servers", icon: Server, count: "servers" },
      { to: "/dashboard/hosts", label: "Hosts", icon: ServerCog, count: undefined },
      { to: "/dashboard/databases", label: "Databases", icon: Database, count: "databases" },
      { to: "/dashboard/imports", label: "Imports", icon: FileStack, count: "imports" },
    ],
  },
  {
    label: "Organization",
    items: [
      { to: "/dashboard/users", label: "Members", icon: Users, count: undefined },
      { to: "/dashboard/teams", label: "Teams", icon: UserCog, count: undefined },
      { to: "/dashboard/clients", label: "API Keys", icon: KeyRound, count: undefined },
      { to: "/dashboard/audit", label: "Audit Log", icon: ListChecks, count: undefined },
      { to: "/dashboard/billing", label: "Billing", icon: CreditCard, count: undefined, billing: true },
      { to: "/admin", label: "Admin", icon: Shield, count: undefined, adminOnly: true },
    ],
  },
] as const;

const NAV_SCOPES: Record<string, ScopeName> = {
  "/dashboard/databases": "databases:read",
  "/dashboard/imports": "imports:read",
  "/dashboard/users": "users:read",
  "/dashboard/teams": "users:read",
  "/dashboard/clients": "clients:read",
  "/dashboard/audit": "audit:read",
};

const hasScope = (granted: string[], scope: string) => granted.some((value) => value === "*" || value === scope || value.startsWith(`${scope}@`));
const hasNavScope = (granted: string[], scope: ScopeName) => {
  if (scopeAllows(granted, scope)) return true;
  const sources = scope === "databases:read"
    ? ["servers:read@server:", "servers:write@server:", "databases:read@server:", "databases:write@server:", "databases:read@db:", "databases:write@db:"]
    : scope === "imports:read"
      ? ["servers:read@server:", "servers:write@server:", "databases:read@server:", "databases:write@server:", "databases:read@db:", "databases:write@db:"]
      : [];
  return granted.some((value) => sources.some((prefix) => value.startsWith(prefix)));
};

const SERVER_NAV = [
  { tab: "overview", label: "Overview", icon: Server },
  { tab: "all", label: "Databases", icon: Database },
  { tab: "roles", label: "Roles", icon: UserCog },
  { tab: "activity", label: "Activity", icon: Activity },
  { tab: "ops", label: "Ops", icon: Wrench },
  { tab: "sql", label: "SQL", icon: Terminal },
  { tab: "orphans", label: "Orphans", icon: AlertTriangle },
  { tab: "settings", label: "Settings", icon: Settings },
] as const;

const DB_NAV = [
  { tab: "overview", label: "Overview", icon: Database },
  { tab: "branches", label: "Branches", icon: GitBranch },
  { tab: "backups", label: "Backups", icon: Archive },
  { tab: "snapshots", label: "Snapshots", icon: Camera },
  { tab: "insights", label: "Insights", icon: Gauge },
  { tab: "tables", label: "Tables", icon: Table2 },
  { tab: "schemas", label: "Schemas", icon: Layers },
  { tab: "sql", label: "SQL", icon: Terminal },
  { tab: "roles", label: "Roles", icon: UserCog },
  { tab: "extensions", label: "Extensions", icon: Puzzle },
  { tab: "activity", label: "Activity", icon: Activity },
  { tab: "ops", label: "Ops", icon: Wrench },
  { tab: "settings", label: "Settings", icon: Settings },
] as const;

const MONGO_SERVER_NAV = [
  { tab: "overview", label: "Overview", icon: Server },
  { tab: "all", label: "Databases", icon: Database },
  { tab: "settings", label: "Settings", icon: Settings },
] as const;

const REDIS_SERVER_NAV = [
  { tab: "overview", label: "Overview", icon: Server },
  { tab: "all", label: "Databases", icon: Database },
  { tab: "keys", label: "Key browser", icon: KeyRound },
  { tab: "settings", label: "Settings", icon: Settings },
] as const;

const REDIS_DB_NAV = [
  { tab: "overview", label: "Overview", icon: Database },
  { tab: "keys", label: "Keys & values", icon: KeyRound },
  { tab: "cli", label: "Command console", icon: Terminal },
] as const;

const MONGO_DB_NAV = [
  { tab: "overview", label: "Overview", icon: Database },
  { tab: "documents", label: "Documents", icon: BookOpen },
  { tab: "indexes", label: "Indexes", icon: ListChecks },
  { tab: "branches", label: "Branches", icon: GitBranch },
  { tab: "roles", label: "Roles", icon: UserCog },
] as const;

export function Layout() {
  const { location } = useRouterState();
  const serverMatch = location.pathname.match(/^\/dashboard\/servers\/([^/]+)/);
  const databaseMatch = location.pathname.match(/^\/dashboard\/databases\/([^/]+)/);
  const serverId = serverMatch?.[1];
  const databaseKey = databaseMatch?.[1];
  const tab = (location.search as any)?.tab;
  const collectionName = (location.search as any)?.collection as string | undefined;

  useEffect(() => {
    if ("Notification" in window && Notification.permission === "default")
      void Notification.requestPermission();
  }, []);
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: () => get("/v1/auth/me") });
  const { data: org } = useQuery({ queryKey: ["org"], queryFn: () => get("/v1/org") });
  const { data: servers } = useQuery({ queryKey: ["servers"], queryFn: () => get("/v1/servers") });
  const { data: server } = useQuery({
    queryKey: ["server", serverId],
    queryFn: () => get(`/v1/servers/${serverId}`),
    enabled: !!serverId,
  });
  const { data: database } = useQuery({
    queryKey: ["database", databaseKey],
    queryFn: () => get(`/v1/databases/${databaseKey}`),
    enabled: !!databaseKey,
  });
  const serverNav = server?.engine === "mongodb" ? MONGO_SERVER_NAV : server?.engine === "redis" ? REDIS_SERVER_NAV : SERVER_NAV;
  const databaseNav = database?.engine === "mongodb" ? MONGO_DB_NAV : database?.engine === "redis" ? REDIS_DB_NAV : DB_NAV;
  const [connOpen, setConnOpen] = useState(false);
  const [connDbKey, setConnDbKey] = useState<string>();
  const [connUser, setConnUser] = useState<string>();
  const [connUserId, setConnUserId] = useState<string>();
  const { data: connDb } = useQuery({
    queryKey: ["database", connDbKey],
    queryFn: () => get(`/v1/databases/${connDbKey}`),
    enabled: !!connDbKey && connOpen,
  });
  const { data: connDbUsers } = useQuery({
    queryKey: ["dbusers", connDbKey ?? database?.key],
    queryFn: () => get(`/v1/databases/${connDbKey ?? database?.key}/users`),
    enabled: connOpen && !!(connDbKey ?? database?.key) && database?.engine !== "redis",
  });
  const { data: allDbs } = useQuery({
    queryKey: ["databases", "all"],
    queryFn: () => get("/v1/databases?branches=1"),
    enabled: connOpen && database?.engine !== "redis",
  });
  const { data: databases } = useQuery({ queryKey: ["databases"], queryFn: () => get("/v1/databases") });
  const { data: switcherDatabases } = useQuery({
    queryKey: ["databases", "switcher"],
    queryFn: () => get("/v1/databases?branches=1"),
    enabled: !!databaseKey,
  });
  const { data: branches } = useQuery({
    queryKey: ["branches", databaseKey],
    queryFn: () => get(`/v1/databases/${databaseKey}/branches`),
    enabled: !!databaseKey && !!database && database.engine !== "redis",
  });
  const { data: imports } = useQuery({ queryKey: ["imports"], queryFn: () => get("/v1/imports") });
  const { data: metrics } = useQuery({
    queryKey: ["metrics"],
    queryFn: () => get("/v1/metrics"),
    refetchInterval: 30000,
  });
  const { data: meta } = useQuery({
    queryKey: ["meta"],
    queryFn: () => get("/v1/meta"),
    refetchInterval: 30000,
  });
  const latestRelease = meta?.edition === "community" ? meta.latestRelease : null;
  const hasUpdate = !!latestRelease?.version && isNewerVersion(latestRelease.version, meta?.version);
  const [dismissedUpdate, setDismissedUpdate] = useState(() => localStorage.getItem("nagadb-dismissed-update") ?? "");
  const [changelogOpen, setChangelogOpen] = useState(false);
  const logout = useMutation({
    mutationFn: () => post("/v1/auth/logout"),
    onSettled: () => {
      setToken(null);
      location.href = "/login";
    },
  });

  const counts: Record<string, number | undefined> = {
    servers: servers?.length,
    databases: databases?.filter((t: any) => t.status !== "deprovisioned").length,
    imports: imports?.filter((j: any) => j.status === "running").length,
  };

  const healthy = metrics?.filter((m: any) => m.status === "ok").length ?? 0;
  const total = metrics?.length ?? 0;
  const fleetOk = total > 0 && healthy === total;

  const maint = meta?.maintenance ?? getMaintenance();
  if (maint.enabled && me && !me.caller?.isAdmin) {
    return <MaintenanceScreen message={maint.message} />;
  }

  const crumbs: { label: string; to?: string }[] = [];
  if (serverId) {
    const tabLabel = serverNav.find((n) => n.tab === (tab ?? "overview"))?.label;
    crumbs.push(
      { label: "Servers", to: "/dashboard/servers" },
      { label: server?.name ?? "…" },
      ...(tabLabel && tabLabel !== "Overview" ? [{ label: tabLabel }] : []),
    );
  } else if (databaseKey) {
    const tabLabel = databaseNav.find((n) => n.tab === (tab ?? "overview"))?.label;
    crumbs.push(
      { label: "Databases", to: "/dashboard/databases" },
      { label: database?.key ?? "…" },
      ...(tabLabel && tabLabel !== "Overview" ? [{ label: tabLabel }] : []),
      ...(database?.engine === "mongodb" && (tab === "documents" || tab === "indexes") && collectionName ? [{ label: collectionName }] : []),
    );
  } else {
    const n = NAV_GROUPS.flatMap((g) => [...g.items] as { to: string; label: string }[]).find((n) =>
      n.to === "/dashboard" ? location.pathname === n.to : location.pathname.startsWith(n.to),
    );
    crumbs.push({ label: n?.label ?? "Overview" });
  }

  return (
    <div className="flex h-full">
      <aside className="flex w-56 flex-col border-r border-border bg-surface" aria-label="Primary">
        <Link to="/dashboard" className="flex items-center gap-2.5 px-4 pb-1 pt-5">
          <img src="/logo.png" alt="NagaDB" className="h-6 w-6 object-contain" />
          <div>
            <div className="text-[14px] font-semibold tracking-tight">NagaDB</div>
            <div className="text-[10px] leading-none text-faint">control plane</div>
          </div>
        </Link>

        {databaseKey ? (
          <nav className="mt-5 flex-1 space-y-0.5 px-3">
            <Link
              to="/dashboard/databases"
              className="group mb-2 flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] text-muted transition-colors hover:text-text"
            >
              <ArrowLeft className="h-4 w-4" /> Databases
            </Link>
            <div className="pb-2 pt-1">
              <DatabasePicker database={database} databases={switcherDatabases ?? []} currentKey={databaseKey} tab={tab ?? "overview"} />
              {database && (
                <div className="-mx-2.5 mt-2.5 border-y border-line px-2.5 py-2">
                  <Button
                    variant="outline"
                    className="w-full justify-center rounded-none! border-accent/40! text-accent hover:bg-accent/10! hover:border-accent/60!"
                    onClick={() => setConnOpen(true)}
                  >
                    <Cable className="h-3.5 w-3.5" /> Connect
                  </Button>
                </div>
              )}
              {database && (
                <Modal
                    open={connOpen}
                    onClose={() => {
                      setConnOpen(false);
                      setConnDbKey(undefined);
                      setConnUser(undefined);
                      setConnUserId(undefined);
                    }}
                    title={database.engine === "redis" ? "Connect to Redis" : database.engine === "mongodb" ? "Connect to MongoDB" : "Connect"}
                  >
                    {database.engine === "redis" ? (
                      <RedisConnectPanel database={database} />
                    ) : database.engine === "mongodb" ? (
                      <MongoConnectPanel
                        key={connDbKey ?? database.key}
                        open={connOpen}
                        database={connDb ?? database}
                        users={(connDbUsers ?? []) as any[]}
                        canReadSecrets={scopeAllows(me?.caller?.scopes ?? [], "secrets:read", { serverId: database.serverId, dbKey: connDbKey ?? database.key })}
                        canWrite={scopeAllows(me?.caller?.scopes ?? [], "databases:write", { serverId: database.serverId, dbKey: connDbKey ?? database.key }) && !database.readOnly}
                      />
                    ) : <div className="w-full min-w-0 overflow-hidden">
                      {(() => {
                        const target = connDb ?? database;
                        const serverDbs = (allDbs ?? []).filter(
                          (d: any) => d.serverId === database.serverId && d.status === "active",
                        );
                        const user = connUser ?? target.user;
                        const extraUsers = (connDbUsers ?? []) as any[];
                        const levelLabel: Record<string, string> = {
                          read: "read only",
                          readwrite: "read/write",
                          all: "full access",
                        };
                        const detailRows: [string, string][] = [
                          ["host", target.host],
                          ["port", String(target.port)],
                          ["database", target.database],
                          ["user", user],
                          ["ssl", target.ssl],
                        ];
                        return (
                          <div className="space-y-4">
                            <div className="grid grid-cols-2 gap-3">
                              <Field label="Branch">
                                <MiniSelect
                                  className="w-full"
                                  value={target.key}
                                  options={serverDbs.map((d: any) => ({
                                    v: d.key,
                                    label: d.parentId ? `${d.key} (branch)` : `${d.key} (main)`,
                                  }))}
                                  onChange={(k) => {
                                    setConnDbKey(k);
                                    setConnUser(undefined);
                                    setConnUserId(undefined);
                                  }}
                                />
                              </Field>
                              <Field label="User">
                                <MiniSelect
                                  className="w-full"
                                  value={user}
                                  options={[
                                    { v: target.user, label: `${target.user} · owner` },
                                    ...extraUsers.map((u) => ({
                                      v: u.name,
                                      label: `${u.name} · ${levelLabel[u.level] ?? u.level}`,
                                    })),
                                  ]}
                                  onChange={(v) => {
                                    setConnUser(v);
                                    setConnUserId(extraUsers.find((u) => u.name === v)?.id);
                                  }}
                                />
                              </Field>
                            </div>

                            <div>
                              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
                                Connection string
                              </div>
                              <ConnString dbKey={target.key} c={{ ...target, user }} userId={connUserId} />
                            </div>

                            <div className="overflow-hidden rounded-md border border-line">
                              {detailRows.map(([k, v], i) => (
                                <div
                                  key={k}
                                  className={clsx(
                                    "flex items-center justify-between px-3 py-1.5 font-mono text-[11px]",
                                    i > 0 && "border-t border-line/60",
                                  )}
                                >
                                  <span className="shrink-0 text-faint">{k}</span>
                                  <span className="min-w-0 truncate pl-4 text-right text-muted" title={v}>{v}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })()}
                    </div>}
                  </Modal>
              )}
            </div>
            {databaseNav.filter((n) => n.tab === "overview" || n.tab === "branches").map((n) => {
              const active = (tab ?? "overview") === n.tab;
              return (
                <Link
                  key={n.tab}
                  to="/dashboard/databases/$key"
                  params={{ key: databaseKey }}
                  search={{ tab: n.tab }}
                  className={clsx(
                    "group flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition-all duration-150",
                    active ? "bg-surface2 font-medium text-text" : "text-muted hover:text-text",
                  )}
                >
                  <n.icon
                    className={clsx("h-4 w-4 transition-colors", active ? "text-accent" : "text-faint group-hover:text-muted")}
                  />
                  {n.label}
                </Link>
              );
            })}

            <div className="my-3 border-t border-border" />

            {database?.engine !== "redis" && (
              <DbPicker database={database} branches={branches ?? []} currentKey={databaseKey} tab={tab ?? "overview"} />
            )}
            {databaseNav.filter((n) => n.tab !== "overview" && n.tab !== "branches").map((n) => {
              const active = (tab ?? "overview") === n.tab;
              return (
                <Link
                  key={n.tab}
                  to="/dashboard/databases/$key"
                  params={{ key: databaseKey }}
                  search={{
                    tab: n.tab,
                    ...(database?.engine === "mongodb" && (n.tab === "documents" || n.tab === "indexes") && collectionName ? { collection: collectionName } : {}),
                  }}
                  className={clsx(
                    "group flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition-all duration-150",
                    active ? "bg-surface2 font-medium text-text" : "text-muted hover:text-text",
                  )}
                >
                  <n.icon
                    className={clsx("h-4 w-4 transition-colors", active ? "text-accent" : "text-faint group-hover:text-muted")}
                  />
                  {n.label}
                </Link>
              );
            })}
          </nav>
        ) : serverId ? (
          <nav className="mt-5 flex-1 space-y-0.5 px-3">
            <Link
              to="/dashboard/servers"
              className="group mb-2 flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] text-muted transition-colors hover:text-text"
            >
              <ArrowLeft className="h-4 w-4" /> Fleet
            </Link>
            <div className="px-2.5 pb-2 pt-1">
              <div className="flex items-center gap-2">
                <span className="relative flex h-4 w-4 shrink-0 self-center">
                  {engineIconFor(server?.engine ?? "postgres") ? (
                    <EngineIcon icon={engineIconFor(server?.engine ?? "postgres")!} className="h-4 w-4" />
                  ) : (
                    <EngineLogo engine={server?.engine ?? "postgres"} />
                  )}
                  <span className="absolute -bottom-0.5 -right-0.5 flex [&_.status-dot]:h-2 [&_.status-dot]:w-2 [&_.status-dot]:ring-1 [&_.status-dot]:ring-panel">
                    <StatusDot
                      status={server?.status === "ok" ? "ok" : server?.status === "unreachable" ? "bad" : "unknown"}
                      live={server?.status === "ok"}
                    />
                  </span>
                </span>
                <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{server?.name ?? "…"}</span>
              </div>
            </div>
            <div className="px-2.5 pb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">Server</div>
            {serverNav.map((n) => {
              const active = (tab ?? "overview") === n.tab;
              return (
                <Link
                  key={n.tab}
                  to="/dashboard/servers/$id"
                  params={{ id: serverId }}
                  search={{ tab: n.tab }}
                  className={clsx(
                    "group flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition-all duration-150",
                    active ? "bg-surface2 font-medium text-text" : "text-muted hover:text-text",
                  )}
                >
                  <n.icon
                    className={clsx(
                      "h-4 w-4 transition-colors",
                      active ? "text-accent" : "text-faint group-hover:text-muted",
                    )}
                  />
                  {n.label}
                </Link>
              );
            })}
          </nav>
        ) : (
          <nav className="mt-4 flex-1 space-y-5 overflow-y-auto px-3">
            {NAV_GROUPS.map((g) => (
              <div key={g.label}>
                <div className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">
                  {g.label}
                </div>
                <div className="space-y-0.5">
                  {g.items.filter(
                    (n) =>
                      (!NAV_SCOPES[n.to] || hasNavScope(me?.caller?.scopes ?? [], NAV_SCOPES[n.to])) &&
                      (n.to !== "/dashboard/servers" ||
                        hasScope(me?.caller?.scopes ?? [], "servers:read") ||
                        hasScope(me?.caller?.scopes ?? [], "servers:write") ||
                        scopeAllows(me?.caller?.scopes ?? [], "servers:create")) &&
                      (!("billing" in n) ||
                        (!isCommunity() &&
                          me?.caller?.scopes?.some((s: string) => s === "*" || s.startsWith("billing:")))) &&
                      (!("adminOnly" in n) || me?.caller?.isAdmin),
                  ).map((n) => {
                    const active = n.to === "/dashboard" ? location.pathname === n.to : location.pathname.startsWith(n.to);
                    const c = n.count ? counts[n.count] : undefined;
                    return (
                      <Link
                        key={n.to}
                        to={n.to}
                        aria-current={active ? "page" : undefined}
                        className={clsx(
                          "group relative flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition-all duration-150",
                          active ? "bg-surface2 font-medium text-text" : "text-muted hover:bg-surface2/60 hover:text-text",
                        )}
                      >
                        {active && (
                          <span className="absolute left-0 top-1/2 h-3.5 w-0.5 -translate-y-1/2 rounded-full bg-accent" />
                        )}
                        <n.icon
                          className={clsx("h-4 w-4 transition-colors", active ? "text-accent" : "text-faint group-hover:text-muted")}
                        />
                        {n.label}
                        {c !== undefined && c > 0 && (
                          <span
                            className={clsx(
                              "ml-auto rounded-md px-1.5 py-px font-mono text-[10px] tabular-nums",
                              active ? "bg-accent/10 text-accent" : "bg-surface2 text-faint",
                            )}
                          >
                            {c}
                          </span>
                        )}
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        )}

        <div className="mx-3 mb-2 flex items-center gap-2 border-t border-border px-2.5 pt-3 text-[12px]">
          <StatusDot status={total === 0 ? "unknown" : fleetOk ? "ok" : "bad"} live={fleetOk} />
          <span className="text-faint">
            {total === 0 ? "No servers registered" : `${healthy}/${total} servers healthy`}
          </span>
        </div>

        <div className="p-3 pt-1">
          <OrgPicker current={org?.org} />
        </div>
        {meta?.version && (
          <button
            type="button"
            onClick={() => setChangelogOpen(true)}
            className="mx-3 mb-3 flex items-center gap-2 rounded-md border border-border px-3 py-2 text-left text-[11px] text-muted transition-colors hover:bg-surface2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            aria-label={`NagaDB version ${meta.version}. Open changelog`}
          >
            <BookOpen className="h-3.5 w-3.5 shrink-0 text-accent" />
            <span className="min-w-0 flex-1">Changelog</span>
            <span className="font-mono text-faint">v{meta.version}</span>
          </button>
        )}
      </aside>

      {databaseKey && (tab === "tables") && database && (
        <TableNav
          serverId={database.serverId}
          database={database.database}
          dbKey={databaseKey}
          selTable={(location.search as any)?.t}
          selSchemaParam={(location.search as any)?.s}
        />
      )}

      <main className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        {maint.enabled && (
          <div className="flex shrink-0 items-center gap-2 border-b border-warn/30 bg-warn/10 px-5 py-2 text-[12.5px] text-warn">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {maint.message || "Maintenance mode is enabled."}
          </div>
        )}
        {hasUpdate && dismissedUpdate !== latestRelease.version && (
          <div className="flex shrink-0 items-center gap-2 border-b border-accent/25 bg-accent/10 px-5 py-2 text-[12.5px] text-text">
            <Download className="h-3.5 w-3.5 shrink-0 text-accent" />
            <span className="min-w-0 flex-1">
              NagaDB <span className="font-mono text-accent">v{latestRelease.version}</span> is available
              <span className="text-muted"> (current: v{meta.version}).</span>
            </span>
            <a href={latestRelease.url} target="_blank" rel="noreferrer" className="shrink-0 font-medium text-accent hover:underline">
              Release notes
            </a>
            <button
              type="button"
              aria-label="Dismiss update notice"
              title="Dismiss until the next release"
              onClick={() => {
                localStorage.setItem("nagadb-dismissed-update", latestRelease.version);
                setDismissedUpdate(latestRelease.version);
              }}
              className="ml-1 rounded p-0.5 text-muted hover:bg-accent/10 hover:text-text"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-3 border-b border-border bg-bg/80 px-5 backdrop-blur">
          <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1.5 text-[12.5px]">
            {crumbs.map((c, i) => (
              <span key={i} className="flex min-w-0 items-center gap-1.5">
                {i > 0 && <ChevronRight className="h-3 w-3 shrink-0 text-faint" />}
                {c.to ? (
                  <Link to={c.to} className="truncate text-muted transition-colors hover:text-text">
                    {c.label}
                  </Link>
                ) : (
                  <span className={i === crumbs.length - 1 ? "truncate font-medium text-text" : "truncate text-muted"}>
                    {c.label}
                  </span>
                )}
              </span>
            ))}
          </nav>
          <div className="hidden md:block">
            <QuickNav servers={servers ?? []} databases={databases ?? []} />
          </div>
          <div className="flex flex-1 items-center justify-end gap-1">
            <NotificationsBell />
            <ThemeToggle iconOnly />
            <UserMenu email={me?.caller?.email} role={me?.caller?.role} onLogout={() => logout.mutate()} />
          </div>
        </header>
        <div className="px-8 py-8">
          <Outlet />
        </div>
      </main>
      <Modal open={changelogOpen} onClose={() => setChangelogOpen(false)} title={`What's new · v${meta?.version ?? "—"}`}>
        <div className="max-h-[60vh] space-y-4 overflow-y-auto pr-1">
          {meta?.changelog?.notes ? (
            <ChangelogNotes notes={meta.changelog.notes} />
          ) : (
            <p className="text-[13px] leading-6 text-muted">No changelog notes are available for this version yet.</p>
          )}
          {meta?.changelog?.version === "Unreleased" && (
            <p className="border-t border-border pt-3 text-[11px] text-faint">These notes are from the current development changelog.</p>
          )}
        </div>
      </Modal>
    </div>
  );
}

function ChangelogNotes({ notes }: { notes: string }) {
  const blocks: (
    | { type: "heading" | "paragraph"; text: string }
    | { type: "list"; items: string[] }
  )[] = [];
  for (const line of notes.split(/\r?\n/)) {
    if (line.startsWith("### ")) blocks.push({ type: "heading", text: line.slice(4) });
    else if (line.startsWith("- ")) {
      const last = blocks[blocks.length - 1];
      if (last?.type === "list") last.items.push(line.slice(2));
      else blocks.push({ type: "list", items: [line.slice(2)] });
    } else if (line.trim()) blocks.push({ type: "paragraph", text: line });
  }

  return (
    <div className="space-y-4">
      {blocks.map((block, index) => {
        if (block.type === "heading")
          return <h3 key={index} className="pt-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">{block.text}</h3>;
        if (block.type === "list")
          return (
            <ul key={index} className="list-disc space-y-2 pl-5 text-[13px] leading-5 text-muted marker:text-accent">
              {block.items.map((item, itemIndex) => <li key={itemIndex}>{item}</li>)}
            </ul>
          );
        return <p key={index} className="text-[13px] leading-5 text-muted">{block.text}</p>;
      })}
    </div>
  );
}

function isNewerVersion(latest: string, current?: string) {
  const parse = (version?: string) => {
    const match = version?.match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
    return match ? { numbers: match.slice(1, 4).map(Number), prerelease: match[4]?.split(".") ?? [] } : null;
  };
  const a = parse(latest);
  const b = parse(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a.numbers[i] !== b.numbers[i]) return a.numbers[i] > b.numbers[i];
  }
  if (a.prerelease.length === 0 || b.prerelease.length === 0) return a.prerelease.length === 0 && b.prerelease.length > 0;
  for (let i = 0; i < Math.max(a.prerelease.length, b.prerelease.length); i++) {
    if (a.prerelease[i] === undefined) return false;
    if (b.prerelease[i] === undefined) return true;
    if (a.prerelease[i] === b.prerelease[i]) continue;
    const an = /^\d+$/.test(a.prerelease[i]);
    const bn = /^\d+$/.test(b.prerelease[i]);
    if (an && bn) return Number(a.prerelease[i]) > Number(b.prerelease[i]);
    if (an !== bn) return !an;
    return a.prerelease[i] > b.prerelease[i];
  }
  return false;
}

function timeAgo(d: string | Date) {
  const s = Math.max(0, (Date.now() - new Date(d).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function NotificationsBell() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data } = useQuery({
    queryKey: ["notifications"],
    queryFn: () => get("/v1/notifications"),
    refetchInterval: 30000,
  });
  const invalidate = () => qc.invalidateQueries({ queryKey: ["notifications"] });
  const markRead = useMutation({ mutationFn: (id: string) => patch(`/v1/notifications/${id}/read`, {}), onSuccess: invalidate });
  const markAll = useMutation({ mutationFn: () => patch("/v1/notifications/read-all", {}), onSuccess: invalidate });

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);

  const seen = useRef<Set<string> | undefined>(undefined);
  useEffect(() => {
    if (!data) return;
    if (!seen.current) {
      seen.current = new Set(items.map((n) => n.id));
      return;
    }
    for (const n of items) {
      if (seen.current.has(n.id)) continue;
      seen.current.add(n.id);
      if ("Notification" in window && Notification.permission === "granted") {
        const browser = new Notification(n.title, { body: n.body ?? undefined, icon: "/logo.png" });
        browser.onclick = () => {
          window.focus();
          if (n.link) {
            const [path, qs] = (n.link as string).split("?");
            navigate({ to: path, search: qs ? Object.fromEntries(new URLSearchParams(qs)) : {} } as any);
          }
        };
      }
    }
  }, [data]);

  const items: any[] = data?.notifications ?? [];
  const unread: number = data?.unread ?? 0;
  const kindIcon = (k: string) =>
    k.startsWith("import") ? FileStack : k.startsWith("server") ? Server : k.startsWith("database") ? Database : Bell;

  const open2 = (n: any) => {
    if (!n.readAt) markRead.mutate(n.id);
    setOpen(false);
    if (n.link) {
      const [path, qs] = (n.link as string).split("?");
      navigate({ to: path, search: qs ? Object.fromEntries(new URLSearchParams(qs)) : {} } as any);
    }
  };

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label="Notifications"
        title="Notifications"
        aria-expanded={open}
        className="relative flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface2 hover:text-text"
      >
        <Bell className="h-3.5 w-3.5" />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-accent px-0.5 font-mono text-[8px] font-bold text-accent-foreground">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 top-9 z-50 w-[min(20rem,calc(100vw-2rem))] max-h-[calc(100dvh-4rem)] overflow-hidden rounded-lg border border-border bg-surface2 shadow-2xl shadow-black/50 animate-in fade-in-0 zoom-in-95 duration-150 motion-reduce:animate-none">
          <div className="flex items-center justify-between border-b border-border px-3 py-2">
            <span className="text-[12px] font-semibold">Notifications</span>
            {unread > 0 && (
              <button
                onClick={() => markAll.mutate()}
                className="flex items-center gap-1 text-[11px] text-muted transition-colors hover:text-text"
              >
                <CheckCheck className="h-3 w-3" /> Mark all read
              </button>
            )}
          </div>
          <div className="max-h-[calc(100dvh-7rem)] overflow-y-auto overscroll-contain">
            {items.length === 0 ? (
              <div className="px-4 py-8 text-center text-[12px] text-faint">No notifications yet</div>
            ) : (
              items.map((n) => {
                const Icon = kindIcon(n.kind);
                return (
                  <button
                    key={n.id}
                    onClick={() => open2(n)}
                    className="flex w-full items-start gap-2.5 border-b border-border/50 px-3 py-2.5 text-left transition-colors last:border-0 hover:bg-surface3"
                  >
                    <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-faint" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium text-text">{n.title}</span>
                      {n.body && <span className="mt-0.5 block truncate text-[11px] text-muted">{n.body}</span>}
                      <span className="mt-0.5 block font-mono text-[10px] text-faint">{timeAgo(n.createdAt)}</span>
                    </span>
                    {!n.readAt && <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function QuickNav({ servers, databases }: { servers: any[]; databases: any[] }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const items = [
    ...servers.map((s: any) => ({
      icon: Server,
      label: s.name as string,
      sub: `${s.host}:${s.port}`,
      to: "/dashboard/servers/$id" as const,
      params: { id: s.id },
    })),
    ...databases
      .filter((d: any) => d.status !== "deprovisioned")
      .map((d: any) => ({
        icon: Database,
        label: d.key as string,
        sub: d.serverName,
        to: "/dashboard/databases/$key" as const,
        params: { key: d.key },
      })),
  ]
    .filter((i) => !q || `${i.label} ${i.sub}`.toLowerCase().includes(q.toLowerCase()))
    .slice(0, 8);

  const go = (item: (typeof items)[number]) => {
    navigate({ to: item.to, params: item.params, search: { tab: "overview" } });
    setQ("");
    setOpen(false);
    inputRef.current?.blur();
  };

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
      <input
        ref={inputRef}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && items[0]) go(items[0]);
          if (e.key === "Escape") {
            setOpen(false);
            inputRef.current?.blur();
          }
        }}
        placeholder="Search servers, databases…"
        aria-label="Quick navigation"
        role="combobox"
        aria-autocomplete="list"
        aria-controls="quick-nav-results"
        aria-expanded={open && items.length > 0}
        aria-haspopup="listbox"
        className="h-7 w-72 rounded-md border border-border bg-surface pl-7 pr-8 text-[12px] text-text outline-none transition-colors placeholder:text-faint focus:border-accent/50"
      />
      <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-border bg-surface2 px-1 font-mono text-[9px] text-faint">
        ⌘K
      </kbd>
      {open && items.length > 0 && (
        <div id="quick-nav-results" role="listbox" className="absolute right-0 top-9 z-50 max-h-[calc(100dvh-4rem)] w-[min(18rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain rounded-lg border border-border bg-surface2 py-1 shadow-2xl shadow-black/50 animate-in fade-in-0 zoom-in-95 duration-150 motion-reduce:animate-none">
          {items.map((i) => (
            <button
              key={`${i.to}:${i.label}`}
              role="option"
              aria-selected={false}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => go(i)}
              className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left transition-colors hover:bg-surface3"
            >
              <i.icon className="h-3.5 w-3.5 shrink-0 text-faint" />
              <span className="min-w-0 flex-1 truncate text-[12.5px] text-text">{i.label}</span>
              <span className="truncate font-mono text-[10px] text-faint">{i.sub}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function UserMenu({ email, role, onLogout }: { email?: string; role?: string; onLogout: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Account"
        className="flex h-7 w-7 items-center justify-center rounded-full border border-border bg-surface2 text-[11px] font-semibold uppercase text-muted transition-colors hover:border-border2 hover:text-text"
      >
        {email?.[0] ?? "?"}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="end" sideOffset={6} className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="font-normal">
            <div className="truncate text-[12.5px] text-text">{email ?? "Signed in"}</div>
            <div className="mt-0.5 text-[10px] uppercase tracking-wide text-faint">{role ?? "user"}</div>
          </DropdownMenuLabel>
          <DropdownMenuItem onClick={onLogout} className="gap-2 text-danger">
            <LogOut className="h-3.5 w-3.5" /> Sign out
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RedisConnectPanel({ database }: { database: { host?: string; port?: number; database: string; ssl?: string } }) {
  const [copied, setCopied] = useState(false);
  const tls = database.ssl !== "disable";
  const command = [
    "redis-cli",
    `-h ${JSON.stringify(database.host ?? "<host>")}`,
    `-p ${database.port ?? 6379}`,
    `-n ${database.database}`,
    "--askpass",
    ...(tls ? ["--tls"] : []),
  ].join(" ");

  return (
    <div className="w-full min-w-0 space-y-4">
      <div className="rounded-md border border-warn/25 bg-warn/5 p-3 text-[12px] leading-5 text-muted">
        Redis logical databases do not have separate users or passwords. Authenticate with the credentials configured on the Redis server; those credentials may access other logical DBs too.
      </div>
      <div className="overflow-hidden rounded-md border border-line">
        {[
          ["endpoint", `${database.host ?? "—"}:${database.port ?? 6379}`],
          ["logical database", `DB ${database.database}`],
          ["TLS", tls ? `enabled · ${database.ssl}` : "disabled"],
          ["credentials", "use the registered server credentials"],
        ].map(([label, value], index) => (
          <div key={label} className={`flex items-center justify-between gap-4 px-3 py-2 font-mono text-[11px] ${index ? "border-t border-line/60" : ""}`}>
            <span className="shrink-0 text-faint">{label}</span>
            <span className="min-w-0 truncate text-right text-muted" title={value}>{value}</span>
          </div>
        ))}
      </div>
      <div>
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">redis-cli</div>
        <div className="flex min-w-0 items-center gap-2 overflow-hidden rounded-md border border-line bg-surface2 px-3 py-2">
          <code className="min-w-0 flex-1 break-all font-mono text-[11px] text-muted">{command}</code>
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(command);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            }}
            className="shrink-0 text-muted transition-colors hover:text-accent"
            aria-label="Copy redis-cli command"
            title="Copy command"
          >
            {copied ? <span className="text-[10px] text-accent">copied</span> : <Copy className="h-3.5 w-3.5" />}
          </button>
        </div>
        <p className="mt-1.5 text-[11px] text-faint">If your Redis ACL requires a named user, add <code className="font-mono">--user &lt;username&gt;</code>.</p>
      </div>
    </div>
  );
}

function MongoConnectPanel({
  open,
  database,
  users,
  canReadSecrets,
  canWrite,
}: {
  open: boolean;
  database: any;
  users: any[];
  canReadSecrets: boolean;
  canWrite: boolean;
}) {
  const [selectedUserId, setSelectedUserId] = useState("");
  const [credentials, setCredentials] = useState<any>();
  const [showUri, setShowUri] = useState(false);
  const didAutoReveal = useRef(false);
  const selectedUser = users.find((user) => user.id === selectedUserId);
  const reveal = useMutation({
    mutationFn: (userId: string | null) => {
      if (userId) return post(`/v1/databases/${encodeURIComponent(database.key)}/users/${userId}/reveal`);
      return database.user
        ? post(`/v1/databases/${encodeURIComponent(database.key)}/reveal`)
        : post(`/v1/databases/${encodeURIComponent(database.key)}/rotate`);
    },
    onSuccess: (result) => {
      setCredentials(result);
      setShowUri(true);
    },
  });
  useEffect(() => {
    if (!open) {
      didAutoReveal.current = false;
      return;
    }
    if (didAutoReveal.current) return;
    didAutoReveal.current = true;
    if (!canReadSecrets) return;
    setShowUri(true);
    if (credentials) return;
    if (selectedUserId) reveal.mutate(selectedUserId);
    else if (database.user || canWrite) reveal.mutate(null);
  }, [open]);
  const host = database.host?.includes(":") && !database.host.startsWith("[")
    ? `[${database.host}]:${database.port}`
    : `${database.host}:${database.port}`;
  const hosts = database.mongoOptions?.hosts?.length ? database.mongoOptions.hosts.join(",") : host;
  const ssl = credentials?.ssl ?? database.ssl;
  const params = new URLSearchParams({ authSource: credentials?.authSource ?? database.database });
  if (ssl && ssl !== "disable") {
    params.set("tls", "true");
    if (ssl === "require") params.set("tlsAllowInvalidCertificates", "true");
  }
  const mongoOptions = credentials?.mongoOptions ?? database.mongoOptions;
  if (mongoOptions?.replicaSet) params.set("replicaSet", mongoOptions.replicaSet);
  const uri = credentials
    ? `${mongoOptions?.srv ? "mongodb+srv" : "mongodb"}://${encodeURIComponent(credentials.user)}:${encodeURIComponent(credentials.password)}@${mongoOptions?.srv ? database.host : mongoOptions?.hosts?.length ? mongoOptions.hosts.join(",") : host}/${encodeURIComponent(credentials.database ?? database.database)}?${params}`
    : undefined;

  return (
    <div className="space-y-4">
      <p className="text-[12px] leading-5 text-muted">Choose a database user to reveal its scoped MongoDB URI. Selecting an additional user reveals that account’s URI immediately.</p>
      <Field label="Database user">
        <select
          value={selectedUserId}
          disabled={!canReadSecrets || reveal.isPending}
          onChange={(event) => {
            const userId = event.target.value;
            setSelectedUserId(userId);
            setCredentials(undefined);
            setShowUri(false);
            reveal.mutate(userId || null);
          }}
          className="h-9 w-full rounded-md border border-line bg-surface2 px-2.5 text-[12px] text-text outline-none focus:border-accent/50"
        >
          <option value="" disabled={!database.user && !canWrite}>{database.user ? `${database.user} · owner` : "Set up managed owner user"}</option>
          {users.map((user) => <option key={user.id} value={user.id}>{user.name} · {user.level}</option>)}
        </select>
      </Field>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-surface2 px-3 py-2.5">
        <div className="min-w-0 text-[11px]">
          <div className="font-mono text-text">{selectedUser?.name ?? database.user ?? "managed owner"}</div>
          <div className="mt-0.5 text-faint">{selectedUser ? `${selectedUser.level} access` : `authSource: ${database.database}`}</div>
        </div>
        <Button
          variant="outline"
          disabled={reveal.isPending || (selectedUser ? !canReadSecrets : !canReadSecrets || (!database.user && !canWrite))}
          onClick={() => credentials ? setShowUri((visible) => !visible) : reveal.mutate(selectedUser?.id ?? null)}
          title={!canReadSecrets ? "Requires secrets:read" : !database.user && !selectedUser && !canWrite ? "Setting up the managed user requires databases:write" : undefined}
        >
          {reveal.isPending ? "Loading…" : credentials && showUri ? "Hide URI" : credentials ? "Show URI" : database.user || selectedUser ? "Retry reveal" : "Set up & show URI"}
        </Button>
      </div>
      {reveal.isError && <div className="rounded-md border border-danger/20 bg-danger/5 px-3 py-2 text-[11px] text-danger">{(reveal.error as Error).message}</div>}
      {uri && showUri && (
        <div>
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">MongoDB connection string</div>
          <div className="flex min-w-0 items-start gap-2 rounded-md border border-line bg-[#090b0c] p-3">
            <code className="min-w-0 flex-1 break-all font-mono text-[10px] leading-5 text-muted">{uri}</code>
            <button type="button" className="shrink-0 text-muted hover:text-accent" onClick={() => void navigator.clipboard.writeText(uri)} title="Copy MongoDB URI" aria-label="Copy MongoDB URI">
              <Copy className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 rounded-md border border-line px-3 py-2 font-mono text-[10px]">
            {[["host", credentials.host ?? database.host], ["port", String(credentials.port ?? database.port)], ["database", credentials.database ?? database.database], ["auth source", credentials.authSource ?? database.database]].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-2"><span className="text-faint">{label}</span><span className="truncate text-muted">{value}</span></div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function DatabasePicker({
  database,
  databases,
  currentKey,
  tab,
}: {
  database?: { key: string; serverId?: string; status: string; engine?: string; database?: string; serverName?: string; parentId?: string | null };
  databases: { key: string; serverId?: string; status: string; engine?: string; database?: string; serverName?: string; parentId?: string | null }[];
  currentKey: string;
  tab: string;
}) {
  const items = databases
    .filter((item) => item.status === "active" && !item.parentId && item.serverId === database?.serverId)
    .sort((a, b) => (a.serverName ?? "").localeCompare(b.serverName ?? "") || a.key.localeCompare(b.key));
  if (database && !database.parentId && !items.some((item) => item.key === currentKey) && database.status === "active") items.unshift(database);
  const current = items.find((item) => item.key === currentKey) ?? database;
  return (
    <div className="px-2.5 pb-2">
      <DropdownMenu>
        <DropdownMenuTrigger className="group flex w-full items-center gap-2 rounded-lg border border-line bg-surface2 px-2.5 py-2 text-left transition-colors hover:border-accent/40 data-popup-open:border-accent/40">
          <EngineLogo engine={current?.engine ?? database?.engine ?? "postgres"} className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block text-[9px] font-medium uppercase tracking-[0.12em] text-faint">Database</span>
            <span className="block truncate font-mono text-[12px] font-medium text-text">{current?.key ?? "…"}</span>
          </span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-faint" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="start" sideOffset={6} className="max-h-[min(70vh,520px)] w-64 overflow-y-auto">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Switch database</DropdownMenuLabel>
            {items.map((item) => (
              <DropdownMenuItem
                key={item.key}
                disabled={item.key === currentKey}
                className="gap-2"
                render={<Link to="/dashboard/databases/$key" params={{ key: item.key }} search={{ tab: item.engine === current?.engine ? tab : "overview" }} />}
              >
                <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                  {item.key === currentKey ? <Check className="h-3.5 w-3.5 text-accent" /> : <EngineLogo engine={item.engine ?? "postgres"} className="h-3.5 w-3.5" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-[11px]">{item.key}</span>
                  <span className="mt-0.5 block truncate text-[9px] text-faint">{item.serverName ?? item.engine ?? "database"}{item.parentId ? " · branch" : ""}</span>
                </span>
              </DropdownMenuItem>
            ))}
            {!items.length && <div className="px-2.5 py-3 text-[11px] text-muted">No accessible databases.</div>}
          </DropdownMenuGroup>
          {database?.serverId && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="gap-2 text-accent"
                render={<Link to="/dashboard/servers/$id" params={{ id: database.serverId }} search={{ tab: "all" }} />}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New Database</span>
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function DbPicker({
  database,
  branches,
  currentKey,
  tab,
}: {
  database?: { key: string; parentId?: string | null; parentKey?: string; rootKey?: string; status: string };
  branches: { key: string; status: string; parentKey?: string }[];
  currentKey: string;
  tab: string;
}) {
  const rootKey = database?.rootKey ?? database?.key ?? currentKey;
  const items: { key: string; main: boolean; depth: number }[] = [{ key: rootKey, main: true, depth: 0 }];
  const walk = (parentKey: string, depth: number) => {
    for (const branch of branches.filter((item) => item.parentKey === parentKey)) {
      if (branch.status !== "deprovisioned") items.push({ key: branch.key, main: false, depth });
      walk(branch.key, depth + 1);
    }
  };
  walk(rootKey, 1);
  return (
    <div className="px-2.5 pb-2">
      <DropdownMenu>
        <DropdownMenuTrigger className="flex w-full items-center gap-2 rounded-md border border-line bg-surface2 px-2.5 py-1.5 text-left transition-colors hover:border-accent/40 data-popup-open:border-accent/40">
          <GitBranch className="h-3.5 w-3.5 shrink-0 text-faint" />
          <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{database?.key ?? "…"}</span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-faint" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="start" sideOffset={6} className="w-56">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Branch</DropdownMenuLabel>
            {items.map((branch) => (
              <DropdownMenuItem
                key={branch.key}
                disabled={branch.key === currentKey}
                className="gap-2"
                render={<Link to="/dashboard/databases/$key" params={{ key: branch.key }} search={{ tab }} />}
              >
                <span className="w-3.5 shrink-0" style={{ marginLeft: branch.depth * 12 }}>
                  {branch.key === currentKey ? <Check className="h-3.5 w-3.5 text-accent" /> : !branch.main && <GitBranch className="h-3 w-3 text-faint" />}
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{branch.key}</span>
                {branch.main && <span className="text-[10px] uppercase tracking-wide text-faint">main</span>}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function OrgPicker({ current }: { current?: { id: string; name: string; slug: string; plan: string } }) {
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string>();
  const { data: orgs } = useQuery({
    queryKey: ["my-orgs"],
    queryFn: () => get("/v1/auth/orgs"),
  });

  const switchTo = useMutation({
    mutationFn: (orgId: string) => post("/v1/auth/switch", { orgId }),
    onSuccess: (r: any) => {
      setToken(r.token);
      location.href = "/dashboard";
    },
  });
  const create = useMutation({
    mutationFn: (name: string) => post("/v1/orgs", { name }),
    onSuccess: (r: any) => switchTo.mutate(r.org.id),
    onError: (e: any) => setError(e.message),
  });

  return (
    <div className="relative">
      <DropdownMenu>
        <DropdownMenuTrigger className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 transition-colors hover:bg-surface2 data-popup-open:bg-surface2">
          <span className="min-w-0 flex-1 truncate text-left text-[13px] font-medium">{current?.name ?? "…"}</span>
          <span className="rounded bg-surface3 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted">
            {current?.plan}
          </span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-faint" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" sideOffset={6} className="w-56">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Organizations</DropdownMenuLabel>
            {(orgs ?? []).map((o: any) => (
              <DropdownMenuItem
                key={o.id}
                disabled={o.current}
                onClick={() => !o.current && switchTo.mutate(o.id)}
                className="gap-2"
              >
                <span className="w-3.5 shrink-0">{o.current && <Check className="h-3.5 w-3.5 text-accent" />}</span>
                <span className="min-w-0 flex-1 truncate">{o.name}</span>
                <span className="text-[10px] uppercase tracking-wide text-faint">{o.plan}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setCreating(true)}>
            <Plus className="h-3.5 w-3.5" /> New organization
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Modal open={creating} onClose={() => setCreating(false)} title="New organization">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            setError(undefined);
            create.mutate(new FormData(e.currentTarget).get("name") as string);
          }}
        >
          <Field label="Name">
            <Input name="name" required placeholder="Acme Inc" />
          </Field>
          <p className="text-[12px] text-muted">
            Starts on a 14-day Business trial. You sign in with your current email and password.
          </p>
          {error && <div className="rounded-md border border-danger/25 bg-danger/10 px-3 py-2 text-[12px] text-danger">{error}</div>}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" type="button" onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button disabled={create.isPending}>{create.isPending ? "Creating…" : "Create org"}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

