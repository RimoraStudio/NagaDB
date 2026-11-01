import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { del, get, patch, post } from "../../api";
import { Button, Card, Confirm, Empty, Field, Input, Select, SkeletonRows } from "../../components/ui";
import { toast } from "sonner";
import { MongoConnectionCard } from "./MongoConnection";
import type { MongoConnection, MongoDatabase } from "./types";

export function MongoRoles({ database, canWrite, canReadSecrets }: { database: MongoDatabase; canWrite: boolean; canReadSecrets: boolean }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [level, setLevel] = useState("readwrite");
  const [credentials, setCredentials] = useState<MongoConnection>();
  const usersQuery = useQuery({
    queryKey: ["dbusers", database.key],
    queryFn: () => get(`/v1/databases/${encodeURIComponent(database.key)}/users`),
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["dbusers", database.key] });
  const create = useMutation({
    mutationFn: () => post(`/v1/databases/${encodeURIComponent(database.key)}/users`, { name, level }),
    onSuccess: (result) => { setCredentials(result); setName(""); refresh(); toast.success("MongoDB user created"); },
    onError: (error: Error) => toast.error("User creation failed", { description: error.message }),
  });
  const update = useMutation({
    mutationFn: ({ id, level: nextLevel }: { id: string; level: string }) => patch(`/v1/databases/${encodeURIComponent(database.key)}/users/${id}`, { level: nextLevel }),
    onSuccess: () => { refresh(); toast.success("MongoDB user permissions updated"); },
  });
  const remove = useMutation({
    mutationFn: (id: string) => del(`/v1/databases/${encodeURIComponent(database.key)}/users/${id}`),
    onSuccess: () => { refresh(); toast.success("MongoDB user deleted"); },
  });
  const rotate = useMutation({
    mutationFn: (id: string) => post(`/v1/databases/${encodeURIComponent(database.key)}/users/${id}/rotate`),
    onSuccess: (result) => { setCredentials(result); toast.success("MongoDB user password rotated"); },
  });
  const revealUser = useMutation({
    mutationFn: (id: string) => post(`/v1/databases/${encodeURIComponent(database.key)}/users/${id}/reveal`),
    onSuccess: setCredentials,
  });
  const revealOwner = useMutation({
    mutationFn: () => database.user
      ? post(`/v1/databases/${encodeURIComponent(database.key)}/reveal`)
      : post(`/v1/databases/${encodeURIComponent(database.key)}/rotate`),
    onSuccess: (result) => {
      setCredentials(result);
      void queryClient.invalidateQueries({ queryKey: ["database", database.key] });
    },
  });
  const rotateOwner = useMutation({
    mutationFn: () => post(`/v1/databases/${encodeURIComponent(database.key)}/rotate`),
    onSuccess: (result) => { setCredentials(result); toast.success("Owner password rotated"); },
  });
  const validName = /^[a-z_][a-z0-9_]{0,23}$/.test(name);

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <h2 className="text-[13px] font-semibold">Database-scoped users</h2>
        <p className="mt-1 text-[11px] text-muted">MongoDB authenticates each user against this database. These credentials do not grant access to other databases.</p>
        <form className="mt-4 grid gap-3 md:grid-cols-[1fr_170px_auto] md:items-end" onSubmit={(event) => { event.preventDefault(); if (validName && canWrite) create.mutate(); }}>
          <Field label="Username" hint={name && !validName ? "Use 1–24 lowercase letters, numbers, or _; start with a letter or _" : undefined} hintError={!!name && !validName}>
            <Input value={name} onChange={(event) => setName(event.target.value.toLowerCase())} placeholder="reporting" disabled={!canWrite || create.isPending} />
          </Field>
          <Field label="Access">
            <Select value={level} onChange={(event) => setLevel(event.target.value)} disabled={!canWrite || create.isPending}>
              <option value="read">Read only</option><option value="readwrite">Read/write</option><option value="all">Database owner</option>
            </Select>
          </Field>
          <Button disabled={!canWrite || !validName || create.isPending}><Plus className="h-3.5 w-3.5" /> Create user</Button>
        </form>
        {create.isError && <p className="mt-3 text-[11px] text-danger">{(create.error as Error).message}</p>}
      </Card>
      <Card className="p-5">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-faint">Managed accounts</div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => revealOwner.mutate()} disabled={!canReadSecrets || (!database.user && !canWrite) || revealOwner.isPending}>
              {revealOwner.isPending ? "Loading…" : database.user ? "Show owner connection" : "Set up owner connection"}
            </Button>
            <Button variant="outline" onClick={() => rotateOwner.mutate()} disabled={!canWrite || !database.user || rotateOwner.isPending}>
              {rotateOwner.isPending ? "Rotating…" : "Rotate owner password"}
            </Button>
          </div>
        </div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-surface2 px-3 py-2">
          <div><span className="font-mono text-[11px]">{database.user || "No managed owner user"}</span><span className="ml-2 text-[10px] text-faint">owner · read/write</span></div>
          {!database.user && <span className="text-[10px] text-muted">Adopted database; existing MongoDB account unchanged.</span>}
        </div>
        {usersQuery.isPending ? <SkeletonRows n={2} /> : usersQuery.isError ? (
          <p className="text-[12px] text-danger">{(usersQuery.error as Error).message}</p>
        ) : (usersQuery.data ?? []).length ? (
          <div className="divide-y divide-line">
            {(usersQuery.data ?? []).map((user: any) => (
              <div key={user.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div><div className="font-mono text-[11px]">{user.name}</div><div className="text-[10px] text-faint">MongoDB user scoped to {database.database}</div></div>
                <div className="flex items-center gap-2">
                  <Select value={user.level} disabled={!canWrite || update.isPending} onChange={(event) => update.mutate({ id: user.id, level: event.target.value })}>
                    <option value="read">Read only</option><option value="readwrite">Read/write</option><option value="all">Database owner</option>
                  </Select>
                  <Button variant="outline" disabled={!canReadSecrets || revealUser.isPending} onClick={() => revealUser.mutate(user.id)}>Connect</Button>
                  <Button variant="outline" disabled={!canWrite || rotate.isPending} onClick={() => rotate.mutate(user.id)}>Rotate</Button>
                  <Confirm title={`Delete user ${user.name}?`} desc="This revokes this MongoDB account's access to the database." confirmLabel="Delete user" destructive onConfirm={() => remove.mutate(user.id)} trigger={<Button variant="ghost" aria-label={`Delete ${user.name}`} disabled={!canWrite || remove.isPending}><Trash2 className="h-3.5 w-3.5" /></Button>} />
                </div>
              </div>
            ))}
          </div>
        ) : <Empty title="No additional users" hint="Create a separate database-scoped account for each application or person." />}
        {(update.isError || remove.isError || rotate.isError || revealUser.isError || revealOwner.isError || rotateOwner.isError) && <p className="mt-3 text-[11px] text-danger">{((update.error ?? remove.error ?? rotate.error ?? revealUser.error ?? revealOwner.error ?? rotateOwner.error) as Error).message}</p>}
      </Card>
      {credentials && <MongoConnectionCard connection={credentials} onClose={() => setCredentials(undefined)} />}
    </div>
  );
}
