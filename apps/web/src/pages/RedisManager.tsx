import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Activity, ArrowUpRight, Boxes, HardDrive, KeyRound, RefreshCw, Server, ShieldAlert, Users } from "lucide-react";
import { get, post } from "../api";
import { Badge, Button, Card, Field, Input, Modal, SkeletonRows, Table } from "../components/ui";
import { useCan } from "../perm";

const number = (value: number | undefined) => (value ?? 0).toLocaleString();
const bytes = (value: number | undefined) => {
  const n = value ?? 0;
  if (n < 1024) return `${number(n)} B`;
  const units = ["KiB", "MiB", "GiB", "TiB"];
  let v = n / 1024;
  let unit = 0;
  while (v >= 1024 && unit < units.length - 1) { v /= 1024; unit++; }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[unit]}`;
};

export function RedisOverview({ serverId }: { serverId: string }) {
  const navigate = useNavigate();
  const info = useQuery({
    queryKey: ["svinfo", serverId],
    queryFn: () => get(`/v1/servers/${serverId}/info`),
    refetchInterval: 5000,
  });
  const catalog = useQuery({
    queryKey: ["redis-db-catalog", serverId],
    queryFn: () => get(`/v1/servers/${serverId}/redis/databases`),
    refetchInterval: 15_000,
  });
  const populated = (catalog.data?.databases ?? []).filter((database: any) => database.keys > 0);
  const usedCount = populated.length;
  const metricCards = [
    { label: "Memory used", value: bytes(info.data?.usedMemoryBytes), context: info.data?.maxMemoryBytes ? `of ${bytes(info.data.maxMemoryBytes)} max` : "no maxmemory limit", icon: HardDrive },
    { label: "Keys", value: number(info.data?.totalKeys), context: `${number(info.data?.expiringKeys)} with expiry`, icon: KeyRound },
    { label: "Connected clients", value: number(info.data?.activeConnections), context: `max ${number(info.data?.maxConnections)}`, icon: Users },
    { label: "Commands / sec", value: number(info.data?.opsPerSecond), context: "current Redis rate", icon: Activity },
    { label: "Logical DBs", value: `${usedCount} / ${catalog.data?.databases?.length ?? "—"}`, context: catalog.data?.clusterMode ? "cluster mode · DB 0 only" : "populated / configured", icon: Boxes },
    { label: "Cache hit rate", value: info.data?.cacheHitRatio == null ? "—" : `${(info.data.cacheHitRatio * 100).toFixed(1)}%`, context: "since Redis start", icon: Server },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-text">Redis operations</h2>
          <p className="mt-1 text-[12px] text-muted">{info.data?.version ?? "Redis"} · {info.data?.mode ?? "loading mode…"} · refreshed every 5 seconds</p>
        </div>
        <Button variant="outline" onClick={() => { void info.refetch(); void catalog.refetch(); }} disabled={info.isFetching || catalog.isFetching}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      {info.isError && <Card className="flex items-center justify-between gap-3 border-danger/30 p-3 text-[12px] text-danger">
        Could not load Redis metrics. Check server connectivity and INFO permissions.
        <Button variant="outline" onClick={() => void info.refetch()}>Retry</Button>
      </Card>}

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line md:grid-cols-3 xl:grid-cols-6">
        {metricCards.map((metric) => (
          <div key={metric.label} className="bg-surface px-3.5 py-3">
            <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-faint">
              <metric.icon className="h-3 w-3 text-accent/80" /> {metric.label}
            </div>
            {info.isLoading ? <div className="mt-2 h-5 w-20 animate-pulse rounded bg-surface3" /> : <div className="mt-2 font-mono text-[17px] font-semibold tabular-nums text-text">{metric.value}</div>}
            <div className="mt-1 truncate text-[10.5px] text-muted">{metric.context}</div>
          </div>
        ))}
      </div>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <div>
            <div className="text-[13px] font-semibold text-text">Keyspace inventory</div>
            <div className="mt-0.5 text-[11px] text-muted">Logical databases configured on this Redis server</div>
          </div>
          <Button variant="ghost" onClick={() => navigate({ to: "/dashboard/servers/$id", params: { id: serverId }, search: { tab: "all" } })}>
            Manage DBs <ArrowUpRight className="h-3.5 w-3.5" />
          </Button>
        </div>
        {catalog.isLoading ? <div className="p-4"><SkeletonRows n={4} /></div> : catalog.isError ? (
          <div className="flex items-center justify-between gap-3 p-4 text-[12px] text-danger">
            Could not load the Redis DB catalog. Check CONFIG/INFO permissions.
            <Button variant="outline" onClick={() => void catalog.refetch()}>Retry</Button>
          </div>
        ) : (
          <Table head={["Logical DB", "Keys", "Expiring", "Average TTL", "State", ""]}>
            {(catalog.data?.databases ?? []).filter((database: any) => database.keys > 0).slice(0, 8).map((database: any) => (
              <tr key={database.index} className="border-t border-border/60">
                <td className="px-3 py-2 font-mono text-[12px] text-text">DB {database.index}</td>
                <td className="px-3 py-2 text-right font-mono text-[12px] tabular-nums text-text">{number(database.keys)}</td>
                <td className="px-3 py-2 text-right font-mono text-[11px] tabular-nums text-muted">{number(database.expires)}</td>
                <td className="px-3 py-2 text-right font-mono text-[11px] tabular-nums text-muted">{database.avgTtlMs ? `${number(database.avgTtlMs)} ms` : "—"}</td>
                <td className="px-3 py-2"><Badge tone="ok">active</Badge></td>
                <td className="px-3 py-2 text-right">
                  <Button variant="ghost" onClick={() => navigate({ to: "/dashboard/servers/$id", params: { id: serverId }, search: { tab: "keys", db: String(database.index) } })}>Browse keys</Button>
                </td>
              </tr>
            ))}
            {!populated.length && <tr><td colSpan={6} className="px-3 py-8 text-center text-[12px] text-muted">No keys found in any logical database yet.</td></tr>}
          </Table>
        )}
      </Card>

      <Card className="flex items-start gap-2 p-3 text-[11px] text-muted">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
        Redis logical DBs are namespaces, not security boundaries. Use separate Redis ACL users or instances when you need isolation.
      </Card>
    </div>
  );
}

export function RedisDatabaseInventory({ serverId }: { serverId: string }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const canWrite = useCan("databases:write", { serverId });
  const [registerIndex, setRegisterIndex] = useState<number>();
  const [databaseKey, setDatabaseKey] = useState("");
  const catalog = useQuery({
    queryKey: ["redis-db-catalog", serverId],
    queryFn: () => get(`/v1/servers/${serverId}/redis/databases`),
    refetchInterval: 15_000,
  });
  const managed = useQuery({
    queryKey: ["databases", serverId],
    queryFn: () => get(`/v1/databases?serverId=${serverId}`),
  });
  const managedByIndex = new Map<number, any>();
  for (const resource of (managed.data ?? []).filter((db: any) => db.engine === "redis")) {
    const index = Number(resource.database);
    const previous = managedByIndex.get(index);
    if (!previous || previous.status === "deprovisioned" || resource.status !== "deprovisioned")
      managedByIndex.set(index, resource);
  }
  const register = useMutation({
    mutationFn: ({ index, key }: { index: number; key?: string }) => {
      const target = (catalog.data?.databases ?? []).find((entry: any) => entry.index === index);
      if (target?.keys) return post("/v1/databases/adopt", { serverId, database: String(index), ...(key ? { key } : {}) });
      return post("/v1/databases", { serverId, databaseIndex: index, key });
    },
    onSuccess: (result: any) => {
      qc.invalidateQueries({ queryKey: ["databases"] });
      setRegisterIndex(undefined);
      navigate({ to: "/dashboard/databases/$key", params: { key: result.key }, search: { tab: "overview" } });
    },
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-text">Redis logical databases</h2>
          <p className="mt-1 text-[12px] text-muted">Register an empty DB or adopt one with existing keys. Deleting a registration never flushes data.</p>
        </div>
        {catalog.data && <Badge>{catalog.data.clusterMode ? "Cluster · DB 0 only" : `${catalog.data.databases.length} configured`}</Badge>}
      </div>

      {catalog.isLoading || managed.isLoading ? <SkeletonRows n={6} /> : catalog.isError || managed.isError ? (
        <Card className="flex items-center justify-between gap-3 p-4 text-[12px] text-danger">
          Could not load the logical DB inventory.
          <Button variant="outline" onClick={() => { void catalog.refetch(); void managed.refetch(); }}>Retry</Button>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <Table head={["Index", "Keys", "Expiring", "Average TTL", "NagaDB resource", ""]}>
            {(catalog.data?.databases ?? []).map((entry: any) => {
              const resource: any = managedByIndex.get(entry.index);
              return (
                <tr key={entry.index} className="border-t border-border/60">
                  <td className="px-3 py-2.5 font-mono text-[12px] font-medium text-text">DB {entry.index}</td>
                  <td className="px-3 py-2.5 text-right font-mono text-[12px] tabular-nums text-text">{number(entry.keys)}</td>
                  <td className="px-3 py-2.5 text-right font-mono text-[11px] tabular-nums text-muted">{number(entry.expires)}</td>
                  <td className="px-3 py-2.5 text-right font-mono text-[11px] tabular-nums text-muted">{entry.avgTtlMs ? `${number(entry.avgTtlMs)} ms` : "—"}</td>
                  <td className="px-3 py-2.5">
                    {resource ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={resource.status === "deprovisioned" ? "neutral" : "ok"}>{resource.key}</Badge>
                        {resource.status === "deprovisioned" && <Badge tone="warn">deprovisioned</Badge>}
                      </div>
                    ) : <Badge>unregistered</Badge>}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {resource && resource.status !== "deprovisioned" ? (
                      <Button variant="ghost" onClick={() => navigate({ to: "/dashboard/databases/$key", params: { key: resource.key }, search: { tab: "overview" } })}>Open</Button>
                    ) : resource ? (
                      <Button variant="outline" disabled={!canWrite || register.isPending} onClick={() => {
                        if (entry.keys > 0) register.mutate({ index: entry.index, key: resource.key });
                        else { setRegisterIndex(entry.index); setDatabaseKey(resource.key); }
                      }}>{entry.keys > 0 ? "Re-adopt" : "Re-register"}</Button>
                    ) : (
                      <Button variant="outline" disabled={!canWrite || register.isPending} onClick={() => {
                        if (entry.keys > 0) register.mutate({ index: entry.index });
                        else { setRegisterIndex(entry.index); setDatabaseKey(`redis-db-${entry.index}`); }
                      }}>{entry.keys > 0 ? "Adopt" : "Register"}</Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </Table>
        </Card>
      )}

      <Card className="flex items-start gap-2 p-3 text-[11px] text-muted">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
        Redis logical DBs share the same server and credentials; they do not provide per-database security isolation. Redis Cluster supports only DB 0.
      </Card>

      <Modal open={registerIndex !== undefined} onClose={() => setRegisterIndex(undefined)} title={`Register Redis DB ${registerIndex ?? ""}`}>
        <form className="space-y-3" onSubmit={(event) => {
          event.preventDefault();
          if (registerIndex !== undefined) register.mutate({ index: registerIndex, key: databaseKey });
        }}>
          <Field label="NagaDB resource key" hint="This label is used in NagaDB permissions and navigation; Redis keeps the numeric DB index.">
            <Input value={databaseKey} onChange={(event) => setDatabaseKey(event.target.value)} minLength={2} maxLength={31} pattern="[a-z][a-z0-9_-]{1,30}" required />
          </Field>
          {register.isError && <div className="text-[12px] text-danger">{(register.error as Error).message}</div>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setRegisterIndex(undefined)}>Cancel</Button>
            <Button type="submit" disabled={register.isPending || !canWrite}>{register.isPending ? "Registering…" : "Register logical DB"}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
