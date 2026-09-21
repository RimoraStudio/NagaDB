import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, ArrowRight, Database, FileStack, Plus, Server } from "lucide-react";
import { get } from "../api";
import { PLAN_LIMITS, type Plan } from "@nagadb/shared";
import { Badge, Button, Card, Empty, PageHeader, SkeletonRows, StatusDot } from "../components/ui";
import { fmtBytes } from "./ServerDetail";
import { EngineIcon, engineIconFor, fmtUptime } from "./Servers";

export function DashboardPage() {
  const { data: servers, isLoading } = useQuery({ queryKey: ["servers"], queryFn: () => get("/v1/servers") });
  const { data: databases } = useQuery({ queryKey: ["databases"], queryFn: () => get("/v1/databases") });
  const { data: metrics } = useQuery({ queryKey: ["metrics"], queryFn: () => get("/v1/metrics"), refetchInterval: 30000 });
  const { data: audit } = useQuery({ queryKey: ["audit", "recent"], queryFn: () => get("/v1/audit-logs?limit=8") });
  const { data: imports } = useQuery({ queryKey: ["imports"], queryFn: () => get("/v1/imports") });
  const { data: users } = useQuery({ queryKey: ["users"], queryFn: () => get("/v1/users") });
  const { data: org } = useQuery({ queryKey: ["org"], queryFn: () => get("/v1/org") });
  const { data: clients } = useQuery({ queryKey: ["apiclients"], queryFn: () => get("/v1/apiclients") });
  const actorLabel = (a: string) => {
    if (a?.startsWith("user:")) return users?.find((u: any) => `user:${u.id}` === a)?.email ?? a;
    return a;
  };

  const serverStatus = (s: any) => metrics?.find((x: any) => x.serverId === s.id)?.status ?? s.status;
  const metricFor = (s: any) => metrics?.find((x: any) => x.serverId === s.id);
  const healthy = servers?.filter((s: any) => serverStatus(s) === "ok").length ?? 0;
  const unhealthy = (servers ?? []).filter((s: any) => serverStatus(s) !== "ok");
  const failedDbs = (databases ?? []).filter((d: any) => d.status === "failed");
  const totalSize = metrics?.reduce((n: number, m: any) => n + m.totalSizeBytes, 0) ?? 0;
  const conns = metrics?.reduce((n: number, m: any) => n + m.activeConnections, 0) ?? 0;
  const runningImports = (imports ?? []).filter((j: any) => j.status === "running");
  const activeDbs = (databases ?? []).filter((d: any) => d.status === "active" && !d.parentId);
  const busyConns = metrics?.reduce((n: number, m: any) => n + (m.busyConnections ?? 0), 0) ?? 0;
  const maxConns = metrics?.reduce((n: number, m: any) => n + (m.maxConnections ?? 0), 0) ?? 0;
  const connPct = maxConns ? Math.round((conns / maxConns) * 100) : 0;

  const topDbs = (metrics ?? [])
    .flatMap((m: any) => (m.topDatabases ?? []).map((d: any) => ({ ...d, serverId: m.serverId })))
    .sort((a: any, b: any) => b.sizeBytes - a.sizeBytes)
    .slice(0, 6);
  const maxDbSize = topDbs[0]?.sizeBytes ?? 1;

  const limits = org?.org ? PLAN_LIMITS[(org.org.plan as Plan) ?? "free"] : undefined;
  const usage: { label: string; used: number; max: number }[] = limits
    ? [
        { label: "servers", used: servers?.length ?? 0, max: limits.maxServers },
        { label: "databases", used: activeDbs.length, max: limits.maxDatabases },
        { label: "members", used: users?.length ?? 0, max: limits.maxSeats },
        { label: "api keys", used: clients?.length ?? 0, max: limits.maxApiClients },
      ]
    : [];

  return (
    <div>
      <PageHeader title="Overview" hint="Fleet health and recent activity across your org.">
        <div className="mr-2 hidden items-center gap-4 md:flex">
          <div className="text-right">
            <div className="font-mono text-[13px] tabular-nums leading-none text-text">
              {healthy}/{servers?.length ?? 0}
            </div>
            <div className="mt-1 text-[9.5px] uppercase tracking-wide text-faint">healthy</div>
          </div>
          <div className="h-7 w-px bg-line" />
          <div className="text-right">
            <div className="font-mono text-[13px] tabular-nums leading-none text-text">{activeDbs.length}</div>
            <div className="mt-1 text-[9.5px] uppercase tracking-wide text-faint">databases</div>
          </div>
          <div className="h-7 w-px bg-line" />
          <div className="text-right">
            <div className="font-mono text-[13px] tabular-nums leading-none text-text">{fmtBytes(totalSize)}</div>
            <div className="mt-1 text-[9.5px] uppercase tracking-wide text-faint">size</div>
          </div>
          <div className="h-7 w-px bg-line" />
          <div className="text-right">
            <div className="font-mono text-[13px] tabular-nums leading-none text-text">{conns}</div>
            <div className="mt-1 text-[9.5px] uppercase tracking-wide text-faint">conns</div>
          </div>
          <div className="h-7 w-px bg-line" />
        </div>
        <Link to="/dashboard/servers/new">
          <Button>
            <Plus className="h-3.5 w-3.5" /> Add server
          </Button>
        </Link>
      </PageHeader>

      {(unhealthy.length > 0 || failedDbs.length > 0) && (
        <div className="mb-5 flex items-center gap-3 rounded-lg border border-danger/30 bg-danger/10 px-4 py-2.5 text-[13px] text-danger">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            {[
              unhealthy.length ? `${unhealthy.length} server${unhealthy.length === 1 ? "" : "s"} unreachable` : "",
              failedDbs.length ? `${failedDbs.length} database${failedDbs.length === 1 ? "" : "s"} failed` : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </div>
      )}

      <div className="grid grid-cols-3 items-start gap-4">
        <div className="col-span-2 space-y-4">
          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">Servers</span>
              <Link to="/dashboard/servers" className="inline-flex items-center gap-1 text-[11px] text-faint transition-colors hover:text-accent">
                View all <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
            {isLoading ? (
              <SkeletonRows n={3} />
            ) : !servers?.length ? (
              <Empty
                icon={<Server className="h-6 w-6" />}
                title="No servers registered"
                hint="Register a Postgres server to start provisioning databases."
                action={
                  <Link to="/dashboard/servers/new">
                    <Button>
                      <Plus className="h-3.5 w-3.5" /> Add server
                    </Button>
                  </Link>
                }
              />
            ) : (
              <div className="-mx-2 divide-y divide-line/50">
                {servers.map((s: any) => {
                  const m = metricFor(s);
                  const st = serverStatus(s);
                  return (
                    <Link
                      key={s.id}
                      to="/dashboard/servers/$id"
                      params={{ id: s.id }}
                      search={{ tab: "overview" }}
                      className="flex items-center gap-3 px-2 py-2.5 transition-colors hover:bg-surface2/60"
                    >
                      <span className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-surface2">
                        {engineIconFor(s.engine) ? (
                          <EngineIcon icon={engineIconFor(s.engine)!} className="h-3.5 w-3.5" />
                        ) : (
                          <Server className="h-3.5 w-3.5 text-muted" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[12.5px] font-medium">{s.name}</span>
                          <StatusDot status={st === "ok" ? "ok" : st === "unreachable" ? "bad" : "unknown"} live={st === "ok"} />
                        </div>
                        <div className="truncate font-mono text-[10.5px] text-faint">
                          {s.host}:{s.port}
                          {m?.uptimeSeconds !== undefined && ` · up ${fmtUptime(m.uptimeSeconds)}`}
                        </div>
                      </div>
                      <div className="hidden shrink-0 items-center gap-4 font-mono text-[11px] tabular-nums text-muted sm:flex">
                        <span>{s.databaseCount} db</span>
                        <span>{m ? fmtBytes(m.totalSizeBytes) : "—"}</span>
                        <span className="w-14 text-right">{m ? `${m.busyConnections ?? 0} conns` : "—"}</span>
                      </div>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-faint" />
                    </Link>
                  );
                })}
              </div>
            )}
          </Card>

          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">Databases</span>
              <Link to="/dashboard/databases" className="inline-flex items-center gap-1 text-[11px] text-faint transition-colors hover:text-accent">
                View all <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
            {!databases ? (
              <SkeletonRows n={3} />
            ) : !activeDbs.length ? (
              <div className="text-[13px] text-muted">No databases provisioned yet.</div>
            ) : (
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {activeDbs.slice(0, 9).map((d: any) => {
                  const eng = servers?.find((s: any) => s.id === d.serverId)?.engine ?? "postgres";
                  return (
                  <Link
                    key={d.key}
                    to="/dashboard/databases/$key"
                    params={{ key: d.key }}
                    search={{ tab: "overview" }}
                    className="group flex items-center gap-2.5 rounded-md border border-line/60 bg-surface2/40 px-2.5 py-2 transition-colors hover:border-accent/40 hover:bg-surface2"
                  >
                    <span className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-surface">
                      {engineIconFor(eng) ? (
                        <EngineIcon icon={engineIconFor(eng)!} className="h-3.5 w-3.5" />
                      ) : (
                        <Database className="h-3.5 w-3.5 text-muted transition-colors group-hover:text-accent" />
                      )}
                      <span className="absolute -bottom-0.5 -right-0.5 flex [&_.status-dot]:h-2 [&_.status-dot]:w-2 [&_.status-dot]:ring-2 [&_.status-dot]:ring-panel">
                        <StatusDot status="ok" live />
                      </span>
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-mono text-[11.5px] font-medium text-text transition-colors group-hover:text-accent">
                        {d.key}
                      </div>
                      <div className="truncate text-[10px] text-faint">
                        {d.serverName}
                        {d.branchCount > 0 && ` · ${d.branchCount} branch${d.branchCount === 1 ? "" : "es"}`}
                      </div>
                    </div>
                  </Link>
                  );
                })}
                {activeDbs.length > 9 && (
                  <Link
                    to="/dashboard/databases"
                    className="flex items-center justify-center rounded-md border border-dashed border-line px-2.5 py-2 font-mono text-[10.5px] text-faint transition-colors hover:border-accent/40 hover:text-accent"
                  >
                    +{activeDbs.length - 9} more
                  </Link>
                )}
              </div>
            )}
          </Card>

          {topDbs.length > 0 && (
            <Card className="p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">Largest databases</span>
                <span className="font-mono text-[11px] text-faint">{fmtBytes(totalSize)} total</span>
              </div>
              <div className="space-y-2">
                {topDbs.map((d: any) => {
                  const srv = servers?.find((s: any) => s.id === d.serverId);
                  const pct = Math.max(2, Math.round((d.sizeBytes / maxDbSize) * 100));
                  return (
                    <div key={`${d.serverId}:${d.name}`}>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0 truncate font-mono text-[11.5px] text-text">
                          {d.name}
                          <span className="ml-1.5 text-[10px] text-faint">{srv?.name}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted">{fmtBytes(d.sizeBytes)}</span>
                      </div>
                      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-surface3">
                        <div className="h-full rounded-full bg-accent/50" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}
        </div>

        <div className="space-y-4">
          {runningImports.length > 0 && (
            <Card className="flex items-center justify-between border-warn/30 bg-warn/5 p-3.5">
              <div className="flex items-center gap-2.5 text-[13px]">
                <FileStack className="h-4 w-4 text-warn" />
                <span>{runningImports.length} import{runningImports.length === 1 ? "" : "s"} running</span>
              </div>
              <Link to="/dashboard/imports" className="inline-flex items-center gap-1 text-[12px] text-muted transition-colors hover:text-accent">
                View <ArrowRight className="h-3 w-3" />
              </Link>
            </Card>
          )}

          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">Activity</span>
              <Link to="/dashboard/audit" className="text-[11px] text-faint transition-colors hover:text-accent">
                Audit log
              </Link>
            </div>
            {!audit ? (
              <SkeletonRows n={4} />
            ) : !audit.rows.length ? (
              <div className="text-[13px] text-muted">No events yet.</div>
            ) : (
              <div className="relative space-y-0">
                {audit.rows.map((l: any, i: number) => (
                  <div key={l.id} className="relative flex gap-2.5 pb-3 last:pb-0">
                    {i < audit.rows.length - 1 && (
                      <span className="absolute left-[3px] top-3 h-full w-px bg-line/70" />
                    )}
                    <span className="mt-1.5 h-[7px] w-[7px] shrink-0 rounded-full bg-surface3 ring-2 ring-panel" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-mono text-[11px] text-muted">
                        <span className="text-faint">{actorLabel(l.actor)}</span> {l.action}{" "}
                        <span className="text-faint">{l.target}</span>
                      </div>
                      <div className="mt-0.5 font-mono text-[9.5px] text-faint">
                        {new Date(l.createdAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {maxConns > 0 && (
            <Card className="p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">Connection pool</span>
                <span className={connPct > 80 ? "font-mono text-[11px] text-danger" : "font-mono text-[11px] text-muted"}>
                  {connPct}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface3">
                <div
                  className={connPct > 80 ? "h-full rounded-full bg-danger" : "h-full rounded-full bg-accent/70"}
                  style={{ width: `${Math.min(100, connPct)}%` }}
                />
              </div>
              <div className="mt-2 flex items-center justify-between font-mono text-[10.5px] text-faint">
                <span>{busyConns} busy · {conns} open</span>
                <span>max {maxConns}</span>
              </div>
            </Card>
          )}

          {usage.length > 0 && (
            <Card className="p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">Plan usage</span>
                <Badge tone="neutral">{org?.org?.plan ?? "free"}</Badge>
              </div>
              <div className="space-y-2.5">
                {usage.map((u) => {
                  const inf = u.max >= Number.MAX_SAFE_INTEGER;
                  const pct = inf ? 0 : Math.min(100, Math.round((u.used / u.max) * 100));
                  return (
                    <div key={u.label}>
                      <div className="flex items-baseline justify-between">
                        <span className="text-[11.5px] text-muted">{u.label}</span>
                        <span className="font-mono text-[10.5px] tabular-nums text-faint">
                          {u.used}{inf ? "" : `/${u.max}`}
                        </span>
                      </div>
                      {!inf && (
                        <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-surface3">
                          <div
                            className={pct > 80 ? "h-full rounded-full bg-danger" : pct > 60 ? "h-full rounded-full bg-warn" : "h-full rounded-full bg-accent/60"}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">Imports</span>
              <Link to="/dashboard/imports" className="text-[11px] text-faint transition-colors hover:text-accent">
                View all
              </Link>
            </div>
            {!imports ? (
              <SkeletonRows n={2} />
            ) : !(imports ?? []).length ? (
              <div className="text-[13px] text-muted">No imports yet.</div>
            ) : (
              <div className="space-y-1.5">
                {(imports ?? []).slice(0, 4).map((j: any) => (
                  <div key={j.id} className="flex items-center justify-between gap-3">
                    <span className="min-w-0 truncate font-mono text-[11px] text-muted">
                      {j.sourceHost} <span className="text-faint">→</span> {j.database}
                    </span>
                    <Badge tone={j.status === "completed" ? "ok" : j.status === "failed" ? "bad" : "warn"}>{j.status}</Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
