import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock3,
  Database,
  FileStack,
  HardDrive,
  Plus,
  Server,
} from "lucide-react";
import { scopeAllows } from "@nagadb/shared";
import { get } from "../api";
import { Badge, Button, Empty, SkeletonRows, StatusDot } from "../components/ui";
import { fmtBytes } from "./ServerDetail";
import { EngineIcon, engineIconFor, fmtUptime } from "./Servers";

const sectionLinkClass = "inline-flex shrink-0 items-center gap-1 text-[11px] text-muted transition-colors hover:text-accent";

export function DashboardPage() {
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: () => get("/v1/auth/me") });
  const scopes: string[] = me?.caller?.scopes ?? [];
  const scopesReady = Array.isArray(me?.caller?.scopes);
  const canReadServers = hasScope(scopes, "servers:read");
  const canReadDatabases = hasScope(scopes, "databases:read");
  const canReadImports = scopeAllows(scopes, "imports:read");
  const canReadAudit = scopeAllows(scopes, "audit:read");
  const canReadUsers = scopeAllows(scopes, "users:read");
  const canCreateServer = scopeAllows(scopes, "servers:write") || scopes.includes("servers:create");

  const serverQuery = useQuery({
    queryKey: ["servers"],
    queryFn: () => get("/v1/servers"),
    enabled: scopesReady && canReadServers,
  });
  const databaseQuery = useQuery({
    queryKey: ["databases"],
    queryFn: () => get("/v1/databases"),
    enabled: scopesReady && canReadDatabases,
  });
  const metricsQuery = useQuery({
    queryKey: ["metrics"],
    queryFn: () => get("/v1/metrics"),
    refetchInterval: 30000,
    enabled: scopesReady && canReadServers,
  });
  const auditQuery = useQuery({
    queryKey: ["audit", "recent"],
    queryFn: () => get("/v1/audit-logs?limit=8"),
    enabled: scopesReady && canReadAudit,
  });
  const importsQuery = useQuery({
    queryKey: ["imports"],
    queryFn: () => get("/v1/imports"),
    enabled: scopesReady && canReadImports,
  });
  const usersQuery = useQuery({
    queryKey: ["users"],
    queryFn: () => get("/v1/users"),
    enabled: scopesReady && canReadUsers && canReadAudit,
  });
  const { data: org } = useQuery({ queryKey: ["org"], queryFn: () => get("/v1/org") });

  const servers = Array.isArray(serverQuery.data) ? serverQuery.data : [];
  const databases = Array.isArray(databaseQuery.data) ? databaseQuery.data : [];
  const metrics = Array.isArray(metricsQuery.data) ? metricsQuery.data : [];
  const imports = Array.isArray(importsQuery.data) ? importsQuery.data : [];
  const auditRows = Array.isArray(auditQuery.data?.rows) ? auditQuery.data.rows : [];
  const activeDbs = databases.filter((database: any) => database.status === "active" && !database.parentId);
  const failedDbs = databases.filter((database: any) => database.status === "failed");
  const runningImports = imports.filter((job: any) => job.status === "running");
  const metricFor = (server: any) => metrics.find((item: any) => item.serverId === server.id);
  const serverStatus = (server: any) => metricFor(server)?.status ?? server.status;
  const healthy = servers.filter((server: any) => serverStatus(server) === "ok").length;
  const unhealthy = servers.filter((server: any) => serverStatus(server) !== "ok");
  const totalSize = metrics.reduce((sum: number, item: any) => sum + (item.totalSizeBytes ?? 0), 0);
  const connections = metrics.reduce((sum: number, item: any) => sum + (item.activeConnections ?? 0), 0);
  const busyConnections = metrics.reduce((sum: number, item: any) => sum + (item.busyConnections ?? 0), 0);
  const connectionLimit = metrics.reduce((sum: number, item: any) => sum + (item.maxConnections ?? 0), 0);
  const connectionPercent = connectionLimit ? Math.min(100, Math.round((connections / connectionLimit) * 100)) : 0;
  const largestDatabases = metrics
    .flatMap((item: any) => (item.topDatabases ?? []).map((database: any) => ({ ...database, serverId: item.serverId })))
    .sort((a: any, b: any) => b.sizeBytes - a.sizeBytes)
    .slice(0, 5);
  const largestSize = largestDatabases[0]?.sizeBytes ?? 1;
  const usageRows = org?.limits && org?.usage
    ? [
        { label: "Servers", used: org.usage.servers, max: org.limits.maxServers },
        { label: "Databases", used: org.usage.databases, max: org.limits.maxDatabases },
        { label: "Members", used: org.usage.seats, max: org.limits.maxSeats },
        { label: "API keys", used: org.usage.apiClients, max: org.limits.maxApiClients },
      ]
    : [];

  const actorLabel = (actor: string) => {
    if (actor?.startsWith("user:")) {
      const user = usersQuery.data?.find((item: any) => `user:${item.id}` === actor);
      return user?.email ?? "Workspace member";
    }
    if (actor?.startsWith("client:")) return "API key";
    return actor || "System";
  };

  return (
    <div className="w-full space-y-6 pb-10">
      <section className="flex flex-wrap items-end justify-between gap-5 border-b border-border pb-5">
        <div>
          <div className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-faint">
            <span className="h-1.5 w-1.5 rounded-full bg-accent" />
            {org?.org?.name ?? "Workspace"}
          </div>
          <h1 className="text-[28px] font-semibold leading-none tracking-[-0.04em] text-text sm:text-[34px]">Overview</h1>
          <p className="mt-2 text-[13px] text-muted">Infrastructure health and activity across your workspace.</p>
        </div>
        <div className="flex items-center gap-2">
          {canReadServers && (
            <Link to="/dashboard/servers" className="hidden sm:block">
              <Button variant="outline">View fleet</Button>
            </Link>
          )}
          {canCreateServer && (
            <Link to="/dashboard/servers/new">
              <Button><Plus className="h-3.5 w-3.5" /> Add server</Button>
            </Link>
          )}
        </div>
      </section>

      {(unhealthy.length > 0 || failedDbs.length > 0) && (
        <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-danger/30 bg-danger/5 px-4 py-3 text-[13px] text-danger">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span className="font-medium">Needs attention</span>
          {unhealthy.length > 0 && <span>{unhealthy.length} server{unhealthy.length === 1 ? "" : "s"} unreachable</span>}
          {failedDbs.length > 0 && <span>{failedDbs.length} database{failedDbs.length === 1 ? "" : "s"} failed</span>}
        </div>
      )}

      <section aria-label="Workspace metrics" className="grid grid-cols-2 divide-x divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface xl:grid-cols-4 xl:divide-y-0">
        <Metric
          icon={<Server className="h-4 w-4" />}
          label="Healthy servers"
          value={canReadServers ? serverQuery.isPending ? null : serverQuery.isError ? "Unavailable" : `${healthy} / ${servers.length}` : "Restricted"}
          detail={canReadServers && !serverQuery.isPending ? serverQuery.isError ? "Fleet data unavailable" : servers.length === 1 ? "1 registered" : `${servers.length} registered` : "Fleet status"}
          loading={canReadServers && serverQuery.isPending}
          status={canReadServers && servers.length > 0 ? healthy === servers.length ? "ok" : "bad" : "unknown"}
        />
        <Metric
          icon={<Database className="h-4 w-4" />}
          label="Active databases"
          value={canReadDatabases ? databaseQuery.isPending ? null : databaseQuery.isError ? "Unavailable" : activeDbs.length : "Restricted"}
          detail={canReadDatabases && !databaseQuery.isPending ? databaseQuery.isError ? "Inventory unavailable" : `${databases.length} total managed` : "Database inventory"}
          loading={canReadDatabases && databaseQuery.isPending}
        />
        <Metric
          icon={<HardDrive className="h-4 w-4" />}
          label="Storage used"
          value={canReadServers ? metricsQuery.isPending ? null : metricsQuery.isError ? "Unavailable" : fmtBytes(totalSize) : "Restricted"}
          detail={canReadServers && !metricsQuery.isPending ? metricsQuery.isError ? "Metrics unavailable" : "Across visible servers" : "Live server metrics"}
          loading={canReadServers && metricsQuery.isPending}
        />
        <Metric
          icon={<Activity className="h-4 w-4" />}
          label="Connections"
          value={canReadServers ? metricsQuery.isPending ? null : metricsQuery.isError ? "Unavailable" : connections : "Restricted"}
          detail={canReadServers && !metricsQuery.isPending ? metricsQuery.isError ? "Metrics unavailable" : `${busyConnections} busy · ${connectionLimit ? `${connectionLimit} max` : "capacity unknown"}` : "Current sessions"}
          loading={canReadServers && metricsQuery.isPending}
          meter={canReadServers && !metricsQuery.isPending && connectionLimit > 0 ? connectionPercent : undefined}
          danger={connectionPercent > 80}
        />
      </section>

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(320px,0.85fr)]">
        <div className="min-w-0 space-y-5">
          <Panel
            title="Server fleet"
            subtitle="Connection health and capacity"
            action={canReadServers ? <Link to="/dashboard/servers" className={sectionLinkClass}>All servers <ArrowRight className="h-3.5 w-3.5" /></Link> : undefined}
          >
            {!canReadServers ? (
              <AccessNote />
            ) : serverQuery.isPending ? (
              <SkeletonRows n={4} />
            ) : serverQuery.isError ? (
              <RetryNotice message="Servers could not be loaded." onRetry={() => void serverQuery.refetch()} />
            ) : !servers.length ? (
              <Empty
                icon={<Server className="h-5 w-5" />}
                title="Your fleet is ready to grow"
                hint="Add a Postgres server to start managing databases here."
                action={canCreateServer ? <Link to="/dashboard/servers/new"><Button><Plus className="h-3.5 w-3.5" /> Add server</Button></Link> : undefined}
              />
            ) : (
              <div className="divide-y divide-border/70">
                {servers.slice(0, 6).map((server: any) => {
                  const metric = metricFor(server);
                  const status = serverStatus(server);
                  const ok = status === "ok";
                  return (
                    <Link
                      key={server.id}
                      to="/dashboard/servers/$id"
                      params={{ id: server.id }}
                      search={{ tab: "overview" }}
                      className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-3.5 first:pt-1 last:pb-1 sm:grid-cols-[minmax(0,1fr)_auto_auto]"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface2 text-muted transition-colors group-hover:border-accent/30 group-hover:text-accent">
                          {engineIconFor(server.engine) ? <EngineIcon icon={engineIconFor(server.engine)!} className="h-4 w-4" /> : <Server className="h-4 w-4" />}
                        </span>
                        <span className="min-w-0">
                          <span className="flex items-center gap-2">
                            <span className="truncate text-[13px] font-medium text-text">{server.name}</span>
                            <StatusDot status={ok ? "ok" : status === "unreachable" ? "bad" : "unknown"} live={ok} />
                          </span>
                          <span className="mt-1 block truncate font-mono text-[10.5px] text-faint">{server.host}:{server.port}</span>
                        </span>
                      </div>
                      <span className="flex items-center gap-1.5 text-[11px] text-muted">
                        {ok ? <CheckCircle2 className="h-3.5 w-3.5 text-accent" /> : <AlertTriangle className="h-3.5 w-3.5 text-danger" />}
                        {ok ? "Healthy" : status === "unreachable" ? "Unreachable" : "Unknown"}
                      </span>
                      <span className="col-span-2 flex items-center gap-4 pl-12 font-mono text-[10.5px] tabular-nums text-faint sm:col-span-1 sm:pl-0">
                        <span>{server.databaseCount ?? 0} db</span>
                        <span>{metric ? fmtBytes(metric.totalSizeBytes) : "Metrics pending"}</span>
                        {metric?.uptimeSeconds !== undefined && <span className="hidden md:inline">up {fmtUptime(metric.uptimeSeconds)}</span>}
                        <ArrowRight className="ml-auto h-3.5 w-3.5 text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-accent sm:hidden" />
                      </span>
                    </Link>
                  );
                })}
                {servers.length > 6 && (
                  <Link to="/dashboard/servers" className="flex items-center justify-between pt-3 text-[11px] text-muted transition-colors hover:text-accent">
                    <span>{servers.length - 6} more server{servers.length - 6 === 1 ? "" : "s"}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                )}
              </div>
            )}
          </Panel>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(240px,0.8fr)]">
            <Panel
              title="Databases"
              subtitle="Recently active resources"
              action={canReadDatabases ? <Link to="/dashboard/databases" className={sectionLinkClass}>Directory <ArrowRight className="h-3.5 w-3.5" /></Link> : undefined}
            >
              {!canReadDatabases ? (
                <AccessNote />
              ) : databaseQuery.isPending ? (
                <SkeletonRows n={3} />
              ) : databaseQuery.isError ? (
                <RetryNotice message="Databases could not be loaded." onRetry={() => void databaseQuery.refetch()} />
              ) : !activeDbs.length ? (
                <div className="rounded-lg border border-dashed border-border2 px-4 py-7 text-center">
                  <Database className="mx-auto mb-2 h-5 w-5 text-faint" />
                  <p className="text-[12px] font-medium text-text">No active databases yet</p>
                  <p className="mt-1 text-[11px] text-muted">Provision one from a registered server.</p>
                </div>
              ) : (
                <div className="space-y-1">
                  {activeDbs.slice(0, 6).map((database: any) => {
                    const engine = servers.find((server: any) => server.id === database.serverId)?.engine ?? "postgres";
                    return (
                      <Link
                        key={database.key}
                        to="/dashboard/databases/$key"
                        params={{ key: database.key }}
                        search={{ tab: "overview" }}
                        className="group flex min-w-0 items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-surface2/70"
                      >
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-surface2">
                          {engineIconFor(engine) ? <EngineIcon icon={engineIconFor(engine)!} className="h-3.5 w-3.5" /> : <Database className="h-3.5 w-3.5 text-muted" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-mono text-[11.5px] font-medium text-text group-hover:text-accent">{database.key}</span>
                          <span className="mt-0.5 block truncate text-[10.5px] text-faint">{database.serverName}{database.branchCount > 0 ? ` · ${database.branchCount} branch${database.branchCount === 1 ? "" : "es"}` : ""}</span>
                        </span>
                        <StatusDot status="ok" live />
                        <ArrowRight className="h-3.5 w-3.5 text-faint transition-colors group-hover:text-accent" />
                      </Link>
                    );
                  })}
                  {activeDbs.length > 6 && <Link to="/dashboard/databases" className="block px-2 pt-2 text-[11px] text-muted hover:text-accent">View {activeDbs.length - 6} more</Link>}
                </div>
              )}
            </Panel>

            <Panel title="Largest databases" subtitle={canReadServers && !metricsQuery.isPending ? `${fmtBytes(totalSize)} total storage` : "Storage by database"}>
              {!canReadServers ? (
                <AccessNote />
              ) : metricsQuery.isPending ? (
                <SkeletonRows n={4} />
              ) : metricsQuery.isError ? (
                <RetryNotice message="Storage metrics could not be loaded." onRetry={() => void metricsQuery.refetch()} />
              ) : !largestDatabases.length ? (
                <p className="py-5 text-center text-[12px] text-muted">No storage metrics available yet.</p>
              ) : (
                <div className="space-y-4">
                  {largestDatabases.map((database: any, index: number) => {
                    const server = servers.find((item: any) => item.id === database.serverId);
                    const width = Math.max(3, Math.round((database.sizeBytes / largestSize) * 100));
                    return (
                      <div key={`${database.serverId}:${database.name}`}>
                        <div className="mb-1.5 flex items-baseline justify-between gap-3">
                          <span className="min-w-0 truncate font-mono text-[11px] text-text">
                            <span className="mr-2 text-faint">0{index + 1}</span>{database.name}
                          </span>
                          <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-muted">{fmtBytes(database.sizeBytes)}</span>
                        </div>
                        <div className="h-1 overflow-hidden rounded-full bg-surface3">
                          <div className="h-full rounded-full bg-accent/70" style={{ width: `${width}%` }} />
                        </div>
                        {server?.name && <div className="mt-1 text-[10px] text-faint">{server.name}</div>}
                      </div>
                    );
                  })}
                </div>
              )}
            </Panel>
          </div>
        </div>

        <aside className="min-w-0 space-y-5">
          <Panel
            title="Recent activity"
            subtitle="Changes across your organization"
            action={canReadAudit ? <Link to="/dashboard/audit" className={sectionLinkClass}>Audit log <ArrowRight className="h-3.5 w-3.5" /></Link> : undefined}
          >
            {!canReadAudit ? (
              <AccessNote />
            ) : auditQuery.isPending ? (
              <SkeletonRows n={5} />
            ) : auditQuery.isError ? (
              <RetryNotice message="Activity could not be loaded." onRetry={() => void auditQuery.refetch()} />
            ) : !auditRows.length ? (
              <div className="py-5 text-center">
                <Activity className="mx-auto mb-2 h-5 w-5 text-faint" />
                <p className="text-[12px] font-medium text-text">Nothing has happened yet</p>
                <p className="mt-1 text-[11px] text-muted">Workspace changes will appear here.</p>
              </div>
            ) : (
              <div className="relative">
                {auditRows.map((entry: any, index: number) => (
                  <div key={entry.id} className="relative flex gap-3 pb-4 last:pb-0">
                    {index < auditRows.length - 1 && <span className="absolute bottom-0 left-[6px] top-3 w-px bg-border" />}
                    <span className="relative z-10 mt-1 flex h-3 w-3 shrink-0 items-center justify-center rounded-full border border-accent/50 bg-surface text-accent">
                      <span className="h-1 w-1 rounded-full bg-accent" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11.5px] leading-5 text-text">
                        <span className="font-medium">{actorLabel(entry.actor)}</span>
                        <span className="text-muted"> {String(entry.action).replaceAll(".", " ")} </span>
                      </p>
                      <p className="truncate font-mono text-[10px] text-faint">{entry.target}</p>
                      <p className="mt-1 flex items-center gap-1 text-[10px] text-faint"><Clock3 className="h-3 w-3" />{timeAgo(entry.createdAt)}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          {canReadImports && (
            <Panel
              title="Import activity"
              subtitle={runningImports.length ? `${runningImports.length} transfer${runningImports.length === 1 ? "" : "s"} in progress` : "Recent data transfers"}
              action={<Link to="/dashboard/imports" className={sectionLinkClass}>All imports <ArrowRight className="h-3.5 w-3.5" /></Link>}
            >
              {importsQuery.isPending ? (
                <SkeletonRows n={3} />
              ) : importsQuery.isError ? (
                <RetryNotice message="Imports could not be loaded." onRetry={() => void importsQuery.refetch()} />
              ) : !imports.length ? (
                <div className="flex items-center gap-3 py-2">
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-surface2 text-faint"><FileStack className="h-4 w-4" /></span>
                  <div><p className="text-[12px] font-medium text-text">No imports yet</p><p className="mt-0.5 text-[11px] text-muted">Completed and running transfers show here.</p></div>
                </div>
              ) : (
                <div className="space-y-3">
                  {imports.slice(0, 4).map((job: any) => (
                    <div key={job.id} className="flex min-w-0 items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate font-mono text-[10.5px] text-text">{job.sourceHost}<ArrowRight className="mx-1 inline h-3 w-3 text-faint" />{job.database}</div>
                        <div className="mt-1 text-[10px] text-faint">{timeAgo(job.createdAt)}</div>
                      </div>
                      <Badge tone={job.status === "completed" ? "ok" : job.status === "failed" ? "bad" : "warn"}>{job.status}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          )}

          <Panel
            title="Plan capacity"
            subtitle={org?.effectivePlan ? `${org.effectivePlan} plan` : "Current resource usage"}
            action={<Link to="/dashboard/org" className={sectionLinkClass}>Workspace <ArrowRight className="h-3.5 w-3.5" /></Link>}
          >
            {!org ? (
              <SkeletonRows n={4} />
            ) : !usageRows.length ? (
              <p className="text-[12px] text-muted">Usage details are unavailable right now.</p>
            ) : (
              <div className="space-y-4">
                {usageRows.map((row) => {
                  const unlimited = row.max >= Number.MAX_SAFE_INTEGER;
                  const percent = unlimited ? 0 : Math.min(100, Math.round((row.used / row.max) * 100));
                  const tone = percent > 80 ? "bg-danger" : percent > 60 ? "bg-warn" : "bg-accent/70";
                  return (
                    <div key={row.label}>
                      <div className="mb-1.5 flex items-baseline justify-between gap-3">
                        <span className="text-[11.5px] text-muted">{row.label}</span>
                        <span className="font-mono text-[10.5px] tabular-nums text-faint">{row.used}{unlimited ? "" : ` / ${row.max}`}</span>
                      </div>
                      {!unlimited && <div className="h-1 overflow-hidden rounded-full bg-surface3"><div className={`h-full rounded-full ${tone}`} style={{ width: `${percent}%` }} /></div>}
                    </div>
                  );
                })}
                {connectionLimit > 0 && (
                  <div className="border-t border-border pt-3">
                    <div className="mb-1.5 flex items-center justify-between text-[11px]">
                      <span className="flex items-center gap-1.5 text-muted"><Activity className="h-3.5 w-3.5" />Connection pool</span>
                      <span className={`font-mono tabular-nums ${connectionPercent > 80 ? "text-danger" : "text-faint"}`}>{connectionPercent}%</span>
                    </div>
                    <div className="h-1 overflow-hidden rounded-full bg-surface3"><div className={`h-full rounded-full ${connectionPercent > 80 ? "bg-danger" : "bg-accent/70"}`} style={{ width: `${connectionPercent}%` }} /></div>
                    <p className="mt-1.5 font-mono text-[10px] text-faint">{busyConnections} busy · {connections} open · {connectionLimit} max</p>
                  </div>
                )}
              </div>
            )}
          </Panel>
        </aside>
      </div>
    </div>
  );
}

function hasScope(granted: string[], scope: string) {
  return granted.some((value) => value === "*" || value === scope || value.startsWith(`${scope}@`));
}

function Metric({
  icon,
  label,
  value,
  detail,
  loading,
  status,
  meter,
  danger,
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  detail: string;
  loading?: boolean;
  status?: "ok" | "bad" | "unknown";
  meter?: number;
  danger?: boolean;
}) {
  return (
    <div className="min-w-0 px-4 py-4 sm:px-5 sm:py-5">
      <div className="flex items-center gap-2 text-[10px] font-medium uppercase tracking-[0.12em] text-faint">
        <span className={danger ? "text-danger" : "text-accent"}>{icon}</span>{label}
        {status && <StatusDot status={status} live={status === "ok"} />}
      </div>
      <div className="mt-3 font-mono text-[24px] font-medium leading-none tracking-[-0.04em] tabular-nums text-text sm:text-[28px]">
        {loading ? <span className="skeleton inline-block h-7 w-20 align-middle" /> : value}
      </div>
      <p className="mt-2 truncate text-[10.5px] text-muted">{detail}</p>
      {meter !== undefined && <div className="mt-3 h-1 overflow-hidden rounded-full bg-surface3"><div className={`h-full rounded-full ${danger ? "bg-danger" : "bg-accent/70"}`} style={{ width: `${meter}%` }} /></div>}
    </div>
  );
}

function Panel({ title, subtitle, action, children }: { title: string; subtitle?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-xl border border-border bg-surface px-4 py-4 sm:px-5 sm:py-5">
      <header className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[13px] font-semibold tracking-tight text-text">{title}</h2>
          {subtitle && <p className="mt-1 truncate text-[10.5px] text-faint">{subtitle}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

function AccessNote() {
  return <p className="rounded-lg bg-surface2/60 px-3 py-3 text-[11.5px] text-muted">This information is not available for your role.</p>;
}

function RetryNotice({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-danger/20 bg-danger/5 px-3 py-3">
      <p className="flex items-center gap-2 text-[11.5px] text-muted"><AlertTriangle className="h-3.5 w-3.5 shrink-0 text-danger" />{message}</p>
      <button type="button" onClick={onRetry} className="shrink-0 text-[11px] font-medium text-text underline decoration-border2 underline-offset-4 transition-colors hover:text-accent">Retry</button>
    </div>
  );
}

function timeAgo(value: string | Date) {
  const seconds = Math.max(0, (Date.now() - new Date(value).getTime()) / 1000);
  if (!Number.isFinite(seconds)) return "time unavailable";
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
  return new Date(value).toLocaleDateString("en-GB");
}
