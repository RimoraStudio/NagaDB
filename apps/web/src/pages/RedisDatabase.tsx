import { ArrowRight, KeyRound, Terminal } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Badge, Button, Card, SkeletonRows } from "../components/ui";
import { get } from "../api";
import { RedisBrowser } from "./RedisBrowser";
import { RedisConsole } from "./RedisConsole";

export function RedisDatabasePage({ database, tab = "overview" }: { database: any; tab?: string }) {
  const navigate = useNavigate();
  const summary = useQuery({
    queryKey: ["redis-db-info", database.key],
    queryFn: () => get(`/v1/databases/${encodeURIComponent(database.key)}/redis/info`),
    enabled: tab === "overview",
    refetchInterval: 15_000,
  });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-text">
            <KeyRound className="h-5 w-5 text-accent" /> {database.key}
          </h1>
          <p className="mt-1 text-[12px] text-muted">Redis logical database · DB {database.database} · server-level credentials</p>
        </div>
        <Badge>DB {database.database}</Badge>
      </div>
      {tab === "overview" && (
        <div className="space-y-4">
          <div>
            <h2 className="text-[14px] font-semibold text-text">Logical DB {database.database} overview</h2>
            <p className="mt-1 text-[12px] text-muted">Current keyspace summary for this registered Redis database.</p>
          </div>
          {summary.isLoading ? <SkeletonRows n={2} /> : summary.isError ? (
            <Card className="p-4 text-[12px] text-danger">Could not load Redis keyspace statistics.</Card>
          ) : (
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-4">
              {[
                ["logical DB", `DB ${database.database}`],
                ["keys", summary.data?.keys?.toLocaleString() ?? "—"],
                ["expiring", summary.data?.expires?.toLocaleString() ?? "—"],
                ["average TTL", summary.data?.avgTtlMs ? `${summary.data.avgTtlMs.toLocaleString()} ms` : "—"],
              ].map(([label, value]) => (
                <div key={label} className="bg-surface px-3 py-3">
                  <div className="text-[10px] uppercase tracking-wide text-faint">{label}</div>
                  <div className="mt-1.5 font-mono text-base tabular-nums text-text">{value}</div>
                </div>
              ))}
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Card className="flex items-center justify-between gap-3 p-4">
              <div>
                <div className="text-[13px] font-medium text-text">Browse keys and values</div>
                <p className="mt-1 text-[11px] text-muted">Search the keyspace and edit string keys inline.</p>
              </div>
              <Button variant="outline" onClick={() => navigate({ to: ".", search: { tab: "keys" } })}>Browse <ArrowRight className="h-3.5 w-3.5" /></Button>
            </Card>
            <Card className="flex items-center justify-between gap-3 p-4">
              <div>
                <div className="text-[13px] font-medium text-text">Run a Redis command</div>
                <p className="mt-1 text-[11px] text-muted">Open the permission-gated command console.</p>
              </div>
              <Button variant="outline" onClick={() => navigate({ to: ".", search: { tab: "cli" } })}>Console <Terminal className="h-3.5 w-3.5" /></Button>
            </Card>
          </div>
        </div>
      )}
      {tab === "keys" && <RedisBrowser serverId={database.serverId} fixedDatabase={database.database} databaseKey={database.key} readOnly={database.readOnly} />}
      {tab === "cli" && <RedisConsole database={database} />}
    </div>
  );
}
