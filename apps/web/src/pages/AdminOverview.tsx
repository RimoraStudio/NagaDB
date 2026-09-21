import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  Boxes,
  CreditCard,
  Database,
  ListChecks,
  Server,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";
import { get } from "../api";
import { Badge, Card, PageHeader, SkeletonRows, Stat } from "../components/ui";

const fmtUptime = (s?: number) => {
  if (s == null) return "—";
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
};

function SectionLink({ to, icon: Icon, label, count }: { to: string; icon: LucideIcon; label: string; count?: number }) {
  return (
    <Link
      to={to}
      className="group flex items-center gap-3 rounded-lg border border-border bg-surface px-3.5 py-3 transition-colors hover:border-border2 hover:bg-surface2"
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-surface3 text-muted transition-colors group-hover:text-accent">
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0">
        <span className="block text-[13px] font-medium leading-tight">{label}</span>
        {count !== undefined && <span className="block font-mono text-[10.5px] text-faint">{count} total</span>}
      </span>
      <ArrowRight className="ml-auto h-3.5 w-3.5 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
    </Link>
  );
}

export function AdminOverviewPage() {
  const { data: overview } = useQuery({ queryKey: ["admin-overview"], queryFn: () => get("/v1/admin/overview") });
  const { data: system } = useQuery({ queryKey: ["admin-system"], queryFn: () => get("/v1/admin/system") });
  const { data: audit } = useQuery({
    queryKey: ["admin-audit-recent"],
    queryFn: () => get("/v1/admin/audit?limit=8&page=1"),
  });

  return (
    <div className="animate-in">
      <PageHeader title="Overview" hint="Instance-wide health and activity." />

      {!overview ? (
        <SkeletonRows n={4} />
      ) : (
        <>
          <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Organizations" value={overview.orgs} icon={<Boxes className="h-3.5 w-3.5" />} />
            <Stat label="Users" value={overview.users} icon={<Users className="h-3.5 w-3.5" />} />
            <Stat label="Servers" value={overview.servers} icon={<Server className="h-3.5 w-3.5" />} />
            <Stat label="Databases" value={overview.databases} icon={<Database className="h-3.5 w-3.5" />} />
          </div>

          <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
            <div className="space-y-4">
              <Card className="p-4">
                <div className="mb-3 text-[11px] font-medium uppercase tracking-wider text-faint">Manage</div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <SectionLink to="/admin/orgs" icon={Boxes} label="Organizations" count={overview.orgs} />
                  <SectionLink to="/admin/users" icon={Users} label="Users" count={overview.users} />
                  <SectionLink to="/admin/servers" icon={Server} label="Servers" count={overview.servers} />
                  <SectionLink to="/admin/databases" icon={Database} label="Databases" count={overview.databases} />
                  <SectionLink to="/admin/billing" icon={CreditCard} label="Billing" />
                  <SectionLink to="/admin/settings" icon={Settings} label="Settings" />
                </div>
              </Card>

              <Card className="p-4">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-faint">Recent activity</span>
                  <Link to="/admin/audit" className="flex items-center gap-1 text-[11.5px] text-muted transition-colors hover:text-text">
                    all events <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
                {!audit ? (
                  <SkeletonRows n={4} />
                ) : audit.rows.length === 0 ? (
                  <div className="py-4 text-center text-[12px] text-muted">No audit events yet.</div>
                ) : (
                  <div className="space-y-1 font-mono text-[11.5px]">
                    {audit.rows.map((r: any) => (
                      <div key={r.id} className="flex items-baseline gap-3 rounded px-2 py-1 hover:bg-surface2/60">
                        <span className="shrink-0 text-faint">{new Date(r.createdAt).toLocaleString()}</span>
                        <span className="shrink-0 font-medium text-accent">{r.action}</span>
                        <span className="min-w-0 truncate text-muted">{r.target}</span>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>

            <div className="space-y-4">
              <Card className="p-4">
                <div className="mb-3 text-[11px] font-medium uppercase tracking-wider text-faint">Status</div>
                <div className="space-y-2.5 text-[12.5px]">
                  <div className="flex items-center justify-between">
                    <span className="text-muted">Registration</span>
                    <Badge tone={overview.registrationOpen ? "ok" : "warn"}>
                      {overview.registrationOpen ? "open" : "closed"}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted">Maintenance</span>
                    <Badge tone={overview.maintenance?.enabled ? "warn" : "ok"}>
                      {overview.maintenance?.enabled ? "enabled" : "off"}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted">Default plan</span>
                    <span className="font-mono text-[11.5px] text-text">{overview.defaultPlan ?? "free"}</span>
                  </div>
                </div>
              </Card>

              <Card className="p-4">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-faint">System</span>
                  <Link to="/admin/system" className="flex items-center gap-1 text-[11.5px] text-muted transition-colors hover:text-text">
                    details <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
                {!system ? (
                  <SkeletonRows n={3} />
                ) : (
                  <div className="space-y-2.5 font-mono text-[12px]">
                    <div className="flex justify-between">
                      <span className="text-muted">uptime</span>
                      <span>{fmtUptime(system.uptimeSec)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted">memory</span>
                      <span>{Math.round((system.memory?.rss ?? 0) / 1048576)} MB</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted">registry</span>
                      <span>{(system.sqliteDbSizeBytes / 1048576).toFixed(1)} MB</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted">version</span>
                      <span>{system.version ?? "—"}</span>
                    </div>
                  </div>
                )}
              </Card>

              <Link to="/admin/audit">
                <Card className="flex items-center gap-3 p-4 transition-colors hover:border-border2">
                  <ListChecks className="h-4 w-4 text-accent" />
                  <div className="text-[12.5px]">
                    <div className="font-medium">Audit log</div>
                    <div className="font-mono text-[10.5px] text-faint">{system?.counts?.auditLogs?.toLocaleString() ?? "—"} events</div>
                  </div>
                  <ArrowRight className="ml-auto h-3.5 w-3.5 text-faint" />
                </Card>
              </Link>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
