import { useMemo, useState } from "react";
import { Link, useParams } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Plus, Search, Shield, Users } from "lucide-react";
import { toast } from "sonner";
import { scopeAllows } from "@nagadb/shared";
import { get, post, del } from "../api";
import { Badge, Button, Card, Field, Input, Modal, PageHeader, Select, SkeletonRows, Table } from "../components/ui";

export function TeamsPage() {
  const qc = useQueryClient();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: () => get("/v1/auth/me") });
  const { data: teams, isLoading } = useQuery({ queryKey: ["teams"], queryFn: () => get("/v1/teams") });
  const canCreate = scopeAllows(me?.caller?.scopes ?? [], "users:write");
  const create = useMutation({
    mutationFn: (body: unknown) => post("/v1/teams", body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["teams"] });
      setOpen(false);
      toast.success("Team created");
    },
    onError: (e: any) => toast.error(e.message ?? "Could not create team", { description: e.code }),
  });
  const filtered = (teams ?? []).filter((team: any) => `${team.name} ${team.description ?? ""}`.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="animate-in space-y-5">
      <PageHeader title="Teams" hint="Group members and assign shared resource access.">
        {canCreate && <Button onClick={() => setOpen(true)}><Plus className="h-3.5 w-3.5" /> Create team</Button>}
      </PageHeader>
      <div className="flex gap-2 border-b border-border">
        <Link to="/dashboard/users" className="px-3 pb-2 text-[13px] text-muted hover:text-text">Members</Link>
        <Link to="/dashboard/teams" className="border-b-2 border-accent px-3 pb-2 text-[13px] font-medium text-text">Teams</Link>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Summary label="Teams" value={teams?.length ?? "—"} icon={<Users className="h-4 w-4" />} />
        <Summary label="Assigned memberships" value={(teams ?? []).reduce((count: number, team: any) => count + team.memberCount, 0)} icon={<Shield className="h-4 w-4" />} />
      </div>
      <Card className="overflow-hidden">
        <div className="border-b border-border p-4">
          <div className="relative max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" placeholder="Search teams" />
          </div>
        </div>
        {isLoading ? <div className="p-4"><SkeletonRows n={4} /></div> : filtered.length ? (
          <Table head={["Team", "Members", "Access grants", "Created", ""]}>
            {filtered.map((team: any) => (
              <tr key={team.id}>
                <td className="px-4 py-3">
                  <div className="font-medium text-text">{team.name}</div>
                  <div className="mt-0.5 max-w-md truncate text-[11px] text-faint">{team.description || "No description"}</div>
                </td>
                <td className="px-4 py-3"><Badge>{team.memberCount}</Badge></td>
                <td className="px-4 py-3"><Badge tone={team.scopeCount ? "ok" : "neutral"}>{team.scopeCount} scopes</Badge></td>
                <td className="px-4 py-3 text-[12px] text-muted">{formatDate(team.createdAt)}</td>
                <td className="px-4 py-3 text-right"><Link to="/dashboard/teams/$id" params={{ id: team.id }} className="text-[12px] text-muted hover:text-accent">Open <ArrowRight className="ml-1 inline h-3 w-3" /></Link></td>
              </tr>
            ))}
          </Table>
        ) : (
          <div className="px-6 py-14 text-center">
            <Users className="mx-auto h-7 w-7 text-faint" />
            <div className="mt-3 text-[14px] font-medium text-text">No teams yet</div>
            <div className="mt-1 text-[12px] text-muted">Create a team to manage shared database access in one place.</div>
          </div>
        )}
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title="Create team">
        <form className="space-y-3" onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          create.mutate({ name: form.get("name"), description: form.get("description") });
        }}>
          <Field label="Team name"><Input name="name" required minLength={2} maxLength={80} placeholder="Data engineering" /></Field>
          <Field label="Description"><Input name="description" maxLength={500} placeholder="Optional purpose or ownership" /></Field>
          <div className="flex justify-end gap-2 pt-2"><Button variant="ghost" type="button" onClick={() => setOpen(false)}>Cancel</Button><Button disabled={create.isPending}>Create team</Button></div>
        </form>
      </Modal>
    </div>
  );
}

export function TeamDetailPage() {
  const { id } = useParams({ from: "/dashboard/teams/$id" });
  const qc = useQueryClient();
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: () => get("/v1/auth/me") });
  const { data: team, isLoading } = useQuery({ queryKey: ["team", id], queryFn: () => get(`/v1/teams/${id}`) });
  const { data: members } = useQuery({ queryKey: ["users"], queryFn: () => get("/v1/users") });
  const canManageMembers = scopeAllows(me?.caller?.scopes ?? [], "users:roles");
  const canManageAccess = scopeAllows(me?.caller?.scopes ?? [], "users:scopes");
  const [memberId, setMemberId] = useState("");
  const add = useMutation({
    mutationFn: () => post(`/v1/teams/${id}/members`, { userId: memberId }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["team", id] });
      qc.invalidateQueries({ queryKey: ["teams"] });
      setMemberId("");
      toast.success("Member added to team");
    },
    onError: (e: any) => toast.error(e.message ?? "Could not add member", { description: e.code }),
  });
  const remove = useMutation({
    mutationFn: (userId: string) => del(`/v1/teams/${id}/members/${userId}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["team", id] });
      qc.invalidateQueries({ queryKey: ["teams"] });
      toast.success("Member removed from team");
    },
    onError: (e: any) => toast.error(e.message ?? "Could not remove member", { description: e.code }),
  });
  const candidates = useMemo(() => (members ?? []).filter((member: any) => !member.disabledAt && !team?.members?.some((current: any) => current.id === member.id)), [members, team]);

  if (isLoading || !team) return <div className="p-4"><SkeletonRows n={4} /></div>;
  return (
    <div className="animate-in space-y-5">
      <Link to="/dashboard/teams" className="inline-flex items-center gap-1.5 text-[12px] text-muted hover:text-text"><ArrowLeft className="h-3.5 w-3.5" /> Teams</Link>
      <PageHeader title={team.name} hint={team.description || "Organization team"}>
        {canManageAccess && <Link to="/dashboard/access/$type/$id" params={{ type: "teams", id }}><Button><Shield className="h-3.5 w-3.5" /> Edit access</Button></Link>}
      </PageHeader>
      <div className="grid gap-3 sm:grid-cols-3">
        <Summary label="Members" value={team.members.length} icon={<Users className="h-4 w-4" />} />
        <Summary label="Access grants" value={team.scopes.length} icon={<Shield className="h-4 w-4" />} />
        <Summary label="Accessible resources" value={team.resources.servers.length + team.resources.databases.length} icon={<Shield className="h-4 w-4" />} />
      </div>
      <Card className="overflow-hidden">
        {canManageMembers && <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-end">
          <Field label="Add member">
            <Select value={memberId} onChange={(e) => setMemberId(e.target.value)}>
              <option value="">Select a member</option>
              {candidates.map((member: any) => <option key={member.id} value={member.id}>{member.email}</option>)}
            </Select>
          </Field>
          <Button disabled={!memberId || add.isPending} onClick={() => add.mutate()}><Plus className="h-3.5 w-3.5" /> Add to team</Button>
        </div>}
        {team.members.length ? (
          <Table head={["Member", "Role", "Status", ""]}>
            {team.members.map((member: any) => (
              <tr key={member.id}>
                <td className="px-4 py-3"><Link to="/dashboard/users/$id" params={{ id: member.id }} className="text-text hover:text-accent">{member.email}</Link></td>
                <td className="px-4 py-3"><Badge>{member.role}</Badge></td>
                <td className="px-4 py-3"><Badge tone={member.disabledAt ? "bad" : "ok"}>{member.disabledAt ? "Disabled" : "Active"}</Badge></td>
                <td className="px-4 py-3 text-right">{canManageMembers && <Button variant="ghost" onClick={() => remove.mutate(member.id)}>Remove</Button>}</td>
              </tr>
            ))}
          </Table>
        ) : <div className="p-8 text-center text-[13px] text-muted">No members are assigned to this team.</div>}
      </Card>
      <Card className="p-4">
        <div className="mb-3 text-[13px] font-medium text-text">Team resource access</div>
        {!team.resources.servers.length && !team.resources.databases.length ? <div className="text-[12px] text-muted">No resource access configured.</div> : (
          <div className="space-y-2">
            {team.resources.servers.map((resource: any) => <ResourceRow key={resource.id} name={resource.name} kind="Server" access={resource.access} />)}
            {team.resources.databases.map((resource: any) => <ResourceRow key={resource.key} name={resource.key} kind={`Database · ${resource.serverName}`} access={resource.access} />)}
          </div>
        )}
      </Card>
    </div>
  );
}

function Summary({ label, value, icon }: { label: string; value: React.ReactNode; icon: React.ReactNode }) {
  return <Card className="flex items-center gap-3 p-4"><span className="rounded-md border border-border bg-surface2 p-2 text-muted">{icon}</span><div><div className="text-[11px] uppercase tracking-wide text-faint">{label}</div><div className="mt-1 font-mono text-xl text-text">{value}</div></div></Card>;
}

function ResourceRow({ name, kind, access }: { name: string; kind: string; access: string }) {
  return <div className="flex items-center justify-between rounded-md border border-border/70 px-3 py-2"><div><div className="text-[13px] text-text">{name}</div><div className="text-[11px] text-faint">{kind}</div></div><Badge tone={access === "write" ? "warn" : "ok"}>{access}</Badge></div>;
}

function formatDate(value?: string | number | Date) {
  return value ? new Date(value).toLocaleDateString() : "Unknown";
}
