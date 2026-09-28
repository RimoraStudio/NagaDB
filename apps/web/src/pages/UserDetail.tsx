import { Link, useParams } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Database, KeyRound, Server, Shield, Users } from "lucide-react";
import { scopeAllows } from "@nagadb/shared";
import { toast } from "sonner";
import { get, patch } from "../api";
import { Badge, Button, Card, PageHeader, SkeletonRows, Table } from "../components/ui";

export function UserDetailPage() {
  const { id } = useParams({ from: "/dashboard/users/$id" });
  const qc = useQueryClient();
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: () => get("/v1/auth/me") });
  const { data: user, isLoading } = useQuery({ queryKey: ["user", id], queryFn: () => get(`/v1/users/${id}`) });
  const scopes = me?.caller?.scopes ?? [];
  const protectedUser = user?.isPlatformAdmin || ["owner", "admin"].includes(user?.role);
  const canEditAccess = me?.caller?.id !== id && (!protectedUser || scopeAllows(scopes, "users:admin")) &&
    (scopeAllows(scopes, "users:scopes") || scopeAllows(scopes, "users:roles"));
  const canManage = scopeAllows(scopes, "users:write") &&
    (!protectedUser || scopeAllows(scopes, "users:admin")) &&
    me?.caller?.id !== id;
  const update = useMutation({
    mutationFn: (body: unknown) => patch(`/v1/users/${id}`, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["user", id] });
      qc.invalidateQueries({ queryKey: ["users"] });
      toast.success(user?.disabledAt ? "Member enabled" : "Member disabled");
    },
    onError: (e: any) => toast.error(e.message ?? "Could not update member", { description: e.code }),
  });

  if (isLoading || !user) return <div className="p-4"><SkeletonRows n={5} /></div>;
  return (
    <div className="animate-in space-y-5">
      <Link to="/dashboard/users" className="inline-flex items-center gap-1.5 text-[12px] text-muted hover:text-text"><ArrowLeft className="h-3.5 w-3.5" /> Members</Link>
      <PageHeader title={user.email} hint={`Member since ${formatDate(user.createdAt)}`}>
        {canManage && <Button variant="outline" onClick={() => update.mutate({ disabled: !user.disabledAt })}>{user.disabledAt ? "Enable member" : "Disable member"}</Button>}
        {canEditAccess && <Link to="/dashboard/access/$type/$id" params={{ type: "users", id }}><Button><KeyRound className="h-3.5 w-3.5" /> Edit access</Button></Link>}
      </PageHeader>

      <div className="grid gap-3 sm:grid-cols-3">
        <Summary label="Role" value={<Badge tone={user.role === "owner" ? "warn" : "neutral"}>{user.role}</Badge>} icon={<Shield className="h-4 w-4" />} />
        <Summary label="Status" value={<Badge tone={user.disabledAt ? "bad" : "ok"}>{user.disabledAt ? "Disabled" : "Active"}</Badge>} icon={<Users className="h-4 w-4" />} />
        <Summary label="Teams" value={user.teams.length} icon={<Users className="h-4 w-4" />} />
      </div>

      {user.isPlatformAdmin && <div className="rounded-md border border-warn/30 bg-warn/5 px-4 py-3 text-[12px] text-warn">This account is also a platform administrator. Manage that privilege in the platform console.</div>}

      <div className="grid gap-5 xl:grid-cols-2">
        <Card className="overflow-hidden">
          <SectionTitle icon={<Server className="h-4 w-4" />} title="Server access" count={user.resources.servers.length} />
          {user.resources.servers.length ? <Table head={["Server", "Host", "Access"]}>
            {user.resources.servers.map((server: any) => <tr key={server.id}>
              <td className="px-4 py-3 font-medium text-text">{server.name}</td>
              <td className="px-4 py-3 font-mono text-[12px] text-muted">{server.host}</td>
              <td className="px-4 py-3"><Badge tone={server.access === "write" ? "warn" : "ok"}>{server.access}</Badge></td>
            </tr>)}
          </Table> : <EmptyResource>No server access assigned.</EmptyResource>}
        </Card>
        <Card className="overflow-hidden">
          <SectionTitle icon={<Database className="h-4 w-4" />} title="Database access" count={user.resources.databases.length} />
          {user.resources.databases.length ? <Table head={["Database", "Server", "Access"]}>
            {user.resources.databases.map((database: any) => <tr key={database.key}>
              <td className="px-4 py-3 font-mono text-text">{database.key}</td>
              <td className="px-4 py-3 text-muted">{database.serverName}</td>
              <td className="px-4 py-3"><Badge tone={database.access === "write" ? "warn" : "ok"}>{database.access}</Badge></td>
            </tr>)}
          </Table> : <EmptyResource>No database access assigned.</EmptyResource>}
        </Card>
      </div>

      <Card className="p-4">
        <div className="mb-3 flex items-center justify-between">
          <SectionTitle icon={<Users className="h-4 w-4" />} title="Team memberships" count={user.teams.length} />
          {canEditAccess && <Link to="/dashboard/access/$type/$id" params={{ type: "users", id }} className="text-[12px] text-accent hover:underline">Manage teams</Link>}
        </div>
        {user.teams.length ? <div className="flex flex-wrap gap-2">{user.teams.map((team: any) => <Link key={team.id} to="/dashboard/teams/$id" params={{ id: team.id }}><Badge>{team.name}</Badge></Link>)}</div> : <EmptyResource>No team memberships.</EmptyResource>}
      </Card>

      <Card className="p-4">
        <details>
          <summary className="cursor-pointer text-[13px] font-medium text-text">Effective permissions</summary>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {user.effectiveScopes.map((scope: string) => <Badge key={scope}>{scope}</Badge>)}
          </div>
        </details>
      </Card>
    </div>
  );
}

function Summary({ label, value, icon }: { label: string; value: React.ReactNode; icon: React.ReactNode }) {
  return <Card className="flex items-center gap-3 p-4"><span className="rounded-md border border-border bg-surface2 p-2 text-muted">{icon}</span><div><div className="text-[11px] uppercase tracking-wide text-faint">{label}</div><div className="mt-1 text-[15px] font-medium text-text">{value}</div></div></Card>;
}

function SectionTitle({ icon, title, count }: { icon: React.ReactNode; title: string; count: number }) {
  return <div className="flex items-center gap-2 px-4 py-3"><span className="text-faint">{icon}</span><span className="text-[13px] font-medium text-text">{title}</span><Badge>{count}</Badge></div>;
}

function EmptyResource({ children }: { children: React.ReactNode }) {
  return <div className="px-4 pb-4 text-[12px] text-muted">{children}</div>;
}

function formatDate(value?: string | number | Date) {
  return value ? new Date(value).toLocaleDateString() : "Unknown";
}
