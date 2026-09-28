import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Search, UserPlus, Users, Shield, UserRoundCog } from "lucide-react";
import { canAssignRole, scopeAllows } from "@nagadb/shared";
import { toast } from "sonner";
import { get, patch, post } from "../api";
import { Badge, Button, Card, Field, Input, Modal, PageHeader, Select, SkeletonRows, Table } from "../components/ui";

const ROLES = [
  { v: "owner", d: "Full organization access" },
  { v: "admin", d: "Workspace and member administration" },
  { v: "member", d: "Can register servers. Resource access is granted separately." },
  { v: "viewer", d: "Read-only access to organization resources" },
  { v: "billing", d: "Billing and audit access" },
];

export function UsersPage() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [teamFilter, setTeamFilter] = useState("all");
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: () => get("/v1/auth/me") });
  const { data: members, isLoading } = useQuery({ queryKey: ["users"], queryFn: () => get("/v1/users") });
  const { data: teams } = useQuery({ queryKey: ["teams"], queryFn: () => get("/v1/teams") });
  const scopes = me?.caller?.scopes ?? [];
  const canWriteUsers = scopeAllows(scopes, "users:write");
  const canWriteRoles = scopeAllows(scopes, "users:roles");
  const canWriteAdmins = scopeAllows(scopes, "users:admin");
  const canWriteCustomScopes = scopeAllows(scopes, "users:scopes");
  const assignableRoles = ROLES.filter((role) => canAssignRole(scopes, role.v));
  const creatableRoles = assignableRoles.filter((role) => role.v !== "owner");

  const filtered = useMemo(
    () => (members ?? []).filter((member: any) => {
      const matchesQuery = `${member.email} ${(member.teams ?? []).map((team: any) => team.name).join(" ")}`.toLowerCase().includes(query.toLowerCase());
      const matchesTeam = teamFilter === "all" || (member.teams ?? []).some((team: any) => team.id === teamFilter);
      return matchesQuery && matchesTeam && (roleFilter === "all" || member.role === roleFilter) &&
        (statusFilter === "all" || (statusFilter === "active" ? !member.disabledAt : !!member.disabledAt));
    }),
    [members, query, roleFilter, statusFilter, teamFilter],
  );
  const activeCount = (members ?? []).filter((member: any) => !member.disabledAt).length;
  const teamCount = teams?.length ?? 0;

  const create = useMutation({
    mutationFn: (body: unknown) => post("/v1/users", body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["users"] });
      setOpen(false);
      toast.success("Member added");
    },
    onError: (e: any) => toast.error(e.message ?? "Could not add member", { description: e.code }),
  });
  const update = useMutation({
    mutationFn: ({ id, ...body }: any) => patch(`/v1/users/${id}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] }),
    onError: (e: any) => toast.error(e.message ?? "Could not update member", { description: e.code }),
  });

  return (
    <div className="animate-in space-y-5">
      <PageHeader title="Members" hint="Manage organization identities, roles, teams, and resource access.">
        {canWriteUsers && creatableRoles.length > 0 && (
          <Button onClick={() => setOpen(true)}><UserPlus className="h-3.5 w-3.5" /> Add member</Button>
        )}
      </PageHeader>

      <div className="flex gap-2 border-b border-border">
        <Link to="/dashboard/users" className="border-b-2 border-accent px-3 pb-2 text-[13px] font-medium text-text">Members</Link>
        <Link to="/dashboard/teams" className="px-3 pb-2 text-[13px] text-muted hover:text-text">Teams</Link>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Total members" value={members?.length ?? "—"} icon={<Users className="h-4 w-4" />} />
        <StatCard label="Active" value={activeCount} icon={<Shield className="h-4 w-4" />} />
        <StatCard label="Teams" value={teamCount} icon={<UserRoundCog className="h-4 w-4" />} />
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-border p-4 lg:flex-row lg:items-center">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" placeholder="Search members or teams" />
          </div>
          <Select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className="lg:w-44">
            <option value="all">All roles</option>
            {ROLES.filter((role) => role.v !== "owner").map((role) => <option key={role.v} value={role.v}>{role.v}</option>)}
          </Select>
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="lg:w-40">
            <option value="all">All status</option><option value="active">Active</option><option value="disabled">Disabled</option>
          </Select>
          <Select value={teamFilter} onChange={(e) => setTeamFilter(e.target.value)} className="lg:w-44">
            <option value="all">All teams</option>{(teams ?? []).map((team: any) => <option key={team.id} value={team.id}>{team.name}</option>)}
          </Select>
          <span className="whitespace-nowrap text-[12px] text-muted">{filtered.length} shown</span>
        </div>
        {isLoading ? <div className="p-4"><SkeletonRows n={5} /></div> : !filtered.length ? (
          <div className="px-6 py-14 text-center">
            <Users className="mx-auto h-7 w-7 text-faint" />
            <div className="mt-3 text-[14px] font-medium text-text">No matching members</div>
            <div className="mt-1 text-[12px] text-muted">Change the filters or add a member to this organization.</div>
          </div>
        ) : (
          <Table head={["Member", "Role", "Teams", "Resource access", "Status", ""]}>
            {filtered.map((member: any) => {
              const protectedUser = member.role === "owner" || member.role === "admin" || member.isPlatformAdmin;
              const canManageTarget = !protectedUser || canWriteAdmins;
              return (
                <tr key={member.id} className="group">
                  <td className="px-4 py-3">
                    <div className="font-medium text-text">{member.email}</div>
                    <div className="mt-0.5 text-[11px] text-faint">Added {formatDate(member.createdAt)}</div>
                  </td>
                  <td className="px-4 py-3">
                    {canWriteRoles && canManageTarget && member.id !== me?.caller?.id && assignableRoles.some((role) => role.v === member.role) ? (
                      <Select value={member.role} onChange={(e) => update.mutate({ id: member.id, role: e.target.value })} className="w-32">
                        {assignableRoles.map((role) => <option key={role.v} value={role.v}>{role.v}</option>)}
                      </Select>
                    ) : <Badge tone={member.role === "owner" ? "warn" : "neutral"}>{member.role}</Badge>}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex max-w-52 flex-wrap gap-1">
                      {(member.teams ?? []).length ? member.teams.slice(0, 2).map((team: any) => <Badge key={team.id}>{team.name}</Badge>) : <span className="text-[12px] text-faint">No teams</span>}
                      {(member.teams?.length ?? 0) > 2 && <Badge>+{member.teams.length - 2}</Badge>}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Link to="/dashboard/users/$id" params={{ id: member.id }} className="text-[12px] text-muted hover:text-accent">
                      Review access <ArrowRight className="ml-1 inline h-3 w-3" />
                    </Link>
                  </td>
                  <td className="px-4 py-3"><Badge tone={member.disabledAt ? "bad" : "ok"}>{member.disabledAt ? "Disabled" : "Active"}</Badge></td>
                  <td className="px-4 py-3 text-right">
                    {canWriteUsers && canManageTarget && member.id !== me?.caller?.id && (
                      <Button variant="ghost" onClick={() => update.mutate({ id: member.id, disabled: !member.disabledAt })}>
                        {member.disabledAt ? "Enable" : "Disable"}
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="Add organization member">
        <form className="space-y-3" onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          create.mutate({ email: form.get("email"), password: form.get("password"), role: form.get("role") });
        }}>
          <Field label="Email"><Input name="email" type="email" required autoComplete="off" /></Field>
          <Field label="Temporary password" hint="Share this securely. The member should change it after signing in.">
            <Input name="password" type="password" required minLength={8} autoComplete="new-password" />
          </Field>
          <Field label="Role"><Select name="role" defaultValue={creatableRoles.some((role) => role.v === "member") ? "member" : creatableRoles[0]?.v}>
            {creatableRoles.map((role) => <option key={role.v} value={role.v}>{role.v} · {role.d}</option>)}
          </Select></Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" type="button" onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={create.isPending}>{create.isPending ? "Adding…" : "Add member"}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function StatCard({ label, value, icon }: { label: string; value: React.ReactNode; icon: React.ReactNode }) {
  return <Card className="flex items-center gap-3 p-4"><span className="rounded-md border border-border bg-surface2 p-2 text-muted">{icon}</span><div><div className="text-[11px] uppercase tracking-wide text-faint">{label}</div><div className="mt-1 font-mono text-xl text-text">{value}</div></div></Card>;
}

function formatDate(value?: string | number | Date) {
  return value ? new Date(value).toLocaleDateString() : "Unknown";
}
