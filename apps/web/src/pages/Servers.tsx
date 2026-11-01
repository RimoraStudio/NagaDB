import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Plus, RefreshCw, Server } from "lucide-react";
import { siPostgresql, siMysql, siMariadb, siMongodb, siRedis } from "simple-icons";
import clsx from "clsx";
import { scopeAllows } from "@nagadb/shared";
import { get, post } from "../api";
import { Button, Card, Empty, PageHeader, SkeletonRows, StatusDot } from "../components/ui";
import { fmtBytes } from "./ServerDetail";

export function ServersPage() {
  const qc = useQueryClient();
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: () => get("/v1/auth/me") });
  const { data, isLoading } = useQuery({ queryKey: ["servers"], queryFn: () => get("/v1/servers") });
  const { data: metrics } = useQuery({ queryKey: ["metrics"], queryFn: () => get("/v1/metrics"), refetchInterval: 30000 });
  const canCreateServer = scopeAllows(me?.caller?.scopes ?? [], "servers:create");
  const [testing, setTesting] = useState<string>();

  const test = useMutation({
    mutationFn: (id: string) => post(`/v1/servers/${id}/test`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["servers"] }),
  });

  const serverStatus = (s: any) => metrics?.find((x: any) => x.serverId === s.id)?.status ?? s.status;
  const metricFor = (s: any) => metrics?.find((x: any) => x.serverId === s.id);
  const healthy = data?.filter((s: any) => serverStatus(s) === "ok").length ?? 0;
  const managed = data?.reduce((n: number, s: any) => n + s.databaseCount, 0) ?? 0;
  const totalSize = metrics?.reduce((n: number, m: any) => n + m.totalSizeBytes, 0) ?? 0;
  const conns = metrics?.reduce((n: number, m: any) => n + m.activeConnections, 0) ?? 0;

  return (
    <div>
      <PageHeader title="Servers" hint="Registered Postgres servers in your fleet.">
        <div className="mr-2 hidden items-center gap-4 md:flex">
          <div className="text-right">
            <div className="font-mono text-[13px] tabular-nums leading-none text-text">
              {healthy}/{data?.length ?? 0}
            </div>
            <div className="mt-1 text-[9.5px] uppercase tracking-wide text-faint">healthy</div>
          </div>
          <div className="h-7 w-px bg-line" />
          <div className="text-right">
            <div className="font-mono text-[13px] tabular-nums leading-none text-text">{managed}</div>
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
        {canCreateServer && (
          <Link to="/dashboard/servers/new">
            <Button>
              <Plus className="h-3.5 w-3.5" /> Add server
            </Button>
          </Link>
        )}
      </PageHeader>

      {isLoading ? (
        <SkeletonRows n={3} />
      ) : !data?.length ? (
        <Empty
          icon={<Server className="h-6 w-6" />}
          title="No servers available"
          hint={canCreateServer ? "You can register a server. An organization admin must grant access before you can manage it." : "Ask an organization admin to grant you access to a server."}
          action={canCreateServer ? (
            <Link to="/dashboard/servers/new">
              <Button>
                <Plus className="h-3.5 w-3.5" /> Add server
              </Button>
            </Link>
          ) : undefined}
        />
      ) : (
        <div className="space-y-2">
          {data.map((s: any) => {
            const st = serverStatus(s);
            const m = metricFor(s);
            return (
              <Link
                key={s.id}
                to="/dashboard/servers/$id"
                params={{ id: s.id }}
                search={{ tab: "overview" }}
                className="block"
              >
                <Card className="group flex items-center gap-4 px-4 py-3 transition-colors hover:border-accent/40 hover:bg-panel">
                  <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-line bg-surface2">
                    {engineIconFor(s.engine) ? (
                      <EngineIcon icon={engineIconFor(s.engine)!} className="h-4.5 w-4.5" />
                    ) : (
                      <Server className="h-4 w-4 text-muted" />
                    )}
                    <span className="absolute -bottom-1 -right-1 flex [&_.status-dot]:h-2.5 [&_.status-dot]:w-2.5 [&_.status-dot]:ring-2 [&_.status-dot]:ring-panel">
                      <StatusDot status={st === "ok" ? "ok" : st === "unreachable" ? "bad" : "unknown"} live={st === "ok"} />
                    </span>
                  </span>

                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[13px] font-medium transition-colors group-hover:text-accent">{s.name}</span>
                      {s.isDefault && (
                        <span className="rounded bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium text-accent">default</span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-faint">
                      {s.host}:{s.port}
                    </div>
                  </div>

                  <div className="hidden min-w-0 flex-1 items-center gap-6 lg:flex">
                    <div className="min-w-0">
                      <div className="text-[9.5px] uppercase tracking-wide text-faint">engine</div>
                      <div className="mt-0.5 truncate font-mono text-[12px] tabular-nums text-text">
                        {m?.version ? `pg ${m.version.split(" ")[0]}` : s.engine}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[9.5px] uppercase tracking-wide text-faint">uptime</div>
                      <div className="mt-0.5 font-mono text-[12px] tabular-nums text-text">
                        {m?.uptimeSeconds !== undefined ? fmtUptime(m.uptimeSeconds) : "—"}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[9.5px] uppercase tracking-wide text-faint">location</div>
                      <div className="mt-0.5 truncate font-mono text-[12px] tabular-nums text-text">
                        {s.region ? `${s.provider ?? "—"} ${s.region}` : (s.provider ?? "—")}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[9.5px] uppercase tracking-wide text-faint">ssl</div>
                      <div className="mt-0.5 font-mono text-[12px] tabular-nums text-text">{s.ssl ?? "require"}</div>
                    </div>
                  </div>
                  <div className="flex-1 lg:hidden" />

                  <div className="hidden shrink-0 items-stretch md:flex">
                    <div className="flex flex-col justify-center border-l border-line/60 pl-4 text-right">
                      <div className="font-mono text-[12px] tabular-nums text-text">{s.databaseCount}</div>
                      <div className="text-[9.5px] uppercase tracking-wide text-faint">databases</div>
                    </div>
                    <div className="flex flex-col justify-center border-l border-line/60 pl-4 text-right">
                      <div className="font-mono text-[12px] tabular-nums text-text">
                        {m ? fmtBytes(m.totalSizeBytes) : "—"}
                      </div>
                      <div className="text-[9.5px] uppercase tracking-wide text-faint">size</div>
                    </div>
                    <div className="flex min-w-20 flex-col justify-center border-l border-line/60 pl-4 text-right">
                      <div className="font-mono text-[12px] tabular-nums text-text">
                        {m ? `${m.busyConnections ?? 0}/${m.maxConnections ?? m.activeConnections}` : "—"}
                      </div>
                      <div className="text-[9.5px] uppercase tracking-wide text-faint">conns</div>
                      {m?.maxConnections ? (
                        <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-surface3">
                          <div
                            className={clsx(
                              "h-full rounded-full",
                              m.activeConnections / m.maxConnections > 0.8 ? "bg-danger" : "bg-accent/60",
                            )}
                            style={{ width: `${Math.min(100, (m.activeConnections / m.maxConnections) * 100)}%` }}
                          />
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      variant="ghost"
                      onClick={(e) => {
                        e.preventDefault();
                        setTesting(s.id);
                        test.mutate(s.id, { onSettled: () => setTesting(undefined) });
                      }}
                      disabled={testing === s.id}
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${testing === s.id ? "animate-spin" : ""}`} />
                    </Button>
                    <ArrowRight className="h-4 w-4 text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-accent" />
                  </div>
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function fmtUptime(seconds: number) {
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86400)}d`;
}

export function parseConnString(s: string) {
  try {
    const trimmed = s.trim();
    if (/^mongodb\+srv:\/\//i.test(trimmed)) {
      const u = new URL(trimmed);
      if (!u.hostname || u.port) return null;
      const tls = u.searchParams.get("tls") ?? u.searchParams.get("ssl");
      return {
        host: u.hostname,
        port: 27017,
        adminUser: decodeURIComponent(u.username),
        adminPassword: decodeURIComponent(u.password),
        ssl: tls === "false" || tls === "disable" ? "disable" : "require",
        mongoOptions: {
          srv: true,
          ...(u.searchParams.get("authSource") ? { authSource: u.searchParams.get("authSource")! } : {}),
          ...(u.searchParams.get("replicaSet") ? { replicaSet: u.searchParams.get("replicaSet")! } : {}),
        },
      };
    }
    if (/^mongodb:\/\//i.test(trimmed)) {
      const uri = trimmed.slice(trimmed.indexOf("//") + 2);
      const queryAt = uri.indexOf("?");
      const query = queryAt >= 0 ? uri.slice(queryAt + 1) : "";
      const authorityAndPath = queryAt >= 0 ? uri.slice(0, queryAt) : uri;
      const authority = authorityAndPath.split("/", 1)[0];
      const credentialAt = authority.lastIndexOf("@");
      const credentials = credentialAt >= 0 ? authority.slice(0, credentialAt) : "";
      const seedList = credentialAt >= 0 ? authority.slice(credentialAt + 1) : authority;
      const credentialSeparator = credentials.indexOf(":");
      if (!seedList || (credentialAt >= 0 && credentialSeparator < 0)) return null;
      const seeds = seedList.split(",").map((seed) => {
        const value = seed.trim();
        const match = value.match(/^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/);
        if (!match) throw new Error("invalid seed host");
        const hostname = match[1].startsWith("[") ? match[1].slice(1, -1) : match[1];
        const port = Number(match[2] ?? 27017);
        if (!hostname || port < 1 || port > 65535) throw new Error("invalid seed host");
        return { hostname, port, address: `${match[1]}:${port}` };
      });
      if (seeds.length > 16) return null;
      const params = new URLSearchParams(query);
      const tls = params.get("tls") ?? params.get("ssl");
      return {
        host: seeds[0].hostname,
        port: seeds[0].port,
        adminUser: credentialAt >= 0 ? decodeURIComponent(credentials.slice(0, credentialSeparator)) : "",
        adminPassword: credentialAt >= 0 ? decodeURIComponent(credentials.slice(credentialSeparator + 1)) : "",
        ssl: tls === "true" || tls === "require" ? "require" : "disable",
        mongoOptions: {
          hosts: seeds.map((seed) => seed.address),
          ...(params.get("authSource") ? { authSource: params.get("authSource")! } : {}),
          ...(params.get("replicaSet") ? { replicaSet: params.get("replicaSet")! } : {}),
        },
      };
    }

    const u = new URL(trimmed);
    const isPg = u.protocol.startsWith("postgres");
    const isMy = u.protocol.startsWith("mysql");
    const isMongo = u.protocol === "mongodb:";
    const isRedis = u.protocol === "redis:" || u.protocol === "rediss:";
    if (!isPg && !isMy && !isMongo && !isRedis) return null;
    const sslmode = u.searchParams.get("sslmode") ?? u.searchParams.get("ssl");
    const tls = u.searchParams.get("tls");
    return {
      host: u.hostname,
      port: Number(u.port || (isPg ? 5432 : isMongo ? 27017 : isRedis ? 6379 : 3306)),
      adminUser: decodeURIComponent(u.username),
      adminPassword: decodeURIComponent(u.password),
      mongoOptions: undefined,
      ssl: isMongo
        ? tls === "true" || tls === "require" ? "require" : "disable"
        : sslmode === "disable"
          ? "disable"
        : isRedis
          ? u.protocol === "rediss:" ? "require" : "disable"
        : sslmode === "verify-full" || sslmode === "verify-ca"
            ? "verify-full"
            : "require",
    };
  } catch {
    return null;
  }
}

export const ENGINE_CHOICES = [
  { id: "postgres", label: "PostgreSQL", desc: "pg 12+ supported", scheme: "postgres", port: 5432, soon: false, beta: false, icon: siPostgresql },
  { id: "mysql", label: "MySQL", desc: "8.0+ and forks", scheme: "mysql", port: 3306, soon: false, beta: false, icon: siMysql },
  { id: "mariadb", label: "MariaDB", desc: "MySQL-compatible", scheme: "mysql", port: 3306, soon: false, beta: false, icon: siMariadb },
  { id: "mongodb", label: "MongoDB", desc: "collections + documents", scheme: "mongodb", port: 27017, soon: false, beta: true, icon: siMongodb },
  { id: "redis", label: "Redis", desc: "keys, value types + TTL", scheme: "redis", port: 6379, soon: false, beta: true, icon: siRedis },
];

export function EngineIcon({ icon, className }: { icon: { path: string; hex: string }; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" role="img" className={className} style={{ fill: `#${icon.hex}` }} aria-hidden="true">
      <path d={icon.path} />
    </svg>
  );
}

export const engineIconFor = (id: string) => ENGINE_CHOICES.find((e) => e.id === id)?.icon;
