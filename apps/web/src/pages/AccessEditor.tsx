import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, Database, Server, Users } from "lucide-react";
import { scopeAllows } from "@nagadb/shared";
import { toast } from "sonner";
import { get, patch, put } from "../api";
import { Badge, Button, Card, PageHeader, Select, SkeletonRows } from "../components/ui";

type ResourceGrant = { key: string; readScopes: string[]; writeScopes: string[]; label: string; detail: string; type: "server" | "database"; serverDefault?: "none" | "read" | "write" };

export function AccessEditorPage() {
  const { type, id } = useParams({ from: "/dashboard/access/$type/$id" });
  const isTeam = type === "teams";
  const qc = useQueryClient();
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: () => get("/v1/auth/me") });
  const [grants, setGrants] = useState<string[]>([]);
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const { data: subject, isLoading } = useQuery({
    queryKey: [isTeam ? "team" : "user", id],
    queryFn: () => get(`/v1/${isTeam ? "teams" : "users"}/${id}`),
  });
  const { data: servers } = useQuery({ queryKey: ["servers"], queryFn: () => get("/v1/servers") });
  const { data: databases } = useQuery({ queryKey: ["databases", "branches"], queryFn: () => get("/v1/databases?branches=1") });
  const { data: teams } = useQuery({ queryKey: ["teams"], queryFn: () => get("/v1/teams"), enabled: !isTeam });

  useEffect(() => {
    if (!subject) return;
    setGrants(isTeam ? subject.scopes ?? [] : subject.extraScopes ?? []);
    if (!isTeam) setTeamIds((subject.teams ?? []).map((team: any) => team.id));
  }, [subject, isTeam]);
  const scopes = me?.caller?.scopes ?? [];
  const protectedUser = !isTeam && (subject?.isPlatformAdmin || ["owner", "admin"].includes(subject?.role));
  const targetIsCaller = !isTeam && me?.caller?.id === id;
  const canEditScopes = scopeAllows(scopes, "users:scopes") && (!protectedUser || scopeAllows(scopes, "users:admin")) && !targetIsCaller;
  const canManageTeams = !isTeam && scopeAllows(scopes, "users:roles") && (!protectedUser || scopeAllows(scopes, "users:admin")) && !targetIsCaller;

  const resources = useMemo(() => {
    const previewScopes = [...(isTeam ? [] : subject?.baseScopes ?? []), ...grants];
    const accessOnServer = (serverId: string) => scopeAllows(previewScopes, "servers:write", { serverId })
      ? "write"
      : scopeAllows(previewScopes, "servers:read", { serverId }) ? "read" : "none";
    return [
      ...(servers ?? []).map((server: any) => ({
        key: server.id,
        readScopes: [`servers:read@server:${server.id}`, `databases:read@server:${server.id}`],
        writeScopes: [`servers:write@server:${server.id}`, `databases:write@server:${server.id}`],
        label: server.name,
        detail: `${server.host} · effective access: ${accessOnServer(server.id)}`,
        type: "server" as const,
        serverDefault: accessOnServer(server.id) as "none" | "read" | "write",
      })),
      ...(databases ?? []).map((database: any) => {
        const inherited = accessOnServer(database.serverId);
        return {
          key: database.key,
          readScopes: [`databases:read@db:${database.key}`],
          writeScopes: [`databases:write@db:${database.key}`],
          label: database.key,
          detail: `${database.serverName ?? database.serverId} · server default: ${inherited}`,
          type: "database" as const,
          serverDefault: inherited as "none" | "read" | "write",
        };
      }),
    ];
  }, [servers, databases, subject, grants, isTeam]);

  const saveAccess = useMutation({
    mutationFn: async () => {
      const initialScopes = isTeam ? subject.scopes ?? [] : subject.extraScopes ?? [];
      const initialTeams = (subject.teams ?? []).map((team: any) => team.id);
      if (canEditScopes && !sameValues(grants, initialScopes)) {
        if (isTeam) await put(`/v1/teams/${id}/scopes`, { scopes: grants });
        else await patch(`/v1/users/${id}`, { extraScopes: grants });
      }
      if (!isTeam && canManageTeams && !sameValues(teamIds, initialTeams))
        await put(`/v1/users/${id}/teams`, { teamIds });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [isTeam ? "team" : "user", id] });
      qc.invalidateQueries({ queryKey: ["users"] });
      qc.invalidateQueries({ queryKey: ["teams"] });
      toast.success("Access updated");
    },
    onError: (e: any) => toast.error(e.message ?? "Could not update access", { description: e.code }),
  });

  if (isLoading || !subject) return <div className="p-4"><SkeletonRows n={6} /></div>;
  if (!["users", "teams"].includes(type)) return <div className="p-6 text-[13px] text-muted">Unknown access subject.</div>;

  const setResourceLevel = (resource: ResourceGrant, level: string) => setGrants((current) => [
    ...current.filter((scope) => !resource.readScopes.includes(scope) && !resource.writeScopes.includes(scope)),
    ...(level === "write" ? [resource.writeScopes[0]] : level === "read" ? [resource.readScopes[0]] : []),
  ]);
  const title = isTeam ? subject.name : subject.email;

  return (
    <div className="animate-in space-y-5">
      {isTeam
        ? <Link to="/dashboard/teams/$id" params={{ id }} className="inline-flex items-center gap-1.5 text-[12px] text-muted hover:text-text"><ArrowLeft className="h-3.5 w-3.5" /> Team</Link>
        : <Link to="/dashboard/users/$id" params={{ id }} className="inline-flex items-center gap-1.5 text-[12px] text-muted hover:text-text"><ArrowLeft className="h-3.5 w-3.5" /> Member</Link>}
      <PageHeader title="Access control" hint={`Manage direct resource permissions for ${title}.`}>
        <Badge>{isTeam ? "Team" : subject.role}</Badge>
      </PageHeader>

      {!isTeam && (
        <Card className="p-4">
          <div className="mb-3 flex items-center gap-2 text-[13px] font-medium text-text"><Users className="h-4 w-4 text-faint" /> Team memberships</div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {(teams ?? []).map((team: any) => (
              <label key={team.id} className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-[12px] text-text hover:bg-surface2">
                <input type="checkbox" disabled={!canManageTeams} checked={teamIds.includes(team.id)} onChange={() => setTeamIds((current) => current.includes(team.id) ? current.filter((x) => x !== team.id) : [...current, team.id])} className="accent-[#3ddc84]" />
                <span className="min-w-0 flex-1 truncate">{team.name}</span><Badge>{team.memberCount}</Badge>
              </label>
            ))}
            {!teams?.length && <div className="text-[12px] text-muted">No teams exist yet. <Link to="/dashboard/teams" className="text-accent hover:underline">Create a team</Link></div>}
          </div>

        </Card>
      )}

      <div className="grid gap-5 xl:grid-cols-2">
        <GrantGroup title="Server access" icon={<Server className="h-4 w-4" />} resources={resources.filter((resource) => resource.type === "server")} selected={grants} onChange={setResourceLevel} disabled={!canEditScopes} />
        <GrantGroup title="Database-only access" icon={<Database className="h-4 w-4" />} resources={resources.filter((resource) => resource.type === "database")} selected={grants} onChange={setResourceLevel} disabled={!canEditScopes} />
      </div>

      <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div><div className="text-[13px] font-medium text-text">Effective access</div><div className="mt-1 text-[12px] text-muted">Server-level access cascades to its databases. Database grants add access and cannot reduce inherited server permissions. Team grants are additive.</div></div>
        {(canEditScopes || canManageTeams) && <Button onClick={() => saveAccess.mutate()} disabled={saveAccess.isPending}>{saveAccess.isPending ? "Saving…" : "Save changes"}</Button>}
      </Card>
    </div>
  );
}

const sameValues = (a: string[], b: string[]) => a.length === b.length && a.every((value) => b.includes(value));

function GrantGroup({ title, icon, resources, selected, onChange, disabled }: {
  title: string;
  icon: React.ReactNode;
  resources: ResourceGrant[];
  selected: string[];
  onChange: (resource: ResourceGrant, level: string) => void;
  disabled: boolean;
}) {
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3"><span className="text-faint">{icon}</span><span className="text-[13px] font-medium text-text">{title}</span><Badge>{resources.length}</Badge></div>
      {!resources.length ? <div className="p-4 text-[12px] text-muted">No resources are currently registered.</div> : (
        <div className="max-h-[440px] divide-y divide-border/60 overflow-y-auto">
          {resources.map((resource) => {
            const level = resource.writeScopes.some((scope) => selected.includes(scope)) ? "write" : resource.readScopes.some((scope) => selected.includes(scope)) ? "read" : "none";
            return (
              <div key={resource.key} className="flex items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1"><span className="block truncate text-[13px] text-text">{resource.label}</span><span className="mt-0.5 block truncate text-[11px] text-faint">{resource.detail}</span></span>
                <div className="w-40 shrink-0">
                  <Select value={level} disabled={disabled} onChange={(event) => onChange(resource, event.target.value)}>
                    <option value="none">{resource.type === "database" && resource.serverDefault !== "none" ? `Use server access (${resource.serverDefault})` : "No direct grant"}</option>
                    <option value="read" disabled={resource.type === "database" && resource.serverDefault === "write"}>Add read access</option>
                    <option value="write">Add write access</option>
                  </Select>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}
