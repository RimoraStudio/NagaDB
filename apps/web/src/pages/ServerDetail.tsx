import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams, useSearch, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Activity, Bookmark, Boxes, CalendarClock, ChevronRight, Users, Clock, Copy, Database, Download, FileText, HardDrive, History, MemoryStick, Pencil, Plus, Puzzle, RefreshCw, Server as ServerIcon, ShieldCheck, Trash2, WandSparkles, X } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { sql as sqlLang } from "@codemirror/lang-sql";
import { EditorView, keymap } from "@codemirror/view";
import { Prec } from "@codemirror/state";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags as tt } from "@lezer/highlight";
import { toast } from "sonner";
import { format as formatSqlText } from "sql-formatter";
import { del, get, patch, post } from "../api";
import { Badge, Button, Card, Confirm, Empty, Field, Input, Modal, Select, SkeletonRows, StatusDot, Table } from "../components/ui";
import { EngineIcon, engineIconFor } from "./Servers";
import { useCan } from "../perm";
import { managedDbKey } from "@nagadb/shared";
import { RedisBrowser } from "./RedisBrowser";

const RedisOverview = lazy(() => import("./RedisManager").then((module) => ({ default: module.RedisOverview })));
const RedisDatabaseInventory = lazy(() => import("./RedisManager").then((module) => ({ default: module.RedisDatabaseInventory })));

const TABS = ["overview", "all", "roles", "activity", "ops", "sql", "orphans", "settings", "keys"] as const;
type Tab = (typeof TABS)[number];

const ENV_TONE = { dev: "neutral", staging: "warn", prod: "bad", other: "neutral" } as const;

const CAP_LABEL: Record<string, string> = {
  superuser: "superuser",
  createDatabase: "create databases",
  dropDatabase: "drop databases",
  renameDatabase: "rename databases",
  manageRoles: "manage roles",
  cloneDatabase: "clone databases",
  terminateBackends: "terminate connections",
};

const capTitle = (caps: any, cap: string, scopeTitle?: string) =>
  caps?.[cap] === false ? `server admin role cannot ${CAP_LABEL[cap]}` : scopeTitle;

export function ServerDetailPage() {
  const { id } = useParams({ from: "/dashboard/servers/$id" });
  const { tab, db: selectedRedisDb } = useSearch({ from: "/dashboard/servers/$id" }) as { tab: Tab; db?: string };
  const navigate = useNavigate();
  const setTab = (t: Tab) => navigate({ to: ".", search: { tab: t } });
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const canWrite = useCan("databases:write", { serverId: id });
  const canServerWrite = useCan("servers:write", { serverId: id });
  const canDatabaseWrite = useCan("databases:write", { serverId: id });

  const { data: server, isLoading } = useQuery({ queryKey: ["server", id], queryFn: () => get(`/v1/servers/${id}`) });
  const { data: dbs, isLoading: dbsLoading, isError: dbsError, refetch: refetchDbs } = useQuery({
    queryKey: ["svdbs", id],
    queryFn: () => get(`/v1/servers/${id}/databases`),
    enabled: !!server && server.engine !== "redis" && (tab === "all" || tab === "orphans"),
  });
  const { data: roles } = useQuery({
    queryKey: ["svroles", id],
    queryFn: () => get(`/v1/servers/${id}/users`),
    enabled: tab === "roles" || tab === "orphans",
  });
  const { data: orphans } = useQuery({
    queryKey: ["orphans", id],
    queryFn: () => get(`/v1/servers/${id}/orphans`),
    enabled: tab === "orphans",
  });
  const { data: info } = useQuery({
    queryKey: ["svinfo", id],
    queryFn: () => get(`/v1/servers/${id}/info`),
    enabled: tab === "overview" && server?.engine !== "redis",
    refetchInterval: 5000,
  });
  const hist = useRef<{ t: number; conn: number; commits: number; cpuBusy?: number; cpuTotal?: number; memPct?: number }[]>([]);
  const [tick, setTick] = useState(0);
  const [hmHover, setHmHover] = useState<{ card: string; dow: number; hour: number }>();
  useEffect(() => {
    if (!info) return;
    const h = hist.current;
    if (h.length && h[h.length - 1].t >= Date.now() - 1000) return;
    const host = info.host;
    h.push({
      t: Date.now(),
      conn: info.activeConnections,
      commits: info.xacts?.committed ?? 0,
      cpuBusy: host ? host.cpuTotal - host.cpuIdle : undefined,
      cpuTotal: host?.cpuTotal,
      memPct: host?.memTotalKb ? 100 - (host.memAvailKb / host.memTotalKb) * 100 : undefined,
    });
    if (h.length > 360) h.splice(0, h.length - 360);
    setTick((x) => x + 1);
  }, [info]);
  const { data: metrics } = useQuery({
    queryKey: ["svmetrics", id],
    queryFn: () => get(`/v1/servers/${id}/metrics`),
    enabled: tab === "overview" && server?.engine !== "redis",
    refetchInterval: 60_000,
  });
  const { data: heatmap } = useQuery({
    queryKey: ["svheatmap", id],
    queryFn: () => get(`/v1/servers/${id}/metrics/heatmap`),
    enabled: tab === "overview" && server?.engine !== "redis",
    refetchInterval: 300_000,
  });
  useEffect(() => {
    if (!metrics?.length) return;
    const h = hist.current;
    const seenT = new Set(h.map((p) => p.t));
    const rows = (metrics as any[]).map((m) => ({
      t: new Date(m.createdAt).getTime(),
      conn: m.connections ?? 0,
      commits: m.commits ?? 0,
      cpuBusy: m.cpuTotal != null ? m.cpuTotal - m.cpuIdle : undefined,
      cpuTotal: m.cpuTotal ?? undefined,
      memPct: m.memTotalKb ? 100 - (m.memAvailKb / m.memTotalKb) * 100 : undefined,
    }));
    hist.current = [...h, ...rows.filter((r) => !seenT.has(r.t))]
      .sort((a, b) => a.t - b.t)
      .slice(-360);
    setTick((x) => x + 1);
  }, [metrics]);
  const { data: allDbs } = useQuery({
    queryKey: ["databases"],
    queryFn: () => get("/v1/databases?branches=1"),
    enabled: !!server && server.engine !== "redis" && (tab === "all" || tab === "overview"),
  });
  const managedDbs = (allDbs ?? []).filter((t: any) => t.serverId === id);
  const [selDb, setSelDb] = useState<any>();
  const [newDb, setNewDb] = useState(false);
  const [creds, setCreds] = useState<any>();
  const createDb = useMutation({
    mutationFn: ({ key, initialCollection }: { key: string; initialCollection?: string }) =>
      post("/v1/databases", { key, serverId: id, ...(initialCollection ? { initialCollection } : {}) }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["databases"] });
      qc.invalidateQueries({ queryKey: ["svdbs", id] });
      setNewDb(false);
      if (r.password) setCreds(r);
      else navigate({ to: "/dashboard/databases/$key", params: { key: r.key }, search: { tab: "overview" } });
    },
  });
  const { data: activity } = useQuery({
    queryKey: ["svactivity", id],
    queryFn: () => get(`/v1/servers/${id}/activity`),
    enabled: tab === "activity",
    refetchInterval: 5000,
  });

  const remove = useMutation({
    mutationFn: () => del(`/v1/servers/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["servers"] });
      location.href = "/dashboard/servers";
    },
  });
  const test = useMutation({ mutationFn: () => post(`/v1/servers/${id}/test`) });
  const terminate = useMutation({
    mutationFn: (pid: number) => post(`/v1/servers/${id}/activity/${pid}/terminate`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["svactivity", id] }),
  });
  const dropRole = useMutation({
    mutationFn: (name: string) => del(`/v1/servers/${id}/users/${name}`),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["svroles", id] });
      qc.invalidateQueries({ queryKey: ["orphans", id] });
    },
  });

  if (isLoading) return <SkeletonRows n={5} />;
  if (!server) return null;
  const caps = server.capabilities as Record<string, boolean> | null;
  const missingCaps = server.engine !== "mongodb" && caps ? Object.keys(caps).filter((k) => caps[k] === false) : [];
  const canCreateDatabase = !server.readOnly && (["mongodb", "redis"].includes(server.engine) || caps?.createDatabase !== false);

  return (
    <div>
      <div className="mb-6 flex items-start justify-between">
        <div className="flex items-start gap-3">
          {engineIconFor(server.engine) && (
            <EngineIcon icon={engineIconFor(server.engine)!} className="h-8 w-8 self-center" />
          )}
          <StatusDot
            status={server.status === "ok" ? "ok" : server.status === "unreachable" ? "bad" : "unknown"}
            live={server.status === "ok"}
          />
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight">{server.name}</h1>
              {server.env && (
                <Badge tone={ENV_TONE[server.env as keyof typeof ENV_TONE] ?? "neutral"}>{server.env}</Badge>
              )}
              {server.readOnly && <Badge tone="warn">read-only</Badge>}
              {missingCaps.length > 0 && (
                <span title={`admin role lacks: ${missingCaps.map((k) => CAP_LABEL[k] ?? k).join(", ")}`}>
                  <Badge tone="warn">limited role</Badge>
                </span>
              )}
            </div>
            <p className="mt-0.5 font-mono text-[12px] text-muted">
              {server.host}:{server.port} · ssl {server.ssl}
              {server.pgVersion ? ` · ${server.pgVersion.split(" ").slice(0, 2).join(" ")}` : ""}
            </p>
          </div>
        </div>
        <Button
          onClick={() => setNewDb(true)}
          disabled={!canDatabaseWrite || !canCreateDatabase}
          title={server.readOnly ? "server is registered as read-only" : !canDatabaseWrite ? "requires databases:write" : canCreateDatabase ? undefined : capTitle(caps, "createDatabase")}
        >
          <Plus className="h-3.5 w-3.5" /> New database
        </Button>
      </div>

      {test.data && (
        <Card className="animate-in mb-5 p-4 font-mono text-[12px]">
          {test.data.ok ? (
            <div className="flex items-center gap-4">
              <span className="text-accent">connection ok</span>
              <span className="text-muted">{test.data.latencyMs}ms</span>
              <span className="text-muted">{test.data.databaseCount} databases</span>
              {server.engine !== "mongodb" && <span className="text-muted">{test.data.userCount} roles</span>}
              <span className="text-faint">{test.data.version}</span>
              {server.engine !== "mongodb" && (() => {
                const missing = Object.entries(test.data.capabilities ?? {})
                  .filter(([, v]) => v === false)
                  .map(([k]) => CAP_LABEL[k] ?? k);
                return missing.length ? <span className="text-warn">limited: {missing.join(", ")}</span> : null;
              })()}
            </div>
          ) : (
            <span className="text-danger">connection failed · {test.data.code}</span>
          )}
        </Card>
      )}

      {tab === "overview" && server.engine === "redis" && <Suspense fallback={<SkeletonRows n={4} />}><RedisOverview serverId={id} /></Suspense>}

      {tab === "overview" && server.engine !== "redis" && (
        info ? (
          <div className="space-y-4">
            <div className="grid grid-cols-6 gap-px overflow-hidden rounded-lg border border-line bg-line">
              {[
                [
                  "version",
                  server.engine === "postgres" ? `PG ${info.version}` : server.engine === "mongodb" ? `MongoDB ${info.version}` : info.version,
                  Database,
                ],
                ["uptime", fmtUptime(info.uptimeSeconds), Clock],
                ["connections", `${info.activeConnections} / ${info.maxConnections}`, Activity],
                ["databases", String(info.databaseCount), Boxes],
                ["total size", fmtBytes(info.totalSizeBytes), HardDrive],
                [server.engine === "mongodb" ? "tls" : "ssl", info.sslEnabled ? "on" : "off", ShieldCheck],
              ].map(([k, v, Icon]: any) => (
                <div key={k} className="group bg-surface px-4 py-3 transition-colors hover:bg-surface2/50">
                  <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-faint">
                    <Icon className="h-3 w-3 transition-colors group-hover:text-accent" /> {k}
                  </div>
                  <div className="mt-1 font-mono text-[14px] font-medium tabular-nums">{v}</div>
                </div>
              ))}
            </div>

            {(() => {
              const h = hist.current;
              const conn = h.map((p) => p.conn);
              const tps = h.map((p, i) => {
                const prev = h[i - 1];
                if (!prev) return 0;
                const dt = Math.max(1, (p.t - prev.t) / 1000);
                return Math.max(0, (p.commits - prev.commits) / dt);
              });
              const avgTps = info.xacts.avgCommitsPerSec ?? 0;
              const tpsPts = tps.length > 1 ? tps : [avgTps, avgTps];
              const tpsNow = tps.length > 1 ? tps[tps.length - 1] : avgTps;
              const cpu = h.map((p, i) => {
                const prev = h[i - 1];
                if (!prev || p.cpuTotal === undefined || prev.cpuTotal === undefined) return undefined;
                const dt = p.cpuTotal - prev.cpuTotal;
                return dt > 0 ? Math.min(100, ((p.cpuBusy! - prev.cpuBusy!) / dt) * 100) : undefined;
              });
              const mem = h.map((p) => p.memPct);
              const last = (a: (number | undefined)[]) => {
                for (let i = a.length - 1; i >= 0; i--) if (a[i] !== undefined) return a[i];
                return undefined;
              };
              const cpuNow = last(cpu);
              const memNow = last(mem);
              return (
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  <Card className="p-4">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">Connections</span>
                      <span className="font-mono text-[12px] tabular-nums text-accent">
                        {conn.length ? conn[conn.length - 1] : "—"}
                      </span>
                    </div>
                    <AreaChart points={conn} color="#3ddc84" times={h.map((p) => p.t)} />
                  </Card>
                  <Card className="p-4">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">{server.engine === "mongodb" ? "Operations / s" : "Commits / s"}</span>
                      <span className="font-mono text-[12px] tabular-nums text-accent">
                        {tpsNow.toFixed(1)}
                      </span>
                    </div>
                    <AreaChart points={tpsPts} color="#60a5fa" times={h.map((p) => p.t)} />
                  </Card>
                  {info.host && (
                    <>
                      <Card className="p-4">
                        <div className="mb-2 flex items-center justify-between">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">CPU</span>
                          <span className="font-mono text-[12px] tabular-nums text-accent">
                            {cpuNow !== undefined ? `${cpuNow.toFixed(0)}%` : "—"}
                          </span>
                        </div>
                        <AreaChart points={cpu.map((x) => x ?? 0)} color="#f59e0b" times={h.map((p) => p.t)} />
                      </Card>
                      <Card className="p-4">
                        <div className="mb-2 flex items-center justify-between">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">Memory</span>
                          <span className="font-mono text-[12px] tabular-nums text-accent">
                            {memNow !== undefined ? `${memNow.toFixed(0)}%` : "—"}
                          </span>
                        </div>
                        <AreaChart points={mem.map((x) => x ?? 0)} color="#a78bfa" times={h.map((p) => p.t)} />
                      </Card>
                    </>
                  )}
                </div>
              );
            })()}

            {heatmap && heatmap.length > 0 && (() => {
              const cell = (dow: number, hour: number) =>
                heatmap.find((h: any) => h.dow === dow && h.hour === hour);
              const max = Math.max(1, ...heatmap.map((h: any) => h.avgConns));
              const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
              const peak = heatmap.reduce((a: any, b: any) => (b.avgConns > (a?.avgConns ?? -1) ? b : a), null);
              const hover = hmHover?.card === "server" ? cell(hmHover.dow, hmHover.hour) : undefined;
              return (
                <Card className="p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">
                      Activity · last 7 days
                    </span>
                    {hover ? (
                      <span className="font-mono text-[11px] text-text">
                        {days[hmHover!.dow]} {String(hmHover!.hour).padStart(2, "0")}:00 ·{" "}
                        {hover.avgConns.toFixed(1)} conns · {hover.commitsDelta} {server.engine === "mongodb" ? "operations" : "txns committed"}
                      </span>
                    ) : peak ? (
                      <span className="font-mono text-[11px] text-faint">
                        peak {days[peak.dow]} {String(peak.hour).padStart(2, "0")}:00 · ~{Math.round(peak.avgConns)} conns
                      </span>
                    ) : null}
                  </div>
                  <div className="space-y-1">
                    {[1, 2, 3, 4, 5, 6, 0].map((dow) => (
                      <div key={dow} className="flex items-center gap-1">
                        <span className="w-8 shrink-0 font-mono text-[9.5px] text-faint">{days[dow]}</span>
                        <div className="grid flex-1 grid-cols-[repeat(24,minmax(0,1fr))] gap-px">
                          {Array.from({ length: 24 }, (_, hour) => {
                            const c = cell(dow, hour);
                            const a = c ? Math.max(0.06, c.avgConns / max) : 0;
                            const hovered = hmHover?.card === "server" && hmHover.dow === dow && hmHover.hour === hour;
                            return (
                              <div
                                key={hour}
                                onMouseEnter={() => setHmHover({ card: "server", dow, hour })}
                                onMouseLeave={() => setHmHover(undefined)}
                                className={`h-3.5 cursor-crosshair rounded-[2px] transition-[transform,box-shadow] ${hovered ? "ring-1 ring-text" : ""} ${!c ? "bg-surface3" : ""}`}
                                style={c ? { backgroundColor: `rgba(61,220,132,${a.toFixed(2)})` } : undefined}
                              />
                            );
                          })}
                        </div>
                      </div>
                    ))}
                    <div className="flex items-center gap-1 pt-0.5">
                      <span className="w-8 shrink-0" />
                      <div className="flex flex-1 justify-between font-mono text-[9px] text-faint">
                        <span>00</span><span>06</span><span>12</span><span>18</span><span>23</span>
                      </div>
                    </div>
                  </div>
                </Card>
              );
            })()}

            {server.engine === "mongodb" ? (
              <MongoOverviewPanels info={info} />
            ) : <>
            <div className="grid grid-cols-3 gap-4">
              {[
                {
                  label: "Instance",
                  icon: ServerIcon,
                  rows: [
                    ["provider", server.provider ?? "—"],
                    ["region", server.region ?? "—"],
                    ["size", server.size ?? "—"],
                    ["timezone", info.timezone],
                    ["encoding", `${info.encoding} / ${info.locale}`],
                  ],
                },
                {
                  label: "Memory",
                  icon: MemoryStick,
                  rows: [
                    ["shared_buffers", info.sharedBuffers],
                    ["work_mem", info.workMem],
                    ["effective_cache", info.effectiveCacheSize],
                    ["maintenance", info.maintenanceWorkMem],
                  ],
                },
                {
                  label: "WAL & workers",
                  icon: FileText,
                  rows: [
                    ["wal_level", info.walLevel],
                    ["max_wal_size", info.maxWalSize],
                    ["checkpoint_to", info.checkpointTimeout],
                    ["hot_standby", info.hotStandby ? "on" : "off"],
                    ["workers", `${info.maxWorkers} / par ${info.maxParallelWorkers}`],
                    ["autovacuum", info.autovacuum ? "on" : "off"],
                  ],
                },
              ].map((sec) => (
                <Card key={sec.label} className="p-4">
                  <div className="mb-3 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
                    <sec.icon className="h-3.5 w-3.5 text-accent/70" /> {sec.label}
                  </div>
                  <div className="space-y-2 font-mono text-[12px]">
                    {sec.rows.map(([k, v]) => (
                      <Row key={k} k={k} v={v} />
                    ))}
                  </div>
                </Card>
              ))}
            </div>

            <div className="grid grid-cols-3 gap-4">
              <Card className="p-4">
                <div className="mb-3 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
                  <Activity className="h-3.5 w-3.5 text-accent/70" /> Transactions
                </div>
                <div className="space-y-2 font-mono text-[12px]">
                  <Row k={server.engine === "redis" ? "commands processed" : "committed"} v={info.xacts?.committed?.toLocaleString?.() ?? "—"} />
                  {server.engine !== "redis" && <>
                    <Row k="rolled back" v={info.xacts?.rolledBack?.toLocaleString?.() ?? "—"} />
                    <Row k="deadlocks" v={info.xacts?.deadlocks?.toLocaleString?.() ?? "—"} />
                  </>}
                </div>
                <div className="mt-3 flex items-center gap-3 border-t border-line pt-3">
                  <Donut
                    size={72}
                    data={(info.connectionsByState ?? []).map((c: any, i: number) => ({
                      label: c.state,
                      value: c.count,
                      color: c.state === "active" ? "#3ddc84" : c.state === "idle" ? "#94a3b8" : PIE_COLORS[(i + 2) % PIE_COLORS.length],
                    }))}
                  />
                  <div className="space-y-1">
                    {(info.connectionsByState ?? []).map((c: any, i: number) => (
                      <div key={c.state} className="flex items-center gap-1.5 font-mono text-[11px]">
                        <span
                          className="h-2 w-2 rounded-sm"
                          style={{
                            background:
                              c.state === "active" ? "#3ddc84" : c.state === "idle" ? "#94a3b8" : PIE_COLORS[(i + 2) % PIE_COLORS.length],
                          }}
                        />
                        <span className="text-faint">{c.state}</span>
                        <span className="text-text">{c.count}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </Card>

              <Card className="col-span-2 p-4">
                <div className="mb-3 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
                  <HardDrive className="h-3.5 w-3.5 text-accent/70" />
                  {server.engine === "redis" ? "Keyspaces by key count" : "Top databases by size"}
                </div>
                <div className="space-y-2.5">
                  {(info.topDatabases ?? []).map((d: any) => {
                    const max = Math.max(1, ...(info.topDatabases ?? []).map((x: any) => x.sizeBytes));
                    const pct = (d.sizeBytes / max) * 100;
                    return (
                      <div key={d.name} className="grid grid-cols-[160px_1fr_90px_60px] items-center gap-3">
                        <span className="truncate font-mono text-[12px]">{d.name}</span>
                        <div className="h-2 overflow-hidden rounded-full bg-surface3">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-accent/60 to-accent transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="text-right font-mono text-[12px] tabular-nums text-muted">
                          {server.engine === "redis" ? `${(d.keys ?? 0).toLocaleString()} keys` : fmtBytes(d.sizeBytes)}
                        </span>
                        <span className="text-right font-mono text-[11px] tabular-nums text-faint">
                          {server.engine === "redis" ? `${(d.expires ?? 0).toLocaleString()} expiring` : `${d.connections} conn`}
                        </span>
                      </div>
                    );
                  })}
                  {!info.topDatabases?.length && <div className="py-3 text-[12px] text-muted">No database metrics available.</div>}
                </div>
              </Card>
            </div>
            </>}

            {server.engine === "postgres" && <ExtensionsCard server={server} managedDbs={managedDbs} />}
            {server.engine !== "redis" && server.engine !== "mongodb" && <MaintenanceCard server={server} managedDbs={managedDbs} />}
          </div>
        ) : (
          <SkeletonRows n={4} />
        )
      )}

      {tab === "all" && server.engine === "redis" && <Suspense fallback={<SkeletonRows n={4} />}><RedisDatabaseInventory serverId={id} /></Suspense>}

      {tab === "all" && server.engine !== "redis" && (() => {
        const branchNames = new Set(
          (allDbs ?? []).filter((t: any) => t.serverId === server.id && t.parentId).map((t: any) => t.database),
        );
        const visibleDatabases = (dbs ?? []).filter((d: any) => !branchNames.has(d.name));
        if (dbsLoading) return <SkeletonRows n={4} />;
        if (dbsError) return (
          <Card className="flex items-center justify-between gap-3 p-4 text-[12px] text-danger">
            Could not load databases from this server.
            <Button variant="outline" onClick={() => void refetchDbs()}>Retry</Button>
          </Card>
        );
        if (!visibleDatabases.length) return (
          <Empty
            icon={<Database className="h-5 w-5" />}
            title="No databases found"
            hint={server.engine === "mongodb"
              ? "Create a managed database here with its first collection and a database-scoped user, or add data in MongoDB and refresh this inventory."
              : "This server has no visible databases yet. Create one here, or check that the server credentials can list databases."}
            action={(
              <div className="w-full max-w-sm space-y-3">
                <div className="text-left text-[11px] font-medium text-muted">Quick create</div>
                <NewDbForm
                  compact
                  engine={server.engine}
                  showCancel={false}
                  pending={createDb.isPending}
                  error={createDb.isError ? (createDb.error as any).message : undefined}
                  disabled={!canDatabaseWrite || !canCreateDatabase}
                  onSubmit={(key, initialCollection) => createDb.mutate({ key, initialCollection })}
                  onCancel={() => {}}
                />
                {(!canServerWrite || !canCreateDatabase) && (
                  <p className="text-left text-[11px] text-muted">
                    {server.readOnly ? "This server is registered as read-only." : !canDatabaseWrite ? "Creating a database requires databases:write." : "The server account cannot create databases."}
                  </p>
                )}
                <Button variant="outline" onClick={() => void refetchDbs()} disabled={dbsLoading}>
                  <RefreshCw className="h-3.5 w-3.5" /> Refresh inventory
                </Button>
              </div>
            )}
          />
        );
        return (
        <div className="grid grid-cols-3 gap-3">
          {visibleDatabases.map((d: any) => (
            <div
              key={d.name}
              role="button"
              tabIndex={0}
              onClick={() =>
                d.databaseKey
                  ? navigate({ to: "/dashboard/databases/$key", params: { key: d.databaseKey }, search: { tab: "overview" } })
                  : setSelDb(d)
              }
              onKeyDown={(e) =>
                e.key === "Enter" &&
                (d.databaseKey
                  ? navigate({ to: "/dashboard/databases/$key", params: { key: d.databaseKey }, search: { tab: "overview" } })
                  : setSelDb(d))
              }
              className="cursor-pointer"
            >
            <Card className="h-full p-4 transition-colors hover:border-accent/40 hover:bg-panel">
              <div className="mb-3 flex items-start justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-md bg-accent/10">
                    <Database className="h-4 w-4 text-accent" />
                  </div>
                  <div>
                    {d.databaseKey ? (
                      <Link
                        to="/dashboard/databases/$key"
                        params={{ key: d.databaseKey }}
                        search={{ tab: "overview" }}
                        className="font-mono text-[13px] font-medium transition-colors hover:text-accent"
                      >
                        {d.name}
                      </Link>
                    ) : (
                      <span className="font-mono text-[13px] font-medium">{d.name}</span>
                    )}
                    <div className="text-[11px] text-faint">owner: {d.owner}</div>
                  </div>
                </div>
                {d.databaseKey ? (
                  <Badge tone="ok">managed</Badge>
                ) : d.allowConnections === false ? (
                  <Badge tone="bad">no-conn</Badge>
                ) : (
                  <Badge tone="neutral">external</Badge>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2 border-t border-line pt-3">
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-faint">size</div>
                  <div className="mt-0.5 font-mono text-[13px] tabular-nums">{fmtBytes(d.sizeBytes)}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-faint">conns</div>
                  <div className="mt-0.5 font-mono text-[13px] tabular-nums">{d.connections}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-faint">cache hit</div>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    {d.cacheHitPct === null ? (
                      <span className="font-mono text-[13px]">—</span>
                    ) : (
                      <>
                        <svg viewBox="0 0 20 20" className="h-4 w-4 -rotate-90">
                          <circle cx="10" cy="10" r="8" fill="none" strokeWidth="3" className="stroke-surface3" />
                          <circle
                            cx="10"
                            cy="10"
                            r="8"
                            fill="none"
                            strokeWidth="3"
                            stroke={d.cacheHitPct >= 95 ? "#3ddc84" : d.cacheHitPct >= 80 ? "#f59e0b" : "#f87171"}
                            strokeDasharray={`${(d.cacheHitPct / 100) * 50.27} 50.27`}
                          />
                        </svg>
                        <span className="font-mono text-[13px] tabular-nums">{d.cacheHitPct}%</span>
                      </>
                    )}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-faint">commits</div>
                  <div className="mt-0.5 font-mono text-[13px] tabular-nums">{d.xactCommit?.toLocaleString()}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-faint">rollbacks</div>
                  <div className={`mt-0.5 font-mono text-[13px] tabular-nums ${d.xactRollback > 0 ? "text-warn" : ""}`}>
                    {d.xactRollback?.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-faint">deadlocks</div>
                  <div className={`mt-0.5 font-mono text-[13px] tabular-nums ${d.deadlocks > 0 ? "text-danger" : ""}`}>
                    {d.deadlocks?.toLocaleString()}
                  </div>
                </div>
              </div>
              <div className="mt-2 grid grid-cols-4 gap-2 border-t border-line pt-2 font-mono text-[10px]">
                <span className="text-faint">ins <span className="text-muted">{fmtNum(d.tuples?.inserted)}</span></span>
                <span className="text-faint">upd <span className="text-muted">{fmtNum(d.tuples?.updated)}</span></span>
                <span className="text-faint">del <span className="text-muted">{fmtNum(d.tuples?.deleted)}</span></span>
                <span className="text-faint">temp <span className="text-muted">{fmtBytes(d.tempBytes)}</span></span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-2 font-mono text-[10px] text-faint">
                <span>{d.encoding} · {d.collate}</span>
                <span>· {d.tablespace}</span>
                {d.connectionLimit > 0 && <span>· limit {d.connectionLimit}</span>}
                <span>· xid {fmtNum(d.xidAge)}</span>
              </div>
            </Card>
            </div>
          ))}
        </div>
        );
      })()}

      {tab === "settings" && (
        <div className="max-w-2xl space-y-4">
          <Card className="p-5">
            <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-faint">Connection</div>
            <div className="space-y-2 font-mono text-[12px]">
              <Row k="engine" v={server.engine} />
              <Row k="host" v={server.host} />
              <Row k="port" v={String(server.port)} />
              <Row k="admin user" v={server.adminUser} />
              <Row k="ssl" v={server.ssl} />
              <Row k="provider" v={server.provider ?? "—"} />
              <Row k="region" v={server.region ?? "—"} />
              <Row k="default" v={server.isDefault ? "yes" : "no"} />
              <Row k="env" v={server.env || "—"} />
              <Row k="read-only" v={server.readOnly ? "yes" : "no"} />
            </div>
            <div className="mt-4 flex gap-2 border-t border-line pt-4">
              <Button variant="outline" onClick={() => setEditing(true)} disabled={!canServerWrite}>
                <Pencil className="h-3.5 w-3.5" /> Edit server
              </Button>
              <Button variant="outline" onClick={() => test.mutate()} disabled={test.isPending}>
                <RefreshCw className={`h-3.5 w-3.5 ${test.isPending ? "animate-spin" : ""}`} /> Test connection
              </Button>
            </div>
          </Card>
          <Card className="border-danger/25 p-5">
            <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-danger">Danger zone</div>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[13px] font-medium">Delete server</div>
                <div className="text-[12px] text-muted">
                  Removes it from the registry. All managed databases must be deprovisioned first.
                </div>
              </div>
              <Confirm
                title={`Delete ${server.name}?`}
                desc="This removes the server from the registry. Managed databases must be deprovisioned first."
                confirmLabel="Delete"
                destructive
                onConfirm={() => remove.mutate()}
                trigger={
                  <Button variant="danger" disabled={!canServerWrite}>
                    <Trash2 className="h-3.5 w-3.5" /> Delete
                  </Button>
                }
              />
            </div>
          </Card>
        </div>
      )}

      {selDb && (
        <DbInfoModal
          server={server}
          d={selDb}
          managed={(allDbs ?? []).find((t: any) => t.serverId === server.id && t.database === selDb.name)}
          onClose={() => setSelDb(undefined)}
        />
      )}

      {tab === "roles" && (() => {
        const isSystem = (n: string) =>
          n === "postgres" || n.startsWith("pg_") || n.startsWith("rds_") || n.startsWith("azure_") || n.startsWith("cloudsql");
        const userRoles = (roles ?? []).filter((r: any) => !isSystem(r.name));
        const sysRoles = (roles ?? []).filter((r: any) => isSystem(r.name));
        const roleRow = (r: any) => (
          <tr key={r.name} className="transition-colors hover:bg-surface2/50">
            <td className="px-4 py-2.5 font-mono text-[12px]">{r.name}</td>
            <td className="px-4 py-2.5">{r.isSuperuser ? <Badge tone="warn">yes</Badge> : <span className="text-faint">no</span>}</td>
            <td className="px-4 py-2.5 text-muted">{r.canLogin ? "yes" : "no"}</td>
            <td className="px-4 py-2.5">{r.databaseKey ? <Badge tone="ok">{r.databaseKey}</Badge> : <span className="text-faint">—</span>}</td>
            <td className="px-4 py-2.5 text-right">
              {!r.databaseKey && !r.isSuperuser && (
                <Confirm
                  title={`Drop role ${r.name}?`}
                  desc="This drops the database role on the server. It cannot be undone."
                  confirmLabel="Drop"
                  destructive
                  onConfirm={() => dropRole.mutate(r.name)}
                  trigger={
                    <Button variant="ghost" disabled={!canWrite || caps?.manageRoles === false} title={capTitle(caps, "manageRoles")}>
                      Drop
                    </Button>
                  }
                />
              )}
            </td>
          </tr>
        );
        const sysRow = (r: any) => (
          <tr key={r.name} className="transition-colors hover:bg-surface2/50">
            <td className="px-4 py-2.5 font-mono text-[12px]">{r.name}</td>
            <td className="px-4 py-2.5">{r.isSuperuser ? <Badge tone="warn">yes</Badge> : <span className="text-faint">no</span>}</td>
            <td className="px-4 py-2.5 text-muted">{r.canLogin ? "yes" : "no"}</td>
          </tr>
        );
        return (
          <div className="space-y-4">
            <div>
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
                <Users className="h-3.5 w-3.5" /> Roles · {userRoles.length}
              </div>
              {userRoles.length ? (
                <Table head={["Name", "Superuser", "Can login", "Managed", ""]}>{userRoles.map(roleRow)}</Table>
              ) : (
                <Card className="p-4 text-[13px] text-muted">No custom roles.</Card>
              )}
            </div>
            {sysRoles.length > 0 && (
              <div>
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
                  <ShieldCheck className="h-3.5 w-3.5" /> System roles · {sysRoles.length}
                </div>
                <div className="opacity-70">
                  <Table head={["Name", "Superuser", "Can login"]}>{sysRoles.map(sysRow)}</Table>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {tab === "activity" && (
        <Table head={["PID", "User", "Database", "State", "Duration", "Query", ""]}>
          {(activity ?? []).map((a: any) => (
            <tr key={a.pid} className="transition-colors hover:bg-surface2/50">
              <td className="px-4 py-2 font-mono text-[12px] text-muted">{a.pid}</td>
              <td className="px-4 py-2 font-mono text-[12px]">{a.user}</td>
              <td className="px-4 py-2 font-mono text-[12px] text-muted">{a.database}</td>
              <td className="px-4 py-2">
                <Badge tone={a.state === "active" ? "ok" : a.state === "idle" ? "neutral" : "warn"}>
                  {a.state ?? "idle"}
                </Badge>
                {a.waitEvent && <span className="ml-1.5 text-[10px] text-warn">{a.waitEvent}</span>}
              </td>
              <td className="px-4 py-2 font-mono text-[11px] text-muted">{a.duration?.split(".")[0] ?? "—"}</td>
              <td className="max-w-md truncate px-4 py-2 font-mono text-[11px] text-muted" title={a.query}>
                {a.query}
              </td>
              <td className="px-4 py-2 text-right">
                <Confirm
                  title={`Terminate connection ${a.pid}?`}
                  desc="The client connection will be dropped immediately."
                  confirmLabel="Terminate"
                  destructive
                  onConfirm={() => terminate.mutate(a.pid)}
                  trigger={
                    <Button variant="ghost" disabled={!canWrite || caps?.terminateBackends === false} title={capTitle(caps, "terminateBackends")}>
                      Kill
                    </Button>
                  }
                />
              </td>
            </tr>
          ))}
        </Table>
      )}

      {tab === "ops" && <OpsPanel serverId={id} />}

      {tab === "sql" && <SqlPanel serverId={id} />}
      {tab === "keys" && server.engine === "redis" && <RedisBrowser serverId={id} initialDatabase={selectedRedisDb} />}

      {tab === "orphans" && (
        <div className="grid grid-cols-2 gap-4">
          <Card className="p-4">
            <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-faint">Unmanaged databases</div>
            {orphans?.databases?.length ? (
              <div className="space-y-1">
                {orphans.databases.map((d: string) => (
                  <div key={d} className="font-mono text-[12px] text-warn">{d}</div>
                ))}
              </div>
            ) : (
              <div className="text-[13px] text-muted">All databases are managed.</div>
            )}
          </Card>
          <Card className="p-4">
            <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-faint">Unmanaged roles</div>
            {orphans?.roles?.length ? (
              <div className="space-y-1">
                {orphans.roles.map((r: string) => (
                  <div key={r} className="font-mono text-[12px] text-warn">{r}</div>
                ))}
              </div>
            ) : (
              <div className="text-[13px] text-muted">All roles are managed.</div>
            )}
          </Card>
        </div>
      )}
      <EditServer server={server} open={editing} onClose={() => setEditing(false)} />
      <Modal open={newDb} onClose={() => setNewDb(false)} title={`New database on ${server.name}`}>
        <NewDbForm
          engine={server.engine}
          pending={createDb.isPending}
          error={createDb.isError ? (createDb.error as any).message : undefined}
          onSubmit={(key, initialCollection) => createDb.mutate({ key, initialCollection })}
          onCancel={() => setNewDb(false)}
        />
      </Modal>
      <Modal open={!!creds} onClose={() => {}} title="Credentials">
        <p className="mb-3 text-[12px] text-muted">Shown once. Store them now.</p>
        <Card className="break-all p-4 font-mono text-[12px]">
          {creds &&
            ["host", "port", "database", "user", "password"].map(
              (k) => creds[k] !== undefined && <div key={k}>{k}: {String(creds[k])}</div>,
            )}
        </Card>
        {creds?.engine === "mongodb" && (
          <MongoConnectionString connection={creds} />
        )}
        <div className="mt-3 flex justify-end">
          <Button
            onClick={() =>
              creds &&
              navigate({ to: "/dashboard/databases/$key", params: { key: creds.key }, search: { tab: "overview" } })
            }
          >
            Done
          </Button>
        </div>
      </Modal>
    </div>
  );
}

const KEY_RE = /^[a-z][a-z0-9_-]{1,30}$/;

function NewDbForm({
  pending,
  error,
  engine,
  disabled = false,
  compact = false,
  showCancel = true,
  onSubmit,
  onCancel,
}: {
  pending: boolean;
  error?: string;
  engine?: string;
  disabled?: boolean;
  compact?: boolean;
  showCancel?: boolean;
  onSubmit: (key: string, initialCollection?: string) => void;
  onCancel: () => void;
}) {
  const [key, setKey] = useState("");
  const [initialCollection, setInitialCollection] = useState("documents");
  const [debounced, setDebounced] = useState("");
  const { data: existing } = useQuery({ queryKey: ["databases"], queryFn: () => get("/v1/databases?branches=1") });

  useEffect(() => {
    const t = setTimeout(() => setDebounced(key), 300);
    return () => clearTimeout(t);
  }, [key]);

  const formatError = key && !KEY_RE.test(key) ? "lowercase letters, numbers, - and _ (2-31 chars)" : undefined;
  const taken = !formatError && !!debounced && (existing ?? []).some((d: any) => d.key === debounced);
  const valid = KEY_RE.test(key) && !formatError && !(taken && key === debounced);
  const hint = formatError ?? (taken && key === debounced ? "name already in use" : undefined);

  return (
    <form
      className={compact ? "space-y-2" : "space-y-3"}
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && !pending && !disabled) onSubmit(key, engine === "mongodb" ? initialCollection : undefined);
      }}
    >
      <Field label="Database name" hint={hint} hintError={!!hint}>
        <Input
          value={key}
          onChange={(e) => setKey(e.target.value.toLowerCase())}
          required
          placeholder="acme"
          pattern="[a-z][a-z0-9_-]{1,30}"
          autoFocus={!compact}
          disabled={disabled}
        />
      </Field>
      {engine === "mongodb" && (
        <Field label="Initial collection" hint="MongoDB creates a database when its first collection is created.">
          <Input
            value={initialCollection}
            onChange={(e) => setInitialCollection(e.target.value.toLowerCase())}
            required
            placeholder="documents"
            pattern="[a-z_][a-z0-9_]{0,62}"
            disabled={disabled}
          />
        </Field>
      )}
      {error && (
        <div className="rounded-md border border-danger/25 bg-danger/10 px-3 py-2 text-[12px] text-danger">{error}</div>
      )}
      <div className="flex justify-end gap-2 pt-1">
        {showCancel && (
          <Button variant="ghost" type="button" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button disabled={pending || !valid || disabled}>{pending ? "Provisioning…" : "Create database"}</Button>
      </div>
    </form>
  );
}

function MongoOverviewPanels({ info }: { info: any }) {
  const metrics = info.mongoMetrics ?? {};
  const operations = metrics.operations ?? {};
  const cache = metrics.wiredTigerCache ?? {};
  const databases = (info.topDatabases ?? []) as any[];
  const formatCount = (value: unknown) => value == null ? "—" : Number(value).toLocaleString();
  const formatSize = (value: unknown) => value == null ? "—" : fmtBytes(Number(value));
  const cacheUsage = cache.bytesInCache != null && cache.maxBytes > 0
    ? `${Math.min(100, (cache.bytesInCache / cache.maxBytes) * 100).toFixed(1)}%`
    : "—";

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card className="p-4">
        <div className="mb-3 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
          <ServerIcon className="h-3.5 w-3.5 text-accent/70" /> MongoDB process
        </div>
        <div className="space-y-2 font-mono text-[12px]">
          <Row k="process" v={metrics.process ?? "—"} />
          <Row k="host" v={metrics.host ?? "—"} />
          <Row k="storage engine" v={metrics.storageEngine ?? "—"} />
          <Row k="total connections created" v={formatCount(metrics.connectionsTotalCreated)} />
        </div>
      </Card>

      <Card className="p-4">
        <div className="mb-3 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
          <MemoryStick className="h-3.5 w-3.5 text-accent/70" /> Process memory
        </div>
        <div className="space-y-2 font-mono text-[12px]">
          <Row k="resident" v={formatSize(metrics.memoryResidentBytes)} />
          <Row k="virtual" v={formatSize(metrics.memoryVirtualBytes)} />
        </div>
        <p className="mt-3 border-t border-line pt-2 text-[10px] text-faint">Reported by MongoDB serverStatus; not host-wide memory.</p>
      </Card>

      <Card className="p-4">
        <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
          <Activity className="h-3.5 w-3.5 text-accent/70" /> Operations since process start
        </div>
        <div className="mb-3 text-[10px] text-faint">Cumulative counters; the Operations/s chart above shows the recent rate.</div>
        <div className="grid grid-cols-2 gap-x-5 gap-y-2 font-mono text-[12px]">
          {[["inserts", operations.insert], ["queries", operations.query], ["updates", operations.update], ["deletes", operations.delete], ["getMore", operations.getmore], ["commands", operations.command]].map(([label, value]) => (
            <Row key={String(label)} k={String(label)} v={formatCount(value)} />
          ))}
        </div>
      </Card>

      <Card className="p-4">
        <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
          <HardDrive className="h-3.5 w-3.5 text-accent/70" /> WiredTiger cache
        </div>
        {cache.bytesInCache == null && cache.maxBytes == null ? (
          <div className="py-3 text-[12px] text-muted">Cache metrics are unavailable for this storage engine or account.</div>
        ) : (
          <div className="space-y-2 font-mono text-[12px]">
            <Row k="in use" v={formatSize(cache.bytesInCache)} />
            <Row k="configured maximum" v={formatSize(cache.maxBytes)} />
            <Row k="cache utilization" v={cacheUsage} />
            <Row k="pages read / written" v={`${formatCount(cache.pagesRead)} / ${formatCount(cache.pagesWritten)}`} />
          </div>
        )}
      </Card>

      <Card className="p-4 md:col-span-2">
        <div className="mb-3 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
          <Database className="h-3.5 w-3.5 text-accent/70" /> Database sizes · top {databases.length}
        </div>
        {databases.length ? (
          <div className="space-y-2">
            {databases.map((database) => (
              <div key={database.name} className="flex items-center justify-between gap-4 border-b border-line/70 pb-2 last:border-0 last:pb-0">
                <span className="truncate font-mono text-[12px] text-text">{database.name}</span>
                <span className="shrink-0 font-mono text-[12px] tabular-nums text-muted">{formatSize(database.sizeBytes)}</span>
              </div>
            ))}
          </div>
        ) : <div className="py-3 text-[12px] text-muted">No user databases are visible to this account.</div>}
        <p className="mt-3 border-t border-line pt-2 text-[10px] text-faint">Sizes come from listDatabases and may be approximate.</p>
      </Card>
    </div>
  );
}

function MongoConnectionString({ connection }: { connection: any }) {
  const srv = connection.mongoOptions?.srv === true;
  const host = connection.host?.includes(":") && !connection.host.startsWith("[")
    ? `[${connection.host}]:${connection.port}`
    : `${connection.host}:${connection.port}`;
  const hosts = srv
    ? connection.host
    : connection.mongoOptions?.hosts?.length
    ? connection.mongoOptions.hosts.join(",")
    : host;
  const params = new URLSearchParams({ authSource: connection.authSource ?? connection.database });
  if (connection.ssl && connection.ssl !== "disable") {
    params.set("tls", "true");
    if (connection.ssl === "require") params.set("tlsAllowInvalidCertificates", "true");
  }
  if (connection.mongoOptions?.replicaSet) params.set("replicaSet", connection.mongoOptions.replicaSet);
  const uri = `mongodb${srv ? "+srv" : ""}://${encodeURIComponent(connection.user)}:${encodeURIComponent(connection.password)}@${hosts}/${encodeURIComponent(connection.database)}?${params}`;
  return (
    <div className="mt-3 flex items-center gap-2 rounded-md border border-line bg-surface2 px-3 py-2">
      <code className="min-w-0 flex-1 break-all font-mono text-[10px] text-muted">{uri}</code>
      <Button variant="outline" onClick={() => void navigator.clipboard.writeText(uri)} title="Copy MongoDB connection URI">
        Copy URI
      </Button>
    </div>
  );
}

const OP_TONE = { safe: "neutral", write: "warn", destructive: "bad" } as const;
const OP_CATEGORIES = ["diagnostics", "sessions", "maintenance", "schema"];

export function OpsPanel({ serverId, fixedDatabase }: { serverId: string; fixedDatabase?: string }) {
  const canWrite = useCan("databases:write", { serverId });
  const { data: ops, isLoading } = useQuery({
    queryKey: ["ops", serverId],
    queryFn: () => get(`/v1/servers/${serverId}/ops`),
  });
  const { data: dbs } = useQuery({
    queryKey: ["svdbs", serverId],
    queryFn: () => get(`/v1/servers/${serverId}/databases`),
    enabled: !fixedDatabase,
  });
  const [running, setRunning] = useState<any>();
  const [result, setResult] = useState<{ op: string; data: unknown }>();
  const [err, setErr] = useState<string>();
  const run = useMutation({
    mutationFn: ({ op, database, args }: any) =>
      post(`/v1/servers/${serverId}/ops/${op.id}`, { database, args }),
    onSuccess: (r, v) => {
      setResult({ op: v.op.label, data: r.result });
      setErr(undefined);
      setRunning(undefined);
    },
    onError: (e: any, v) => {
      setErr(`${e.message} (${e.code ?? ""})`);
      setResult({ op: v.op.label, data: undefined });
    },
  });

  if (isLoading) return <SkeletonRows n={4} />;

  return (
    <div className="space-y-5">
      {OP_CATEGORIES.map((cat) => {
        const list = (ops ?? []).filter((o: any) => o.category === cat && (!fixedDatabase || o.perDatabase));
        if (!list.length) return null;
        return (
          <div key={cat}>
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-faint">{cat}</div>
            <div className="overflow-hidden rounded-lg border border-line">
              {list.map((o: any) => (
                <div key={o.id} className="flex items-center justify-between gap-4 border-b border-line bg-surface px-4 py-2.5 last:border-0">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium">{o.label}</span>
                      <Badge tone={OP_TONE[o.danger as keyof typeof OP_TONE]}>{o.danger}</Badge>
                      {o.perDatabase && <span className="font-mono text-[10px] text-faint">per-db</span>}
                    </div>
                    <div className="mt-0.5 text-[12px] text-muted">{o.desc}</div>
                  </div>
                  <Button
                    variant="outline"
                    disabled={!canWrite}
                    title={canWrite ? undefined : "requires databases:write"}
                    onClick={() =>
                      o.args.length || (o.perDatabase && !fixedDatabase)
                        ? setRunning(o)
                        : run.mutate({ op: o, database: fixedDatabase })
                    }
                  >
                    Run
                  </Button>
                </div>
              ))}
            </div>
          </div>
        );
      })}

      {(result || err) && (
        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-mono text-[12px] text-muted">{result?.op}</span>
            <Button variant="ghost" onClick={() => { setResult(undefined); setErr(undefined); }}>
              Close
            </Button>
          </div>
          {err ? (
            <div className="rounded-md border border-danger/25 bg-danger/10 px-3 py-2 text-[12px] text-danger">{err}</div>
          ) : Array.isArray(result?.data) ? (
            result.data.length === 0 ? (
              <div className="text-[13px] text-muted">no rows</div>
            ) : (
              <div className="max-h-96 overflow-auto">
                <Table head={Object.keys(result.data[0])}>
                  {result.data.map((r: any, i: number) => (
                    <tr key={i} className="border-t border-line/50">
                      {Object.values(r).map((v: any, j) => (
                        <td key={j} className="px-4 py-1.5 font-mono text-[11px] text-muted" title={String(v ?? "")}>
                          {v === null ? <span className="text-faint">null</span> : String(v)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </Table>
              </div>
            )
          ) : (
            <pre className="overflow-auto font-mono text-[12px] text-muted">{JSON.stringify(result?.data, null, 2)}</pre>
          )}
        </Card>
      )}

      {running && (
        <Modal open onClose={() => setRunning(undefined)} title={running.label}>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const args = Object.fromEntries(
                running.args.map((a: any) => [
                  a.name,
                  a.type === "number" ? Number(f.get(a.name)) : a.type === "boolean" ? f.get(a.name) === "on" : f.get(a.name),
                ]),
              );
              run.mutate({ op: running, database: fixedDatabase ?? ((f.get("database") as string) || undefined), args });
            }}
          >
            {running.perDatabase && !fixedDatabase && (
              <Field label="Database">
                <Select name="database" required>
                  {(dbs ?? []).map((d: any) => (
                    <option key={d.name} value={d.name}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {running.args.map((a: any) =>
              a.type === "select" ? (
                <Field key={a.name} label={a.label}>
                  <Select name={a.name} defaultValue={a.default as string}>
                    {a.options.map((o: string) => (
                      <option key={o}>{o}</option>
                    ))}
                  </Select>
                </Field>
              ) : a.type === "boolean" ? (
                <label key={a.name} className="flex items-center gap-2 text-[13px] text-muted">
                  <input type="checkbox" name={a.name} className="accent-[#3ddc84]" /> {a.label}
                </label>
              ) : (
                <Field key={a.name} label={a.label}>
                  <Input name={a.name} type={a.type === "number" ? "number" : "text"} required={a.required} defaultValue={a.default as string} />
                </Field>
              ),
            )}
            {running.danger === "destructive" && (
              <div className="rounded-md border border-danger/25 bg-danger/10 px-3 py-2 text-[12px] text-danger">
                Destructive operation. It cannot be undone.
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" type="button" onClick={() => setRunning(undefined)}>
                Cancel
              </Button>
              <Button disabled={run.isPending}>{run.isPending ? "Running…" : "Run"}</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

const cmTheme = EditorView.theme({
  "&": { backgroundColor: "var(--surface2)", color: "var(--foreground)", fontSize: "12px" },
  ".cm-content": { fontFamily: "var(--font-mono)", padding: "8px 0", caretColor: "var(--accent)" },
  ".cm-gutters": {
    fontFamily: "var(--font-mono)",
    backgroundColor: "var(--surface2)",
    color: "var(--faint)",
    border: "none",
    borderRight: "1px solid var(--border)",
  },
  ".cm-activeLine": { backgroundColor: "var(--surface3)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--muted)" },
  "&.cm-focused": { outline: "none" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "var(--surface3) !important" },
  ".cm-cursor": { borderLeftColor: "var(--accent)" },
  ".cm-tooltip": { backgroundColor: "var(--surface2)", color: "var(--foreground)", border: "1px solid var(--border)" },
});

function readHist(k: string): any[] {
  try {
    return JSON.parse(localStorage.getItem(k) ?? "[]");
  } catch {
    return [];
  }
}

type SqlTab = { id: string; title: string; sql: string };

let tabSeq = 0;
function mkTab(n: number): SqlTab {
  return { id: `t${Date.now().toString(36)}${tabSeq++}`, title: `query ${n}`, sql: "" };
}

function tabTitle(sql: string, n: number) {
  return sql.trim().replace(/\s+/g, " ").slice(0, 16) || `query ${n}`;
}

const READONLY_OK = new Set(["select", "with", "explain", "show"]);

function firstKeyword(sql: string) {
  const s = sql.replace(/^\s*(?:--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/\s*)*/, "");
  return (s.match(/^[a-zA-Z]+/)?.[0] ?? "").toLowerCase();
}

function readTabs(k: string): { tabs: SqlTab[]; active: string } {
  try {
    const v = JSON.parse(localStorage.getItem(k) ?? "null");
    if (v && Array.isArray(v.tabs) && v.tabs.length)
      return { tabs: v.tabs, active: v.tabs.some((t: SqlTab) => t.id === v.active) ? v.active : v.tabs[0].id };
  } catch {}
  const t = mkTab(1);
  return { tabs: [t], active: t.id };
}

const sqlHighlight = HighlightStyle.define([
  { tag: tt.keyword, color: "var(--accent)" },
  { tag: [tt.string, tt.bool, tt.null], color: "#e8b86d" },
  { tag: tt.number, color: "#b5cea8" },
  { tag: tt.comment, color: "var(--faint)" },
  { tag: tt.typeName, color: "#4ec9b0" },
  { tag: tt.function(tt.variableName), color: "#8ab4f8" },
  { tag: tt.propertyName, color: "#9cdcfe" },
  { tag: [tt.operator, tt.punctuation], color: "var(--muted)" },
]);

export function SqlPanel({ serverId, fixedDatabase, databaseKey }: { serverId: string; fixedDatabase?: string; databaseKey?: string }) {
  const qc = useQueryClient();
  const { data: server } = useQuery({
    queryKey: ["server", serverId],
    queryFn: () => get(`/v1/servers/${serverId}`),
  });
  const { data: dbs } = useQuery({
    queryKey: ["svdbs", serverId],
    queryFn: () => get(`/v1/servers/${serverId}/databases`),
  });
  const [dbName, setDbName] = useState(fixedDatabase ?? "");
  useEffect(() => {
    if (fixedDatabase) {
      if (dbName !== fixedDatabase) setDbName(fixedDatabase);
      return;
    }
    const available = (dbs ?? []).filter((d: any) => d.allowConnections !== false);
    if (!available.some((d: any) => d.name === dbName) && available[0]) setDbName(available[0].name);
  }, [fixedDatabase, dbs, dbName]);
  const selectedDbKey = databaseKey ?? dbs?.find((d: any) => d.name === dbName)?.databaseKey ?? undefined;
  const canWrite = useCan("databases:write", { serverId, dbKey: selectedDbKey });
  const { data: sqlRoles } = useQuery({
    queryKey: ["sql-roles", serverId, dbName],
    queryFn: () => get(`/v1/servers/${serverId}/sql-roles?database=${encodeURIComponent(dbName)}`),
    enabled: !!dbName && canWrite,
  });
  const [roleName, setRoleName] = useState("");
  const selectedRole = sqlRoles?.some((role: any) => role.name === roleName)
    ? roleName
    : sqlRoles?.find((role: any) => role.isDefault)?.name ?? "";
  useEffect(() => {
    const defaultRole = sqlRoles?.find((role: any) => role.isDefault)?.name;
    if (defaultRole && roleName !== defaultRole) setRoleName(defaultRole);
  }, [serverId, dbName, sqlRoles]);
  const tabsKey = `ndb_sql_tabs:${serverId}:${dbName}`;
  const [tabState, setTabState] = useState(() => readTabs(tabsKey));
  const { tabs } = tabState;
  const activeTab = tabs.find((t) => t.id === tabState.active) ?? tabs[0];
  const sql = activeTab.sql;
  const updateTabs = (next: SqlTab[], active: string) => {
    setTabState({ tabs: next, active });
    localStorage.setItem(tabsKey, JSON.stringify({ tabs: next, active }));
  };
  const setSql = (v: string) =>
    updateTabs(
      tabs.map((t, i) => (t.id === activeTab.id ? { ...t, sql: v, title: tabTitle(v, i + 1) } : t)),
      activeTab.id,
    );
  const addTab = () => {
    const t = mkTab(tabs.length + 1);
    updateTabs([...tabs, t], t.id);
  };
  const closeTab = (id: string) => {
    if (tabs.length <= 1) return;
    const next = tabs.filter((t) => t.id !== id);
    updateTabs(next, id === activeTab.id ? next[next.length - 1].id : activeTab.id);
  };
  const pendingSql = useRef<string | undefined>(undefined);
  useEffect(() => {
    const st = readTabs(tabsKey);
    if (pendingSql.current !== undefined) {
      const t = mkTab(st.tabs.length + 1);
      t.sql = pendingSql.current;
      t.title = tabTitle(t.sql, st.tabs.length + 1);
      st.tabs = [...st.tabs, t];
      st.active = t.id;
      localStorage.setItem(tabsKey, JSON.stringify(st));
      pendingSql.current = undefined;
    }
    setTabState(st);
  }, [tabsKey]);
  const loadSql = (s: string, db?: string) => {
    if (!fixedDatabase && db && db !== dbName) {
      pendingSql.current = s;
      setDbName(db);
    } else {
      setSql(s);
    }
  };
  const { data: schemaMap } = useQuery({
    queryKey: ["schema-map", serverId, dbName],
    queryFn: () => get(`/v1/servers/${serverId}/databases/${encodeURIComponent(dbName)}/schema-map`),
    enabled: !!dbName,
  });
  const [result, setResult] = useState<any>();
  const [err, setErr] = useState<string>();
  const [mode, setMode] = useState<"result" | "plan">("result");
  const [planRaw, setPlanRaw] = useState(false);
  const [expOpen, setExpOpen] = useState(false);
  const [savedOpen, setSavedOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const histKey = `ndb_sql_hist:${serverId}:${dbName}`;
  const [history, setHistory] = useState<any[]>(() => readHist(histKey));
  useEffect(() => setHistory(readHist(histKey)), [histKey]);
  const pushHist = (h: any) => {
    const rest = readHist(histKey).filter((x) => x.sql !== h.sql);
    const next = [h, ...rest].slice(0, 20);
    localStorage.setItem(histKey, JSON.stringify(next));
    setHistory(next);
  };
  const run = useMutation({
    mutationFn: (s: string) => post(`/v1/servers/${serverId}/query`, { database: dbName, sql: s, role: selectedRole }),
    onSuccess: (r, s) => {
      setResult(r);
      setMode("result");
      setErr(undefined);
      pushHist({ id: Date.now(), sql: s, database: dbName, role: r.role, status: "ok", ms: r.ms, rowCount: r.rowCount, createdAt: Date.now() });
    },
    onError: (e: any, s) => {
      setErr(`${e.message} (${e.code ?? ""})`);
      setResult(undefined);
      pushHist({ id: Date.now(), sql: s, database: dbName, role: selectedRole, status: "error", createdAt: Date.now() });
    },
  });
  const explain = useMutation({
    mutationFn: (s: string) =>
      post(`/v1/servers/${serverId}/query`, { database: dbName, sql: `EXPLAIN (ANALYZE true, FORMAT JSON) ${s}`, role: selectedRole }),
    onSuccess: (r) => {
      setResult(r);
      setMode("plan");
      setPlanRaw(false);
      setErr(undefined);
    },
    onError: (e: any) => {
      setErr(`${e.message} (${e.code ?? ""})`);
      setResult(undefined);
    },
  });
  const { data: saved } = useQuery({
    queryKey: ["savedq", serverId],
    queryFn: () => get(`/v1/servers/${serverId}/queries`),
  });
  const saveQ = useMutation({
    mutationFn: (b: { name: string; sql: string; database: string }) =>
      post(`/v1/servers/${serverId}/queries`, b),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["savedq", serverId] });
      setSaveOpen(false);
      toast.success("Query saved");
    },
    onError: (e: any) => toast.error(`${e.message} (${e.code ?? ""})`),
  });
  const delQ = useMutation({
    mutationFn: (qid: string) => del(`/v1/servers/${serverId}/queries/${qid}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["savedq", serverId] }),
  });

  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyClosing, setHistoryClosing] = useState(false);
  const toggleHistory = () => {
    if (!historyOpen) return setHistoryOpen(true);
    setHistoryClosing(true);
    setTimeout(() => {
      setHistoryOpen(false);
      setHistoryClosing(false);
    }, 150);
  };
  const roBlocked = !!server?.readOnly && !READONLY_OK.has(firstKeyword(sql));
  const runRef = useRef<() => void>(() => {});
  runRef.current = () => {
    if (sql.trim() && dbName && selectedRole && canWrite && !roBlocked && !run.isPending) run.mutate(sql);
  };
  const download = (content: string, name: string, type: string) => {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };
  const exportResult = (fmt: "csv" | "json" | "sql") => {
    if (!result?.fields?.length) return;
    setExpOpen(false);
    const fields: string[] = result.fields;
    if (fmt === "csv") {
      const esc = (v: any) => {
        if (v === null || v === undefined) return "";
        const s = typeof v === "object" ? JSON.stringify(v) : String(v);
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      download(
        [fields.map(esc).join(","), ...result.rows.map((r: any) => fields.map((f) => esc(r[f])).join(","))].join("\n"),
        "query-result.csv",
        "text/csv",
      );
    } else if (fmt === "json") {
      download(JSON.stringify(result.rows, null, 2), "query-result.json", "application/json");
    } else {
      const qi = (s: string) => `"${s.replace(/"/g, '""')}"`;
      const lit = (v: any) =>
        v === null || v === undefined
          ? "NULL"
          : typeof v === "number" || typeof v === "boolean"
            ? String(v)
            : `'${String(typeof v === "object" ? JSON.stringify(v) : v).replace(/'/g, "''")}'`;
      const cols = fields.map(qi).join(", ");
      download(
        result.rows
          .map((r: any) => `INSERT INTO "query_result" (${cols}) VALUES (${fields.map((f) => lit(r[f])).join(", ")});`)
          .join("\n"),
        "query-result.sql",
        "text/plain",
      );
    }
  };
  const formatActive = () => {
    try {
      setSql(formatSqlText(sql, { language: "postgresql" }));
    } catch {
      toast.error("Can't format");
    }
  };
  const extensions = useMemo(
    () => [
      sqlLang({ schema: schemaMap ?? {} }),
      Prec.highest(keymap.of([{ key: "Mod-Enter", run: () => (runRef.current(), true) }])),
      cmTheme,
      syntaxHighlighting(sqlHighlight),
    ],
    [schemaMap],
  );

  return (
    <div className="flex items-start gap-4">
      <div className="min-w-0 flex-1 space-y-3">
      <div className="flex items-center gap-2">
        {!fixedDatabase && (
          <Select aria-label="Database" value={dbName} onChange={(e) => { setDbName(e.target.value); setRoleName(""); }}>
            {!dbName && <option value="">Select database…</option>}
            {(dbs ?? []).filter((d: any) => d.allowConnections !== false).map((d: any) => (
              <option key={d.name} value={d.name}>
                {d.name}
              </option>
            ))}
          </Select>
        )}
        <Select
          aria-label="Role"
          value={selectedRole}
          onChange={(e) => setRoleName(e.target.value)}
          disabled={!canWrite || !sqlRoles?.length}
          title={canWrite ? "Run SQL as this database role" : "requires databases:write"}
        >
          {(sqlRoles ?? []).map((role: any) => (
            <option key={role.name} value={role.name}>{role.label}</option>
          ))}
          {!sqlRoles?.length && <option value="">No available roles</option>}
        </Select>
        <span className="font-mono text-[10px] text-faint">
          ctrl+enter to run · as {selectedRole || "—"} · rows capped at 500
          {server?.readOnly ? " · read-only" : ""}
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          <Button
            variant="ghost"
            onClick={() => setSaveOpen(true)}
            disabled={!sql.trim() || !dbName || !canWrite}
            title={canWrite ? "Save query" : "requires databases:write"}
          >
            <Bookmark className="h-3.5 w-3.5" />
          </Button>
          <div className="relative">
            <Button
              variant="ghost"
              onClick={() => setSavedOpen((v) => !v)}
              title="Saved queries"
              className={savedOpen ? "text-accent" : ""}
            >
              Saved
            </Button>
            {savedOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setSavedOpen(false)} />
                <div className="absolute right-0 top-full z-20 mt-1 max-h-[calc(100dvh-4rem)] w-[min(20rem,calc(100vw-2rem))] overflow-hidden rounded-md border border-line bg-surface shadow-xl animate-in fade-in-0 zoom-in-95 duration-100 motion-reduce:animate-none">
                  <div className="border-b border-line px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-faint">
                    Saved queries
                  </div>
                  <div className="max-h-[calc(100dvh-7rem)] overflow-y-auto overscroll-contain">
                    {(saved ?? []).length === 0 ? (
                      <div className="px-3 py-3 text-[12px] text-muted">No saved queries.</div>
                    ) : (
                      (saved ?? []).map((q: any) => (
                        <div
                          key={q.id}
                          className="flex items-start gap-2 border-b border-line/60 px-3 py-2 last:border-0 hover:bg-panel"
                        >
                          <button
                            className="min-w-0 flex-1 text-left"
                            title={q.sql}
                            onClick={() => {
                              loadSql(q.sql, q.database);
                              setSavedOpen(false);
                            }}
                          >
                            <span className="block truncate text-[12px] font-medium">{q.name}</span>
                            <span className="block truncate font-mono text-[11px] text-muted">
                              {q.sql.replace(/\s+/g, " ")}
                            </span>
                            <span className="mt-0.5 block font-mono text-[10px] text-faint">{q.database ?? "—"}</span>
                          </button>
                          <button
                            onClick={() => delQ.mutate(q.id)}
                            className="mt-0.5 shrink-0 text-faint transition-colors hover:text-danger"
                            title="Delete saved query"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
          <Button variant="ghost" onClick={formatActive} disabled={!sql.trim()} title="Format SQL">
            <WandSparkles className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            onClick={toggleHistory}
            title="Query history"
            className={historyOpen ? "text-accent" : ""}
          >
            <History className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="outline"
            onClick={() => explain.mutate(sql)}
            disabled={explain.isPending || run.isPending || !sql.trim() || !dbName || !selectedRole || !canWrite || roBlocked}
            title={roBlocked ? "server is read-only" : canWrite ? "EXPLAIN (ANALYZE true)" : "requires databases:write"}
          >
            {explain.isPending ? "Explaining…" : "Explain"}
          </Button>
          <Button
            onClick={() => run.mutate(sql)}
            disabled={run.isPending || explain.isPending || !sql.trim() || !dbName || !selectedRole || !canWrite || roBlocked}
            title={roBlocked ? "server is read-only" : canWrite ? undefined : "requires databases:write"}
          >
            {run.isPending ? "Running…" : "Run"}
          </Button>
        </div>
      </div>
      <div className="flex items-center gap-1 overflow-x-auto">
        {tabs.map((t, i) => (
          <div
            key={t.id}
            role="button"
            tabIndex={0}
            onClick={() => updateTabs(tabs, t.id)}
            onKeyDown={(e) => e.key === "Enter" && updateTabs(tabs, t.id)}
            className={`group flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors ${
              t.id === activeTab.id
                ? "border-line bg-surface2 text-text"
                : "border-transparent text-faint hover:bg-surface2/50 hover:text-muted"
            }`}
          >
            <span className="max-w-36 truncate">{t.title || `query ${i + 1}`}</span>
            {tabs.length > 1 && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(t.id);
                }}
                className="shrink-0 text-faint transition-colors hover:text-danger"
                title="Close tab"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        ))}
        <button
          onClick={addTab}
          className="shrink-0 rounded-md p-1 text-faint transition-colors hover:bg-surface2/50 hover:text-accent"
          title="New query tab"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="overflow-hidden rounded-md border border-border transition-colors focus-within:border-accent/50">
        <CodeMirror
          value={sql}
          onChange={setSql}
          extensions={extensions}
          height="320px"
          theme="none"
          placeholder="SELECT * FROM pg_stat_activity;"
          basicSetup={{
            lineNumbers: true,
            foldGutter: false,
            highlightActiveLine: true,
            autocompletion: true,
            searchKeymap: true,
          }}
        />
      </div>
      {err && (
        <div className="rounded-md border border-danger/25 bg-danger/10 px-3 py-2 font-mono text-[12px] text-danger">{err}</div>
      )}
      {result && (
        <Card className="overflow-hidden">
          <div className="flex items-center gap-3 border-b border-line px-4 py-2 font-mono text-[10px] text-faint">
            <span>{result.ms}ms</span>
            {result.role && <span>as {result.role}</span>}
            {mode === "plan" ? (
              <span>query plan</span>
            ) : (
              <>
                <span>{result.rowCount} rows</span>
                {result.truncated && <span className="text-warn">truncated at 500</span>}
              </>
            )}
            {mode === "plan" && (
              <button
                onClick={() => setPlanRaw((v) => !v)}
                className="ml-auto text-faint transition-colors hover:text-accent"
                title="Toggle raw plan output"
              >
                {planRaw ? "tree" : "raw"}
              </button>
            )}
            {mode === "result" && result.fields?.length > 0 && (
              <div className="relative ml-auto">
                <button
                  onClick={() => setExpOpen((v) => !v)}
                  className="text-faint transition-colors hover:text-accent"
                  title="Export results"
                >
                  <Download className="h-3.5 w-3.5" />
                </button>
                {expOpen && (
                  <>
                    <div className="fixed inset-0 z-10" onClick={() => setExpOpen(false)} />
                    <div className="absolute right-0 top-full z-20 mt-1 w-24 overflow-hidden rounded-md border border-line bg-surface shadow-xl animate-in fade-in-0 zoom-in-95 duration-100 motion-reduce:animate-none">
                      {(["csv", "json", "sql"] as const).map((f) => (
                        <button
                          key={f}
                          onClick={() => exportResult(f)}
                          className="block w-full px-3 py-1.5 text-left font-mono text-[11px] text-muted transition-colors hover:bg-panel hover:text-text"
                        >
                          .{f}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
          {mode === "plan" ? (
            <PlanView result={result} raw={planRaw} />
          ) : (
            result.fields.length > 0 && (
              <div className="max-h-96 overflow-auto">
                <Table head={result.fields}>
                  {result.rows.map((r: any, i: number) => (
                    <tr key={i} className="border-t border-line/50">
                      {result.fields.map((f: string, j: number) => (
                        <td key={j} className="max-w-64 truncate px-4 py-1.5 font-mono text-[11px] text-muted" title={String(r[f] ?? "")}>
                          {r[f] === null ? <span className="text-faint">null</span> : String(r[f])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </Table>
              </div>
            )
          )}
        </Card>
      )}
      </div>

      {historyOpen && (history ?? []).length > 0 && (
        <aside
          className={`flex w-64 shrink-0 flex-col rounded-lg border border-line bg-surface duration-150 ${
            historyClosing
              ? "animate-out fade-out slide-out-to-right-2"
              : "animate-in fade-in slide-in-from-right-2"
          }`}
          aria-label="Query history"
        >
          <div className="flex items-center justify-between border-b border-line px-3 py-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">History</span>
            <span className="font-mono text-[10px] text-faint">{history!.length}</span>
          </div>
          <div className="max-h-[480px] overflow-y-auto">
            {history!.slice(0, 20).map((h: any) => (
              <button
                key={h.id}
                onClick={() => loadSql(h.sql, h.database)}
                className="flex w-full items-start gap-2 border-b border-line/60 px-3 py-2 text-left transition-colors last:border-0 hover:bg-panel"
                title={h.sql}
              >
                <span className="mt-px shrink-0">
                  <Badge tone={h.status === "ok" ? "ok" : "bad"}>{h.status}</Badge>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-[11px] text-muted">
                    {h.sql.replace(/\s+/g, " ")}
                  </span>
                  <span className="mt-0.5 block font-mono text-[10px] text-faint">
                    {h.ms != null ? `${h.ms}ms` : ""}
                    {h.rowCount != null ? ` · ${h.rowCount}r` : ""}
                    {h.role ? ` · as ${h.role}` : ""}
                    {!fixedDatabase && ` · ${h.database}`}
                    {" · "}
                    {new Date(h.createdAt).toLocaleTimeString()}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </aside>
      )}

      {saveOpen && (
        <Modal open onClose={() => setSaveOpen(false)} title="Save query">
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              saveQ.mutate({ name: f.get("name") as string, sql, database: dbName });
            }}
          >
            <Field label="Name">
              <Input name="name" required autoFocus />
            </Field>
            <div className="max-h-24 overflow-auto whitespace-pre-wrap rounded-md border border-line bg-surface2 px-3 py-2 font-mono text-[11px] text-muted">
              {sql}
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" type="button" onClick={() => setSaveOpen(false)}>
                Cancel
              </Button>
              <Button disabled={saveQ.isPending}>{saveQ.isPending ? "Saving…" : "Save"}</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

function ExtensionsCard({ server, managedDbs }: { server: any; managedDbs: any[] }) {
  const qc = useQueryClient();
  const canWrite = useCan("databases:write", { serverId: server.id });
  const { data: exts } = useQuery({
    queryKey: ["svext", server.id],
    queryFn: () => get(`/v1/servers/${server.id}/extensions`),
  });
  const [browse, setBrowse] = useState(false);
  const [enabling, setEnabling] = useState<string>();
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["svext", server.id] });
    qc.invalidateQueries({ queryKey: ["svinfo", server.id] });
    qc.invalidateQueries({ queryKey: ["server", server.id] });
  };
  const enable = useMutation({
    mutationFn: ({ name, database }: { name: string; database: string }) =>
      post(`/v1/servers/${server.id}/extensions/${encodeURIComponent(name)}`, { database }),
    onSuccess: () => {
      invalidate();
      setEnabling(undefined);
      toast.success("Extension enabled");
    },
    onError: (e: any) => toast.error(`${e.message} (${e.code ?? ""})`),
  });
  const remove = useMutation({
    mutationFn: (name: string) => del(`/v1/servers/${server.id}/extensions/${encodeURIComponent(name)}`),
    onSuccess: () => toast.success("Extension removed"),
    onError: (e: any) => toast.error(`${e.message} (${e.code ?? ""})`),
    onSettled: invalidate,
  });
  const installed = (exts ?? []).filter((e: any) => e.installed);
  const available = (exts ?? []).filter((e: any) => !e.installed);
  const extRow = (e: any, isInstalled: boolean) => (
    <div key={e.name} className="flex items-center gap-3 py-2">
      <span className={`h-2 w-2 shrink-0 rounded-full ${isInstalled ? "bg-accent" : "bg-surface3"}`} />
      <span className="shrink-0 font-mono text-[12px]">{e.name}</span>
      <span className="shrink-0 font-mono text-[11px] text-faint">
        {isInstalled ? e.version : e.defaultVersion}
      </span>
      {e.comment && (
        <span className="min-w-0 flex-1 truncate text-[11px] text-muted" title={e.comment}>
          {e.comment}
        </span>
      )}
      <span className="ml-auto shrink-0">
        {isInstalled ? (
          e.name === "plpgsql" ? (
            <span className="font-mono text-[10px] text-faint">required</span>
          ) : (
            <Confirm
              title={`Remove ${e.name}?`}
              desc="This drops the extension. Objects depending on it may break."
              confirmLabel="Remove"
              destructive
              onConfirm={() => remove.mutate(e.name)}
              trigger={
                <button
                  className="text-faint transition-colors hover:text-danger disabled:opacity-40"
                  disabled={!canWrite}
                  title={canWrite ? "Remove extension" : "requires databases:write"}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              }
            />
          )
        ) : (
          <Button
            variant="outline"
            disabled={!canWrite || !managedDbs.length || enable.isPending}
            title={canWrite ? undefined : "requires databases:write"}
            onClick={() => setEnabling(e.name)}
          >
            Enable
          </Button>
        )}
      </span>
    </div>
  );
  return (
    <Card className="p-4">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
          <Puzzle className="h-3.5 w-3.5 text-accent/70" /> Extensions · {exts ? installed.length : "…"} installed
        </div>
        {available.length > 0 && (
          <button
            onClick={() => setBrowse((v) => !v)}
            className="flex items-center gap-1 font-mono text-[11px] text-faint transition-colors hover:text-accent"
          >
            {browse ? "hide" : "browse"} available · {available.length}
            <ChevronRight className={`h-3 w-3 transition-transform ${browse ? "rotate-90" : ""}`} />
          </button>
        )}
      </div>
      {exts === undefined ? (
        <SkeletonRows n={2} />
      ) : installed.length === 0 ? (
        <div className="text-[12px] text-muted">No extensions installed.</div>
      ) : (
        <div className="divide-y divide-line/60">{installed.map((e: any) => extRow(e, true))}</div>
      )}
      {browse && available.length > 0 && (
        <div className="mt-3 border-t border-line pt-1">
          <div className="divide-y divide-line/60">{available.map((e: any) => extRow(e, false))}</div>
        </div>
      )}
      <Modal open={!!enabling} onClose={() => setEnabling(undefined)} title={`Enable ${enabling}`}>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            enable.mutate({ name: enabling!, database: f.get("database") as string });
          }}
        >
          <Field label="Database" hint="Extensions are installed per database.">
            <Select name="database" required>
              {managedDbs.map((d: any) => (
                <option key={d.key} value={d.database}>
                  {d.key} · {d.database}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" type="button" onClick={() => setEnabling(undefined)}>
              Cancel
            </Button>
            <Button disabled={enable.isPending}>{enable.isPending ? "Enabling…" : "Enable"}</Button>
          </div>
        </form>
      </Modal>
    </Card>
  );
}

function DbJobs({ db, canWrite }: { db: any; canWrite: boolean }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<any>();
  const [editErr, setEditErr] = useState<string>();
  const { data: jobs } = useQuery({
    queryKey: ["dbjobs", db.key],
    queryFn: () => get(`/v1/databases/${db.key}/jobs`),
  });
  const delJob = useMutation({
    mutationFn: (jobId: string) => del(`/v1/databases/${db.key}/jobs/${jobId}`),
    onSuccess: () => toast.success("Job deleted"),
    onError: (e: any) => toast.error(`${e.message} (${e.code ?? ""})`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["dbjobs", db.key] }),
  });
  const updJob = useMutation({
    mutationFn: ({ jobId, body }: { jobId: string; body: any }) =>
      patch(`/v1/databases/${db.key}/jobs/${jobId}`, body),
    onSuccess: () => {
      setEditing(undefined);
      setEditErr(undefined);
      toast.success("Job updated");
    },
    onError: (e: any) => setEditErr(`${e.message} (${e.code ?? ""})`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["dbjobs", db.key] }),
  });
  return (
    <div className="py-2">
      <div className="flex items-center gap-2">
        <span className="font-mono text-[12px]">{db.key}</span>
        <span className="font-mono text-[10px] text-faint">{db.database}</span>
      </div>
      {jobs === undefined ? (
        <div className="mt-1 font-mono text-[11px] text-faint">loading…</div>
      ) : jobs.length === 0 ? (
        <div className="mt-1 font-mono text-[11px] text-faint">no jobs</div>
      ) : (
        <div className="mt-1 space-y-1">
          {jobs.map((j: any) => (
            <div key={j.id} className="flex items-center gap-2 font-mono text-[11px]">
              <Badge tone={j.enabled ? "ok" : "neutral"}>{String(j.kind).replace(/_/g, " ")}</Badge>
              <span className="text-muted">every {j.intervalMin}m</span>
              {j.kind === "backup" && (
                <span className="text-faint">keep {j.keepLast} · {j.retentionDays}d</span>
              )}
              <span className="text-faint">
                last {j.lastRunAt ? new Date(j.lastRunAt).toLocaleString() : "never"}
              </span>
              {j.lastStatus === "failed" && (
                <span title={j.lastError ?? undefined}>
                  <Badge tone="bad">failed</Badge>
                </span>
              )}
              {j.lastStatus === "ok" && j.lastError && (
                <span className="max-w-40 truncate text-warn" title={j.lastError}>{j.lastError}</span>
              )}
              <span className="ml-auto flex items-center gap-1">
                <button
                  className="text-faint transition-colors hover:text-text disabled:opacity-40"
                  disabled={!canWrite}
                  title={canWrite ? "Edit job" : "requires databases:write"}
                  onClick={() => {
                    setEditing(j);
                    setEditErr(undefined);
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <Confirm
                  title="Delete job?"
                  desc={`Removes the ${String(j.kind).replace(/_/g, " ")} job on ${db.key}.`}
                  confirmLabel="Delete"
                  destructive
                  onConfirm={() => delJob.mutate(j.id)}
                  trigger={
                    <button
                      className="text-faint transition-colors hover:text-danger disabled:opacity-40"
                      disabled={!canWrite}
                      title={canWrite ? "Delete job" : "requires databases:write"}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  }
                />
              </span>
            </div>
          ))}
        </div>
      )}
      <Modal open={!!editing} onClose={() => setEditing(undefined)} title={`Edit ${String(editing?.kind ?? "").replace(/_/g, " ")} job on ${db.key}`}>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            updJob.mutate({
              jobId: editing.id,
              body: {
                intervalMin: Number(f.get("intervalMin")),
                enabled: f.get("enabled") === "on",
                ...(editing.kind === "backup"
                  ? { keepLast: Number(f.get("keepLast")), retentionDays: Number(f.get("retentionDays")) }
                  : {}),
              },
            });
          }}
        >
          <Field label="Every (min)">
            <Input name="intervalMin" type="number" min={1} max={10080} required defaultValue={editing?.intervalMin} className="w-24" />
          </Field>
          {editing?.kind === "backup" && (
            <>
              <Field label="Keep last">
                <Input name="keepLast" type="number" min={1} max={200} required defaultValue={editing?.keepLast ?? 5} className="w-20" />
              </Field>
              <Field label="Retention (days)">
                <Input name="retentionDays" type="number" min={1} max={3650} required defaultValue={editing?.retentionDays ?? 30} className="w-24" />
              </Field>
            </>
          )}
          <label className="flex h-8 items-center gap-1.5 font-mono text-[11px] text-muted">
            <input name="enabled" type="checkbox" defaultChecked={editing?.enabled !== false} /> enabled
          </label>
          <Button disabled={updJob.isPending}>{updJob.isPending ? "Saving…" : "Save"}</Button>
        </form>
        {editErr && <p className="mt-2 text-[12px] text-danger">{editErr}</p>}
      </Modal>
    </div>
  );
}

function MaintenanceCard({ server, managedDbs }: { server: any; managedDbs: any[] }) {
  const qc = useQueryClient();
  const canWrite = useCan("databases:write", { serverId: server.id });
  const [adding, setAdding] = useState(false);
  const [jobKind, setJobKind] = useState("vacuum");
  const addJob = useMutation({
    mutationFn: ({ key, kind, intervalMin, keepLast, retentionDays }: { key: string; kind: string; intervalMin: number; keepLast?: number; retentionDays?: number }) =>
      post(`/v1/databases/${key}/jobs`, { kind, intervalMin, ...(kind === "backup" ? { keepLast, retentionDays } : {}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["dbjobs"] });
      setAdding(false);
      toast.success("Job scheduled");
    },
    onError: (e: any) => toast.error(`${e.message} (${e.code ?? ""})`),
  });
  return (
    <Card className="p-4">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
          <CalendarClock className="h-3.5 w-3.5 text-accent/70" /> Scheduled maintenance
        </div>
        {managedDbs.length > 0 && (
          <Button
            variant="ghost"
            onClick={() => setAdding((v) => !v)}
            disabled={!canWrite}
            title={canWrite ? undefined : "requires databases:write"}
          >
            <Plus className="h-3.5 w-3.5" /> Add job
          </Button>
        )}
      </div>
      {adding && (
        <form
          className="mb-3 flex items-end gap-2 rounded-md border border-line bg-surface2 p-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            addJob.mutate({
              key: f.get("db") as string,
              kind: f.get("kind") as string,
              intervalMin: Number(f.get("intervalMin")),
              keepLast: Number(f.get("keepLast") || 5),
              retentionDays: Number(f.get("retentionDays") || 30),
            });
          }}
        >
          <Field label="Database">
            <Select name="db" required>
              {managedDbs.map((d: any) => (
                <option key={d.key} value={d.key}>
                  {d.key}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Kind">
            <Select name="kind" required value={jobKind} onChange={(e) => setJobKind(e.target.value)}>
              <option value="vacuum">vacuum</option>
              <option value="analyze">analyze</option>
              <option value="vacuum_analyze">vacuum analyze</option>
              <option value="backup">backup (pg_dump)</option>
            </Select>
          </Field>
          <Field label="Every (min)">
            <Input name="intervalMin" type="number" min={1} required defaultValue={1440} className="w-24" />
          </Field>
          {jobKind === "backup" && (
            <>
              <Field label="Keep last">
                <Input name="keepLast" type="number" min={1} max={200} defaultValue={5} className="w-20" />
              </Field>
              <Field label="Retention (days)">
                <Input name="retentionDays" type="number" min={1} max={3650} defaultValue={30} className="w-24" />
              </Field>
            </>
          )}
          <Button disabled={addJob.isPending}>{addJob.isPending ? "Adding…" : "Add"}</Button>
        </form>
      )}
      {managedDbs.length === 0 ? (
        <div className="text-[12px] text-muted">No managed databases on this server.</div>
      ) : (
        <div className="divide-y divide-line/60">
          {managedDbs.map((d: any) => (
            <DbJobs key={d.key} db={d} canWrite={canWrite} />
          ))}
        </div>
      )}
    </Card>
  );
}

function parsePlan(result: any): { root: any; planning?: number; execution?: number } | undefined {
  try {
    let v = result?.rows?.[0]?.[result?.fields?.[0]];
    if (typeof v === "string") v = JSON.parse(v);
    const o = Array.isArray(v) ? v[0] : v;
    const root = o?.Plan ?? (o?.["Node Type"] ? o : undefined);
    if (!root) return undefined;
    return { root, planning: o?.["Planning Time"], execution: o?.["Execution Time"] };
  } catch {
    return undefined;
  }
}

function PlanView({ result, raw }: { result: any; raw: boolean }) {
  const plan = useMemo(() => parsePlan(result), [result]);
  if (raw || !plan)
    return (
      <pre className="max-h-96 overflow-auto px-4 py-3 font-mono text-[11px] leading-relaxed text-muted">
        {result.rows.map((r: any) => result.fields.map((f: string) => String(r[f] ?? "")).join(" ")).join("\n")}
      </pre>
    );
  return (
    <div className="max-h-96 overflow-auto px-3 py-3">
      {(plan.planning != null || plan.execution != null) && (
        <div className="mb-2 font-mono text-[10px] text-faint">
          {plan.planning != null && (
            <>
              planning <span className="text-muted">{plan.planning.toFixed(2)}ms</span>
            </>
          )}
          {plan.planning != null && plan.execution != null && " · "}
          {plan.execution != null && (
            <>
              execution <span className="text-accent">{plan.execution.toFixed(2)}ms</span>
            </>
          )}
        </div>
      )}
      <PlanNode node={plan.root} depth={0} />
    </div>
  );
}

function PlanNode({ node, depth }: { node: any; depth: number }) {
  const [open, setOpen] = useState(depth < 3);
  const kids: any[] = node.Plans ?? [];
  const cost = (v: any) => (v == null ? "?" : Number(v).toFixed(2));
  return (
    <div>
      <button
        onClick={() => kids.length && setOpen(!open)}
        className={`flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left font-mono text-[11px] ${
          kids.length ? "cursor-pointer hover:bg-surface2/60" : "cursor-default"
        }`}
        style={{ paddingLeft: depth * 14 + 4 }}
      >
        {kids.length ? (
          <ChevronRight className={`h-3 w-3 shrink-0 text-faint transition-transform ${open ? "rotate-90" : ""}`} />
        ) : (
          <span className="w-3 shrink-0" />
        )}
        <span className="text-text">{node["Node Type"]}</span>
        {node["Relation Name"] && <span className="text-accent/80">{node["Relation Name"]}</span>}
        <span className="text-faint">
          (cost {cost(node["Startup Cost"])}..{cost(node["Total Cost"])} rows=
          <span className="text-accent">{fmtNum(node["Plan Rows"])}</span>
          {node["Actual Total Time"] != null && (
            <>
              {" "}time=<span className="text-accent">{Number(node["Actual Total Time"]).toFixed(2)}ms</span>
            </>
          )}
          )
        </span>
      </button>
      {open && kids.map((k: any, i: number) => <PlanNode key={i} node={k} depth={depth + 1} />)}
    </div>
  );
}

function DbInfoModal({ server, d, managed, onClose }: { server: any; d: any; managed: any; onClose: () => void }) {
  const qc = useQueryClient();
  const canWrite = useCan("databases:write", { serverId: server.id });
  const isMongo = server.engine === "mongodb";
  const recoveredKey = managedDbKey(d.name);
  const user = managed?.user ?? (recoveredKey ? `ndb_${recoveredKey}_user` : d.owner);
  const connStr = isMongo
    ? `mongodb://${server.host}:${server.port}/${d.name}?authSource=admin`
    : `postgres://${user}:<password>@${server.host}:${server.port}/${d.name}?sslmode=${server.ssl}`;
  const [copied, setCopied] = useState(false);
  const [adoptCreds, setAdoptCreds] = useState<any>();
  const [adoptErr, setAdoptErr] = useState<string>();
  const [credentialMode, setCredentialMode] = useState<"new" | "reuse">("new");
  const adopt = useMutation({
    mutationFn: () =>
      post("/v1/databases/adopt", {
        serverId: server.id,
        database: d.name,
        ...(recoveredKey ? { credentialMode } : {}),
      }),
    onSuccess: (r) => {
      setAdoptCreds(r);
      qc.invalidateQueries({ queryKey: ["databases"] });
      qc.invalidateQueries({ queryKey: ["svdbs"] });
    },
    onError: (e: any) => setAdoptErr(`${e.message} (${e.code ?? ""})`),
  });
  return (
    <Modal open onClose={onClose} title={d.name}>
      <div className="min-w-0 space-y-4">
        <div>
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-faint">
            {isMongo ? "MongoDB endpoint" : `Connection string${managed ? ` (dedicated user ${user})` : ""}`}
          </div>
          <div className="flex items-center gap-2 rounded-md border border-line bg-surface2 px-3 py-2">
            <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted">{connStr}</code>
            <button
              type="button"
              aria-label="Copy connection string"
              onClick={() => {
                navigator.clipboard.writeText(connStr);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              className="shrink-0 text-muted transition-colors hover:text-accent"
              title="Copy"
            >
              {copied ? <span className="text-[10px] text-accent">copied</span> : <Copy className="h-3.5 w-3.5" />}
            </button>
          </div>
          <div className="mt-1 text-[11px] text-faint">
            {isMongo
              ? "Uses the registered server's encrypted credentials (authSource=admin). NagaDB does not create a per-database MongoDB user."
              : managed
                ? "Password was shown once at provision. Rotate it on the managed database page if lost."
                : "Unmanaged database. Authenticate with the owner role."}
          </div>
        </div>

        {recoveredKey && !managed && (
          <div className="rounded-md border border-accent/25 bg-accent/5 px-3 py-2 text-[12px] text-muted">
            Previously managed by NagaDB as <span className="font-mono text-accent">{recoveredKey}</span>. Choose how to
            handle the existing <span className="font-mono">ndb_{recoveredKey}_user</span> credential.
          </div>
        )}

        {recoveredKey && !managed && !adoptCreds && (
          <Field label="Credential">
            <Select value={credentialMode} onChange={(e: any) => setCredentialMode(e.target.value)}>
              <option value="new">Create a new owner role — old account and password untouched (no downtime)</option>
              <option value="reuse">Reset the existing ndb_{recoveredKey}_user password</option>
            </Select>
            <p className="mt-1 text-[11px] text-faint">
              {credentialMode === "new"
                ? "A new ndb_*_uN role gets full privileges and object ownership; the previous account keeps working, so apps using it do not break."
                : "The existing role keeps its name, but every app using its password must be updated or it will fail to connect."}
            </p>
          </Field>
        )}

        {isMongo ? (
          <div className="grid grid-cols-1 gap-x-4 gap-y-2 font-mono text-[12px] sm:grid-cols-2">
            <Row k="engine" v="MongoDB" />
            <Row k="database" v={d.name} />
            <Row k="size" v={fmtBytes(d.sizeBytes)} />
            <Row k="managed by" v={managed ? "NagaDB · documents" : "External MongoDB database"} />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-x-4 gap-y-2 font-mono text-[12px] sm:grid-cols-2">
            <Row k="owner" v={d.owner} />
            <Row k="encoding" v={`${d.encoding} · ${d.collate}`} />
            <Row k="size" v={fmtBytes(d.sizeBytes)} />
            <Row k="connections" v={`${d.connections}${d.connectionLimit > 0 ? ` / ${d.connectionLimit}` : ""}`} />
            <Row k="commits" v={d.xactCommit?.toLocaleString()} />
            <Row k="rollbacks" v={d.xactRollback?.toLocaleString()} />
            <Row k="deadlocks" v={d.deadlocks?.toLocaleString()} />
            <Row k="cache hit" v={d.cacheHitPct === null ? "—" : `${d.cacheHitPct}%`} />
            <Row k="temp written" v={fmtBytes(d.tempBytes)} />
            <Row k="xid age" v={fmtNum(d.xidAge)} />
            <Row k="tablespace" v={d.tablespace} />
            <Row k="stats reset" v={d.statsResetAt ? new Date(d.statsResetAt).toLocaleDateString() : "never"} />
          </div>
        )}

        {adoptCreds && (
          <div className="rounded-md border border-accent/25 bg-accent/5 p-3">
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-accent">
              {adoptCreds.recovered ? `Recovered as ${adoptCreds.key}.` : `Adopted as ${adoptCreds.key}.`}
              {adoptCreds.user ? " Password shown once." : ""}
            </div>
            {adoptCreds.user ? (
              <code className="block break-all font-mono text-[11px] text-muted">
                {isMongo
                  ? `mongodb://${adoptCreds.user}:${adoptCreds.password}@${server.host}:${server.port}/${d.name}?authSource=${d.name}`
                  : `postgres://${adoptCreds.user}:${adoptCreds.password}@${adoptCreds.host}:${adoptCreds.port}/${adoptCreds.database}?sslmode=${adoptCreds.ssl}`}
              </code>
            ) : (
              <p className="text-[11px] text-muted">No data or MongoDB users were changed. The collection/document explorer is now available.</p>
            )}
            {adoptCreds.ownership && (
              <p className="mt-2 text-[11px] text-muted">
                {adoptCreds.ownership.transferred} existing object
                {adoptCreds.ownership.transferred === 1 ? "" : "s"} now owned by{" "}
                <span className="font-mono">{adoptCreds.user}</span>.
                {adoptCreds.ownership.failed?.length
                  ? ` ${adoptCreds.ownership.failed.length} could not be re-owned (left with their original owner).`
                  : ""}
              </p>
            )}
            {adoptCreds.keptUser && (
              <p className="mt-2 text-[11px] text-muted">
                <span className="font-mono">{adoptCreds.keptUser}</span> was left unchanged — its password still works.
              </p>
            )}
          </div>
        )}
        {adoptErr && (
          <div className="rounded-md border border-danger/25 bg-danger/10 px-3 py-2 text-[12px] text-danger">{adoptErr}</div>
        )}

        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          {!managed && !adoptCreds && (
            <Confirm
              title={`Adopt ${d.name}?`}
              desc={
                recoveredKey
                  ? credentialMode === "new"
                    ? `Creates a new owner role with full privileges and object ownership on ${d.name}. The existing ndb_${recoveredKey}_user and its password are left unchanged. Data is untouched.`
                    : `Resets the password of ndb_${recoveredKey}_user, then grants it full privileges and ownership on ${d.name}. Apps using the old password will fail until updated. Data is untouched.`
                  : isMongo
                    ? `Registers ${d.name} for NagaDB's document browser. Existing MongoDB users and data are untouched.`
                    : `Creates a dedicated ndb_* role with full privileges, takes ownership of existing tables, views and sequences, and registers it as managed. Data is untouched.`
              }
              confirmLabel="Adopt"
              onConfirm={() => adopt.mutate()}
              trigger={
                <Button
                  variant="outline"
                  disabled={!canWrite || (!isMongo && server.capabilities?.manageRoles === false)}
                  title={
                    !isMongo && server.capabilities?.manageRoles === false
                      ? "server admin role cannot manage roles"
                      : canWrite
                        ? undefined
                        : "requires databases:write"
                  }
                >
                  Adopt
                </Button>
              }
            />
          )}
          {managed && (
            <Link
              to="/dashboard/databases/$key"
              params={{ key: managed.key }}
              search={{ tab: "overview" }}
              onClick={onClose}
            >
              <Button variant="outline">Open managed page</Button>
            </Link>
          )}
          <Button variant="ghost" onClick={onClose}>Close</Button>
        </div>
      </div>
    </Modal>
  );
}

const PIE_COLORS = ["#3ddc84", "#60a5fa", "#f59e0b", "#f87171", "#a78bfa", "#94a3b8"];

export function AreaChart({ points, color, times }: { points: number[]; color: string; times?: number[] }) {
  const w = 100;
  const h = 28;
  const max = Math.max(1, ...points);
  const step = points.length > 1 ? w / (points.length - 1) : 0;
  const coords = points.map((p, i) => `${(i * step).toFixed(1)},${(h - 2 - (p / max) * (h - 5)).toFixed(1)}`);
  const line = coords.length > 1 ? `M${coords.join(" L")}` : "";
  const area = line ? `${line} L${w},${h} L0,${h} Z` : "";
  const id = `g${color.replace("#", "")}`;
  const [hover, setHover] = useState<number>();
  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (points.length < 2) return;
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left) / r.width) * (points.length - 1));
    setHover(Math.max(0, Math.min(points.length - 1, i)));
  };
  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${w} ${h}`}
        preserveAspectRatio="none"
        className="h-14 w-full cursor-crosshair"
        aria-hidden="true"
        onMouseMove={onMove}
        onMouseLeave={() => setHover(undefined)}
      >
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.35" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {area && <path d={area} fill={`url(#${id})`} />}
        {line && <path d={line} fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
        {coords.length === 1 && <circle cx={w - 1} cy={h / 2} r="1.5" fill={color} />}
        {hover !== undefined && points.length > 1 && (
          <>
            <line x1={hover * step} y1={0} x2={hover * step} y2={h} stroke={color} strokeWidth="0.4" strokeOpacity="0.6" vectorEffect="non-scaling-stroke" />
            <circle
              cx={hover * step}
              cy={h - 2 - (points[hover] / max) * (h - 5)}
              r="1.4"
              fill={color}
              vectorEffect="non-scaling-stroke"
            />
          </>
        )}
      </svg>
      {hover !== undefined && points.length > 1 && (
        <div
          className="pointer-events-none absolute -top-8 z-10 -translate-x-1/2 whitespace-nowrap rounded border border-line bg-panel px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-text shadow"
          style={{ left: `${(hover / (points.length - 1)) * 100}%` }}
        >
          {times?.[hover] !== undefined && (
            <span className="mr-1.5 text-faint">
              {new Date(times[hover]).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
            </span>
          )}
          {points[hover] % 1 ? points[hover].toFixed(2) : points[hover]}
        </div>
      )}
    </div>
  );
}

function Donut({ data, size = 96 }: { data: { label: string; value: number; color?: string }[]; size?: number }) {
  const total = data.reduce((n, d) => n + d.value, 0);
  const r = 40;
  const circ = 2 * Math.PI * r;
  let acc = 0;
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} role="img" aria-label="donut chart">
      <circle cx="50" cy="50" r={r} fill="none" strokeWidth="14" className="stroke-surface3" />
      {total > 0 &&
        data.map((d, i) => {
          const frac = d.value / total;
          const el = (
            <circle
              key={d.label}
              cx="50"
              cy="50"
              r={r}
              fill="none"
              stroke={d.color ?? PIE_COLORS[i % PIE_COLORS.length]}
              strokeWidth="14"
              strokeDasharray={`${frac * circ} ${circ}`}
              strokeDashoffset={-acc * circ}
              transform="rotate(-90 50 50)"
              strokeLinecap="butt"
            />
          );
          acc += frac;
          return el;
        })}
      <text x="50" y="54" textAnchor="middle" className="fill-text font-mono text-[18px] font-semibold">
        {total}
      </text>
    </svg>
  );
}

function fmtNum(n: number | undefined) {
  if (n === undefined || n === null) return "—";
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(n);
}

function EditServer({ server, open, onClose }: { server: any; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string>();
  const save = useMutation({
    mutationFn: (b: any) => patch(`/v1/servers/${server.id}`, b),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["servers"] });
      qc.invalidateQueries({ queryKey: ["server", server.id] });
      onClose();
    },
    onError: (e: any) => setError(`${e.message} (${e.code ?? ""})`),
  });

  return (
    <Modal open={open} onClose={onClose} title={`Edit ${server.name}`}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const pw = f.get("adminPassword") as string;
          save.mutate({
            name: f.get("name"),
            host: f.get("host"),
            port: Number(f.get("port")),
            adminUser: f.get("adminUser"),
            ...(pw ? { adminPassword: pw } : {}),
            ssl: f.get("ssl"),
            isDefault: f.get("isDefault") === "on",
            readOnly: f.get("readOnly") === "on",
            env: (f.get("env") as string) || "",
            provider: f.get("provider") || undefined,
            region: f.get("region") || undefined,
            size: f.get("size") || undefined,
          });
        }}
      >
        <Field label="Name">
          <Input name="name" required defaultValue={server.name} />
        </Field>
        <div className="grid grid-cols-3 gap-2">
          <div className="col-span-2">
            <Field label="Host">
              <Input name="host" required defaultValue={server.host} />
            </Field>
          </div>
          <Field label="Port">
            <Input name="port" type="number" defaultValue={server.port} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Admin user">
            <Input name="adminUser" required defaultValue={server.adminUser} />
          </Field>
          <Field label="Admin password">
            <Input name="adminPassword" type="password" placeholder="unchanged" />
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <Field label="Provider">
            <Input name="provider" defaultValue={server.provider ?? ""} />
          </Field>
          <Field label="Region">
            <Input name="region" defaultValue={server.region ?? ""} />
          </Field>
          <Field label="Size">
            <Input name="size" defaultValue={server.size ?? ""} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="SSL">
            <Select name="ssl" defaultValue={server.ssl}>
              <option value="require">require</option>
              <option value="verify-full">verify-full</option>
              <option value="disable">disable</option>
            </Select>
          </Field>
          <Field label="Environment">
            <Select name="env" defaultValue={server.env ?? ""}>
              <option value="">none</option>
              <option value="dev">dev</option>
              <option value="staging">staging</option>
              <option value="prod">prod</option>
              <option value="other">other</option>
            </Select>
          </Field>
        </div>
        <label className="flex items-center gap-2 text-[13px] text-muted">
          <input type="checkbox" name="isDefault" defaultChecked={server.isDefault} className="accent-[#3ddc84]" /> Default
          server for new databases
        </label>
        <label className="flex items-center gap-2 text-[13px] text-muted">
          <input type="checkbox" name="readOnly" defaultChecked={server.readOnly} className="accent-[#3ddc84]" /> Read-only
          (blocks non-SELECT queries in the SQL console)
        </label>
        {error && (
          <div className="rounded-md border border-danger/25 bg-danger/10 px-3 py-2 text-[12px] text-danger">{error}</div>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={save.isPending}>{save.isPending ? "Testing connection…" : "Save"}</Button>
        </div>
      </form>
    </Modal>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-3">
      <span className="text-faint">{k}</span>
      <span className="min-w-0 break-words text-right text-text [overflow-wrap:anywhere]">{v}</span>
    </div>
  );
}

function fmtUptime(s: number) {
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function fmtBytes(n: number) {
  if (!n) return "0 B";
  const u = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(Math.floor(Math.log2(n) / 10), u.length - 1);
  return `${(n / 2 ** (10 * i)).toFixed(1)} ${u[i]}`;
}

