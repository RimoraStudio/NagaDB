import { useQuery } from "@tanstack/react-query";
import { get } from "../api";
import { Card, PageHeader, SkeletonRows, Stat } from "../components/ui";

function fmtBytes(n?: number | null) {
  if (n === null || n === undefined) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function fmtUptime(sec?: number) {
  if (sec === undefined) return "—";
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function AdminSystemPage() {
  const { data: sys } = useQuery({ queryKey: ["admin-system"], queryFn: () => get("/v1/admin/system") });

  return (
    <div className="animate-in">
      <PageHeader title="System" hint="API process and registry stats." />
      {!sys ? (
        <Card className="p-5"><SkeletonRows n={3} /></Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Uptime" value={fmtUptime(sys.uptimeSec)} sub={`pid ${sys.pid}`} />
            <Stat label="Memory (RSS)" value={fmtBytes(sys.memory.rss)} sub={`heap ${fmtBytes(sys.memory.heapUsed)}`} />
            <Stat label="Registry size" value={fmtBytes(sys.sqliteDbSizeBytes)} sub="SQLite file" />
            <Stat label="Version" value={sys.version} sub={`node ${sys.nodeVersion} · ${sys.platform}`} />
          </div>

          <Card className="mt-6 p-5">
            <div className="mb-3 text-[13px] font-semibold text-text">Counts</div>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
              {Object.entries(sys.counts as Record<string, number>).map(([k, v]) => (
                <div key={k} className="rounded-lg border border-border/60 bg-surface2 px-3 py-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-faint">{k}</div>
                  <div className="mt-1 font-mono text-[18px] font-semibold text-text">{v}</div>
                </div>
              ))}
            </div>
          </Card>

          <Card className="mt-6 p-5">
            <div className="mb-3 text-[13px] font-semibold text-text">About</div>
            <dl className="grid grid-cols-1 gap-x-8 gap-y-2 text-[12.5px] sm:grid-cols-2">
              {[
                ["API version", sys.version],
                ["Node", sys.nodeVersion],
                ["Platform", sys.platform],
                ["PID", String(sys.pid)],
                ["RSS", fmtBytes(sys.memory.rss)],
                ["Heap used", fmtBytes(sys.memory.heapUsed)],
              ].map(([k, v]) => (
                <div key={k} className="flex items-center justify-between gap-4 border-b border-border/40 py-1.5">
                  <dt className="text-muted">{k}</dt>
                  <dd className="font-mono text-text">{v}</dd>
                </div>
              ))}
            </dl>
          </Card>
        </>
      )}
    </div>
  );
}
