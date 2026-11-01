import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, RefreshCw, Trash2, X } from "lucide-react";
import { mongoCreateIndexSchema } from "@nagadb/shared";
import { del, get, post } from "../../api";
import { Badge, Button, Card, Confirm, Empty, Field, Input, Select, SkeletonRows } from "../../components/ui";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import type { MongoCollection, MongoCollectionStats, MongoDatabase, MongoIndex } from "./types";
import { formatBytes } from "./utils";

type IndexFieldDraft = { field: string; direction: "asc" | "desc" };

export function MongoIndexes({
  database,
  collections,
  collectionName,
  onCollectionChange,
  canWrite,
}: {
  database: MongoDatabase;
  collections: MongoCollection[];
  collectionName: string;
  onCollectionChange: (name: string) => void;
  canWrite: boolean;
}) {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [indexName, setIndexName] = useState("");
  const [fields, setFields] = useState<IndexFieldDraft[]>([{ field: "", direction: "asc" }]);
  const [unique, setUnique] = useState(false);
  const [sparse, setSparse] = useState(false);
  const [validationMessage, setValidationMessage] = useState("");
  const selectedCollection = collections.find((collection) => collection.name === collectionName);
  const writable = canWrite && !database.readOnly && selectedCollection?.type !== "view";

  const indexesQuery = useQuery({
    queryKey: ["mongo-indexes", database.key, collectionName],
    queryFn: () => get<MongoIndex[]>(`/v1/databases/${encodeURIComponent(database.key)}/mongo/indexes?collection=${encodeURIComponent(collectionName)}`),
    enabled: !!collectionName,
  });
  const statsQuery = useQuery({
    queryKey: ["mongo-collection-stats", database.key, collectionName],
    queryFn: () => get<MongoCollectionStats>(`/v1/databases/${encodeURIComponent(database.key)}/mongo/collection-stats?collection=${encodeURIComponent(collectionName)}`),
    enabled: !!collectionName && selectedCollection?.type !== "view",
  });
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["mongo-indexes", database.key, collectionName] });
    void queryClient.invalidateQueries({ queryKey: ["mongo-database-stats", database.key] });
    void queryClient.invalidateQueries({ queryKey: ["mongo-collection-stats", database.key, collectionName] });
  };
  const closeDialog = () => {
    setDialogOpen(false);
    setIndexName("");
    setFields([{ field: "", direction: "asc" }]);
    setUnique(false);
    setSparse(false);
    setValidationMessage("");
  };
  const create = useMutation({
    mutationFn: (input: ReturnType<typeof mongoCreateIndexSchema.parse>) => post(`/v1/databases/${encodeURIComponent(database.key)}/mongo/indexes`, input),
    onSuccess: () => {
      closeDialog();
      invalidate();
      toast.success("MongoDB index created");
    },
    onError: (error: Error) => toast.error("Index creation failed", { description: error.message }),
  });
  const remove = useMutation({
    mutationFn: (name: string) => {
      const params = new URLSearchParams({ collection: collectionName, name });
      return del(`/v1/databases/${encodeURIComponent(database.key)}/mongo/indexes?${params}`);
    },
    onSuccess: (_result, name) => {
      invalidate();
      toast.success(`Index ${name} dropped`);
    },
    onError: (error: Error) => toast.error("Index removal failed", { description: error.message }),
  });
  const indexInput = mongoCreateIndexSchema.safeParse({
    collection: collectionName,
    keys: fields,
    ...(indexName.trim() ? { name: indexName.trim() } : {}),
    unique,
    sparse,
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!indexInput.success || !writable) {
      setValidationMessage(indexInput.success ? "This collection is read-only." : indexInput.error.issues[0]?.message ?? "Check the index fields.");
      return;
    }
    setValidationMessage("");
    create.mutate(indexInput.data);
  };

  const stats = statsQuery.data;
  const indexes = indexesQuery.data ?? [];

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-60 flex-1">
            <Field label="Collection" hint="Indexes are managed per collection.">
              <Select value={collectionName} onChange={(event) => onCollectionChange(event.target.value)} disabled={!collections.length}>
                {collections.map((collection) => <option key={collection.name} value={collection.name}>{collection.name}{collection.type === "view" ? " · view" : ""}</option>)}
              </Select>
            </Field>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => { void indexesQuery.refetch(); void statsQuery.refetch(); }} disabled={!collectionName || indexesQuery.isFetching || statsQuery.isFetching} aria-label="Refresh indexes and collection statistics">
              <RefreshCw className={`h-3.5 w-3.5 ${indexesQuery.isFetching || statsQuery.isFetching ? "animate-spin" : ""}`} /> Refresh
            </Button>
            <Button onClick={() => setDialogOpen(true)} disabled={!writable} title={!canWrite ? "Requires databases:write" : selectedCollection?.type === "view" ? "Views cannot have indexes" : undefined}>
              <Plus className="h-3.5 w-3.5" /> Create index
            </Button>
          </div>
        </div>
      </Card>

      {selectedCollection?.type === "view" ? (
        <Empty title="Views do not have indexes" hint="Select a regular collection to inspect and manage indexes." />
      ) : !collectionName ? (
        <Empty title="No collections available" hint="Create a collection before managing indexes." />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Metric label="Documents" value={stats ? stats.documentCount.toLocaleString() : "—"} pending={statsQuery.isPending} />
            <Metric label="Data size" value={stats ? formatBytes(stats.dataSizeBytes) : "—"} pending={statsQuery.isPending} />
            <Metric label="Storage size" value={stats ? formatBytes(stats.storageSizeBytes) : "—"} pending={statsQuery.isPending} />
            <Metric label="Index footprint" value={stats ? `${formatBytes(stats.indexSizeBytes)} · ${stats.indexCount}` : "—"} pending={statsQuery.isPending} />
          </div>
          {statsQuery.isError && <InlineError message={(statsQuery.error as Error).message} onRetry={() => void statsQuery.refetch()} />}

          <Card className="p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-[13px] font-semibold">Indexes</h2>
                <p className="mt-1 text-[11px] text-muted">Index keys follow their listed order; the built-in <code className="font-mono text-accent">_id_</code> index is protected.</p>
              </div>
              <Badge tone="neutral">{indexes.length} indexes</Badge>
            </div>
            {indexesQuery.isPending ? <SkeletonRows n={3} /> : indexesQuery.isError ? (
              <InlineError message={(indexesQuery.error as Error).message} onRetry={() => void indexesQuery.refetch()} />
            ) : indexes.length ? (
              <div className="divide-y divide-line rounded-md border border-line">
                {indexes.map((index) => (
                  <div key={index.name} className="flex flex-wrap items-center justify-between gap-3 px-3 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[12px] font-medium text-text">{index.name}</span>
                        {index.unique && <Badge tone="ok">unique</Badge>}
                        {index.sparse && <Badge tone="neutral">sparse</Badge>}
                        {index.expireAfterSeconds != null && <Badge tone="warn">TTL · {index.expireAfterSeconds}s</Badge>}
                      </div>
                      <code className="mt-1 block break-all font-mono text-[10px] text-muted">{Object.entries(index.key).map(([field, direction]) => `${field}: ${direction}`).join(" · ")}</code>
                    </div>
                    {index.name !== "_id_" && (
                      <Confirm
                        title={`Drop index ${index.name}?`}
                        desc={`Queries may become slower after removing this index from ${collectionName}. Documents are not changed.`}
                        confirmLabel={remove.isPending ? "Dropping…" : "Drop index"}
                        destructive
                        onConfirm={() => remove.mutate(index.name)}
                        trigger={<Button variant="ghost" aria-label={`Drop index ${index.name}`} className="hover:text-danger" disabled={!writable || remove.isPending}><Trash2 className="h-3.5 w-3.5" /></Button>}
                      />
                    )}
                  </div>
                ))}
              </div>
            ) : <Empty title="No indexes returned" hint="MongoDB normally creates an _id index when the collection is created." />}
          </Card>
        </>
      )}

      <Dialog open={dialogOpen} onOpenChange={(open) => !open && closeDialog()}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Create index on {collectionName}</DialogTitle>
          </DialogHeader>
          <form className="space-y-4" onSubmit={submit}>
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <div>
                  <div className="text-[12px] font-medium text-text">Index fields</div>
                  <p className="mt-0.5 text-[10px] text-muted">Order matters for compound indexes.</p>
                </div>
                <Button type="button" variant="outline" onClick={() => setFields((current) => current.length < 16 ? [...current, { field: "", direction: "asc" }] : current)} disabled={fields.length >= 16}>
                  <Plus className="h-3.5 w-3.5" /> Add field
                </Button>
              </div>
              <div className="space-y-2">
                {fields.map((field, index) => (
                  <div key={index} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_130px_40px]">
                    <Input value={field.field} onChange={(event) => setFields((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, field: event.target.value } : item))} placeholder="field.path" aria-label={`Index field ${index + 1}`} maxLength={200} />
                    <Select value={field.direction} onChange={(event) => setFields((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, direction: event.target.value as IndexFieldDraft["direction"] } : item))} aria-label={`Direction for index field ${index + 1}`}>
                      <option value="asc">Ascending</option><option value="desc">Descending</option>
                    </Select>
                    <Button type="button" variant="ghost" aria-label={`Remove index field ${index + 1}`} onClick={() => setFields((current) => current.length > 1 ? current.filter((_, itemIndex) => itemIndex !== index) : current)} disabled={fields.length === 1}><X className="h-3.5 w-3.5" /></Button>
                  </div>
                ))}
              </div>
            </div>
            <Field label="Index name" hint="Optional. MongoDB generates a name when left blank.">
              <Input value={indexName} onChange={(event) => setIndexName(event.target.value)} placeholder="email_1" maxLength={120} />
            </Field>
            <div className="flex flex-wrap gap-5">
              <label className="flex items-center gap-2 text-[12px] text-muted"><input type="checkbox" checked={unique} onChange={(event) => setUnique(event.target.checked)} /> Unique</label>
              <label className="flex items-center gap-2 text-[12px] text-muted"><input type="checkbox" checked={sparse} onChange={(event) => setSparse(event.target.checked)} /> Sparse</label>
            </div>
            {validationMessage && <p className="text-[11px] text-danger">{validationMessage}</p>}
            {!indexInput.success && fields.some((field) => field.field) && <p className="text-[11px] text-danger">{indexInput.error.issues[0]?.message}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={closeDialog} disabled={create.isPending}>Cancel</Button>
              <Button type="submit" disabled={!indexInput.success || !writable || create.isPending}>{create.isPending ? "Creating…" : "Create index"}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Metric({ label, value, pending }: { label: string; value: string; pending: boolean }) {
  return (
    <Card className="p-4">
      <div className="text-[10px] uppercase tracking-wide text-faint">{label}</div>
      {pending ? <div className="mt-2 h-5 w-20 animate-pulse rounded bg-surface3" /> : <div className="mt-1 font-mono text-[16px] tabular-nums text-text">{value}</div>}
    </Card>
  );
}

function InlineError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger/20 bg-danger/5 px-3 py-2 text-[11px] text-danger">
      <span>{message}</span>
      <Button variant="outline" onClick={onRetry}>Retry</Button>
    </div>
  );
}
