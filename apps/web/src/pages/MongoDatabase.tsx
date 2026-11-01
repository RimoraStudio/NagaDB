import { useEffect, useState, type FormEvent } from "react";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, RefreshCw } from "lucide-react";
import { mongoCreateCollectionSchema } from "@nagadb/shared";
import { get, post } from "../api";
import { Badge, Button, Card, EngineLogo, Field, Input, StatusDot } from "../components/ui";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCan } from "../perm";
import { toast } from "sonner";
import { MongoBranches } from "./mongo/MongoBranches";
import { MongoDocuments } from "./mongo/MongoDocuments";
import { MongoIndexes } from "./mongo/MongoIndexes";
import { MongoOverview } from "./mongo/MongoOverview";
import { MongoRoles } from "./mongo/MongoRoles";
import type { MongoCollection, MongoDatabase } from "./mongo/types";

export function MongoDatabasePage({ database }: { database: MongoDatabase }) {
  const { key } = useParams({ from: "/dashboard/databases/$key" });
  const { tab, collection: collectionName } = useSearch({ from: "/dashboard/databases/$key" }) as { tab: string; collection?: string };
  const navigate = useNavigate({ from: "/dashboard/databases/$key" });
  const canWrite = useCan("databases:write", { serverId: database.serverId, dbKey: key });
  const canReadSecrets = useCan("secrets:read", { serverId: database.serverId, dbKey: key });
  const canWriteDatabase = canWrite && !database.readOnly && database.status === "active";
  const queryClient = useQueryClient();
  const [createCollectionOpen, setCreateCollectionOpen] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState("");
  const collectionsQuery = useQuery({
    queryKey: ["mongo-collections", key],
    queryFn: () => get<MongoCollection[]>(`/v1/databases/${encodeURIComponent(key)}/mongo/collections`),
    enabled: database.status === "active",
  });
  const collections = collectionsQuery.data ?? [];
  const newCollectionInput = mongoCreateCollectionSchema.safeParse({ name: newCollectionName });
  const createCollection = useMutation({
    mutationFn: (name: string) => post(`/v1/databases/${encodeURIComponent(key)}/mongo/collections`, { name }),
    onSuccess: () => {
      setCreateCollectionOpen(false);
      setNewCollectionName("");
      void queryClient.invalidateQueries({ queryKey: ["mongo-collections", key] });
      void queryClient.invalidateQueries({ queryKey: ["mongo-database-stats", key] });
      toast.success("MongoDB collection created");
    },
    onError: (error: Error) => toast.error("Collection creation failed", { description: error.message }),
  });

  useEffect(() => {
    if ((tab !== "documents" && tab !== "indexes") || !collections.length) return;
    if (collectionName && collections.some((collection) => collection.name === collectionName)) return;
    navigate({ to: "/dashboard/databases/$key", params: { key }, search: { tab, collection: collections[0].name } });
  }, [collectionName, collections, key, navigate, tab]);

  const openDocuments = (name: string) => {
    navigate({ to: "/dashboard/databases/$key", params: { key }, search: { tab: "documents", collection: name } });
  };
  const changeCollection = (name: string, nextTab: "documents" | "indexes") => {
    navigate({ to: "/dashboard/databases/$key", params: { key }, search: { tab: nextTab, collection: name } });
  };
  const submitCreateCollection = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (newCollectionInput.success && canWriteDatabase) createCollection.mutate(newCollectionInput.data.name);
  };
  const page = database.status !== "active" ? (
    <Card className="p-5">
      <h2 className="text-[13px] font-semibold">Database unavailable</h2>
      <p className="mt-1 text-[11px] text-muted">MongoDB collection and document management is available when this database is active.</p>
    </Card>
  ) : tab === "documents" ? (
    <MongoDocuments
      key={`${database.key}:${collectionName}`}
      database={database}
      collections={collections}
      collectionName={collectionName ?? ""}
      onCollectionChange={(name) => changeCollection(name, "documents")}
      onCreateCollection={() => { setNewCollectionName(""); setCreateCollectionOpen(true); }}
      canWrite={canWriteDatabase}
    />
  ) : tab === "indexes" ? (
    <MongoIndexes
      database={database}
      collections={collections}
      collectionName={collectionName ?? ""}
      onCollectionChange={(name) => changeCollection(name, "indexes")}
      canWrite={canWriteDatabase}
    />
  ) : tab === "branches" ? (
    <MongoBranches database={database} canWrite={canWriteDatabase} />
  ) : tab === "roles" ? (
    <MongoRoles database={database} canWrite={canWriteDatabase} canReadSecrets={canReadSecrets} />
  ) : (
    <MongoOverview
      database={database}
      collections={collections}
      collectionsPending={collectionsQuery.isPending}
      collectionsError={collectionsQuery.error as Error | undefined}
      canWrite={canWriteDatabase}
      canReadSecrets={canReadSecrets}
      onCreateCollection={() => { setNewCollectionName(""); setCreateCollectionOpen(true); }}
      onRefreshCollections={() => void collectionsQuery.refetch()}
      onOpenDocuments={openDocuments}
    />
  );

  return (
    <div className="space-y-4">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="relative flex h-7 w-7 shrink-0 self-center">
            <EngineLogo engine="mongodb" className="h-7 w-7 shrink-0" />
            <span className="absolute -bottom-0.5 -right-0.5 flex [&_.status-dot]:h-2 [&_.status-dot]:w-2 [&_.status-dot]:ring-1 [&_.status-dot]:ring-panel">
              <StatusDot status={database.status === "active" ? "ok" : database.status === "failed" ? "bad" : "unknown"} live={database.status === "active"} />
            </span>
          </span>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-semibold tracking-tight">{database.key}</h1>
              <Badge tone={database.status === "active" ? "ok" : database.status === "failed" ? "bad" : "warn"}>{database.status}</Badge>
              {database.readOnly && <Badge tone="neutral">read only</Badge>}
            </div>
            <p className="mt-0.5 font-mono text-[11px] text-muted">{database.serverName ?? "MongoDB server"} · {database.database}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {tab !== "overview" && tab !== "documents" && database.status === "active" && (
            <Button onClick={() => { setNewCollectionName(""); setCreateCollectionOpen(true); }} disabled={!canWriteDatabase}>
              <Plus className="h-3.5 w-3.5" /> New collection
            </Button>
          )}
          <Button variant="outline" onClick={() => void collectionsQuery.refetch()} disabled={collectionsQuery.isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${collectionsQuery.isFetching ? "animate-spin" : ""}`} /> Refresh
          </Button>
        </div>
      </div>
      {page}
      <Dialog open={createCollectionOpen} onOpenChange={(open) => !open && !createCollection.isPending && setCreateCollectionOpen(false)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>Create collection</DialogTitle></DialogHeader>
          <form className="space-y-4" onSubmit={submitCreateCollection}>
            <Field
              label="Collection name"
              hint={newCollectionName && !newCollectionInput.success ? newCollectionInput.error.issues[0]?.message : "MongoDB creates a regular collection; add indexes separately."}
              hintError={!!newCollectionName && !newCollectionInput.success}
            >
              <Input autoFocus value={newCollectionName} onChange={(event) => setNewCollectionName(event.target.value)} maxLength={120} placeholder="events" disabled={createCollection.isPending} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setCreateCollectionOpen(false)} disabled={createCollection.isPending}>Cancel</Button>
              <Button type="submit" disabled={!newCollectionInput.success || !canWriteDatabase || createCollection.isPending}>
                {createCollection.isPending ? "Creating…" : "Create collection"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
