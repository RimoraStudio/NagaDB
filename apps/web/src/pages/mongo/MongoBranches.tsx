import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GitBranch, Plus, Trash2 } from "lucide-react";
import { del, get, post } from "../../api";
import { Button, Card, Confirm, Empty, Field, Input, SkeletonRows } from "../../components/ui";
import { toast } from "sonner";
import { MongoConnectionCard } from "./MongoConnection";
import type { MongoConnection, MongoDatabase } from "./types";

export function MongoBranches({ database, canWrite }: { database: MongoDatabase; canWrite: boolean }) {
  const queryClient = useQueryClient();
  const [branchKey, setBranchKey] = useState("");
  const [credentials, setCredentials] = useState<MongoConnection>();
  const branchesQuery = useQuery({
    queryKey: ["branches", database.key],
    queryFn: () => get(`/v1/databases/${encodeURIComponent(database.key)}/branches`),
  });
  const branches = (branchesQuery.data ?? []) as any[];
  const invalidateBranches = () => {
    void queryClient.invalidateQueries({ queryKey: ["branches"] });
    void queryClient.invalidateQueries({ queryKey: ["databases"] });
  };
  const create = useMutation({
    mutationFn: () => post(`/v1/databases/${encodeURIComponent(database.key)}/branch`, { key: branchKey, mode: "full" }),
    onSuccess: (result) => {
      setCredentials(result);
      setBranchKey("");
      invalidateBranches();
      toast.success("MongoDB branch created");
    },
    onError: (error: Error) => toast.error("Branch creation failed", { description: error.message }),
  });
  const remove = useMutation({
    mutationFn: (key: string) => del(`/v1/databases/${encodeURIComponent(key)}`),
    onSuccess: () => {
      invalidateBranches();
      toast.success("MongoDB branch deleted");
    },
  });
  const reset = useMutation({
    mutationFn: (key: string) => post(`/v1/databases/${encodeURIComponent(key)}/reset`),
    onSuccess: () => {
      invalidateBranches();
      toast.success("MongoDB branch reset");
    },
  });
  const validKey = /^[a-z][a-z0-9_-]{1,30}$/.test(branchKey);

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <div className="mb-3 flex items-center gap-2">
          <GitBranch className="h-4 w-4 text-accent" />
          <div>
            <h2 className="text-[13px] font-semibold">MongoDB branches</h2>
            <p className="mt-0.5 text-[11px] text-muted">An independent logical copy of collections, documents, and supported indexes.</p>
          </div>
        </div>
        <p className="mb-4 text-[11px] leading-5 text-faint">Copies are made while the source is live, so concurrent writes may not form a point-in-time snapshot. Views and special collections (capped, time-series, or clustered) are rejected rather than silently omitted.</p>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); if (validKey && canWrite) create.mutate(); }}>
          <Field label="Branch key" hint={branchKey && !validKey ? "2–31 lowercase letters, numbers, - or _; must start with a letter" : undefined} hintError={!!branchKey && !validKey}>
            <Input value={branchKey} onChange={(event) => setBranchKey(event.target.value.toLowerCase())} placeholder="staging" pattern="[a-z][a-z0-9_-]{1,30}" disabled={!canWrite || create.isPending} />
          </Field>
          <Button disabled={!canWrite || !validKey || create.isPending}><Plus className="h-3.5 w-3.5" />{create.isPending ? "Copying…" : "Create full-copy branch"}</Button>
        </form>
      </Card>
      <Card className="p-5">
        <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-faint">Branch family</div>
        {branchesQuery.isPending ? <SkeletonRows n={3} /> : branchesQuery.isError ? (
          <p className="text-[12px] text-danger">{(branchesQuery.error as Error).message}</p>
        ) : branches.length ? (
          <div className="divide-y divide-line">
            {branches.map((branch) => (
              <div key={branch.key} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <Link to="/dashboard/databases/$key" params={{ key: branch.key }} search={{ tab: "overview" }} className="font-mono text-[12px] text-text hover:text-accent">{branch.key}</Link>
                  <div className="mt-0.5 text-[10px] text-faint">from {branch.parentKey} · {branch.status}</div>
                </div>
                <div className="flex items-center gap-2">
                  <Confirm title={`Reset ${branch.key} from its parent?`} desc="This replaces the branch data with a fresh logical copy. Current branch writes will be lost." confirmLabel="Reset branch" destructive onConfirm={() => reset.mutate(branch.key)} trigger={<Button variant="outline" disabled={!canWrite || reset.isPending}>Reset</Button>} />
                  <Confirm title={`Delete branch ${branch.key}?`} desc="This permanently deletes the branch database and its managed users. The parent database is not changed." confirmLabel="Delete branch" destructive onConfirm={() => remove.mutate(branch.key)} trigger={<Button variant="ghost" aria-label={`Delete ${branch.key}`} disabled={!canWrite || remove.isPending}><Trash2 className="h-3.5 w-3.5" /></Button>} />
                </div>
              </div>
            ))}
          </div>
        ) : <Empty icon={<GitBranch className="h-5 w-5" />} title="No branches yet" hint="Create a full logical copy to isolate a workload or test changes." />}
        {(remove.isError || reset.isError) && <p className="mt-3 text-[11px] text-danger">{((remove.error ?? reset.error) as Error).message}</p>}
      </Card>
      {credentials && <MongoConnectionCard connection={credentials} onClose={() => setCredentials(undefined)} />}
    </div>
  );
}
