import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Braces, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { mongoRenameCollectionSchema } from "@nagadb/shared";
import { del, patch } from "../../api";
import { Badge, Button, Card, Confirm, Empty, Field, Input, SkeletonRows } from "../../components/ui";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import type { MongoCollection, MongoDatabase } from "./types";

type CollectionDialog = { collection: MongoCollection } | null;

export function MongoCollections({
  database,
  collections,
  isPending,
  error,
  canWrite,
  onCreateCollection,
  onRefresh,
  onOpenDocuments,
}: {
  database: MongoDatabase;
  collections: MongoCollection[];
  isPending: boolean;
  error?: Error;
  canWrite: boolean;
  onCreateCollection: () => void;
  onRefresh: () => void;
  onOpenDocuments: (collection: string) => void;
}) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<CollectionDialog>(null);
  const [name, setName] = useState("");
  const needle = search.trim().toLowerCase();
  const visibleCollections = useMemo(
    () => needle ? collections.filter((collection) => collection.name.toLowerCase().includes(needle)) : collections,
    [collections, needle],
  );
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["mongo-collections", database.key] });
    void queryClient.invalidateQueries({ queryKey: ["mongo-database-stats", database.key] });
    void queryClient.invalidateQueries({ queryKey: ["mongo-collection-stats", database.key] });
    void queryClient.invalidateQueries({ queryKey: ["mongo-indexes", database.key] });
  };
  const closeDialog = () => {
    setDialog(null);
    setName("");
  };
  const rename = useMutation({
    mutationFn: ({ current, next }: { current: string; next: string }) =>
      patch(`/v1/databases/${encodeURIComponent(database.key)}/mongo/collections/${encodeURIComponent(current)}`, { name: next }),
    onSuccess: () => {
      closeDialog();
      invalidate();
      toast.success("MongoDB collection renamed");
    },
    onError: (mutationError: Error) => toast.error("Collection rename failed", { description: mutationError.message }),
  });
  const drop = useMutation({
    mutationFn: (collectionName: string) => del(`/v1/databases/${encodeURIComponent(database.key)}/mongo/collections/${encodeURIComponent(collectionName)}`),
    onSuccess: (_result, collectionName) => {
      invalidate();
      toast.success(`Collection ${collectionName} dropped`);
    },
    onError: (mutationError: Error) => toast.error("Collection drop failed", { description: mutationError.message }),
  });
  const validation = mongoRenameCollectionSchema.safeParse({ name });
  const validationMessage = name && validation && !validation.success ? validation.error.issues[0]?.message : undefined;
  const dialogBusy = rename.isPending;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!validation.success || !canWrite || !dialog) return;
    rename.mutate({ current: dialog.collection.name, next: validation.data.name });
  };

  return (
    <>
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[13px] font-semibold">Collections</h2>
            <p className="mt-1 text-[11px] text-muted">Create and organize collections in <code className="font-mono text-accent">{database.database}</code>.</p>
          </div>
          <div className="flex items-center gap-2">
            <Badge tone="neutral">{collections.length} total</Badge>
            <Button onClick={onCreateCollection} disabled={!canWrite} title={!canWrite ? "Requires databases:write on a writable server" : undefined}>
              <Plus className="h-3.5 w-3.5" /> New collection
            </Button>
          </div>
        </div>

        <label className="relative mb-3 block">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Filter collections…" aria-label="Search MongoDB collections" className="pl-8" />
        </label>

        {isPending ? <SkeletonRows n={4} /> : error ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger/20 bg-danger/5 px-3 py-3 text-[12px] text-danger">
            <span>{error.message}</span>
            <Button variant="outline" onClick={onRefresh}>Retry</Button>
          </div>
        ) : collections.length === 0 ? (
          <Empty icon={<Braces className="h-5 w-5" />} title="No collections yet" hint="Create a collection to start storing documents in this MongoDB database." />
        ) : visibleCollections.length === 0 ? (
          <p className="rounded-md border border-dashed border-line px-3 py-5 text-center text-[11px] text-muted">No collections match “{search}”.</p>
        ) : (
          <div className="divide-y divide-line rounded-md border border-line">
            {visibleCollections.map((collection) => {
              const readOnly = !canWrite || collection.type === "view";
              return (
                <div key={collection.name} className="flex min-w-0 items-center gap-3 px-3 py-2.5 hover:bg-surface2/60">
                  <button type="button" onClick={() => onOpenDocuments(collection.name)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                    <Braces className="h-4 w-4 shrink-0 text-faint" />
                    <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-text">{collection.name}</span>
                    <Badge tone={collection.type === "view" ? "warn" : "neutral"}>{collection.type === "view" ? "view · read only" : collection.type}</Badge>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      variant="ghost"
                      aria-label={`Rename ${collection.name}`}
                      title={collection.type === "view" ? "Views cannot be renamed here" : "Rename collection"}
                      disabled={readOnly}
                      onClick={() => { setName(collection.name); setDialog({ collection }); }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Confirm
                      title={`Drop collection ${collection.name}?`}
                      desc="This permanently removes the collection, its documents, and its indexes. This cannot be undone."
                      confirmLabel={drop.isPending ? "Dropping…" : "Drop collection"}
                      destructive
                      onConfirm={() => drop.mutate(collection.name)}
                      trigger={<Button variant="ghost" aria-label={`Drop ${collection.name}`} title="Drop collection" className="hover:text-danger" disabled={readOnly || drop.isPending}><Trash2 className="h-3.5 w-3.5" /></Button>}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <Dialog open={!!dialog} onOpenChange={(open) => !open && closeDialog()}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Rename collection</DialogTitle>
          </DialogHeader>
          <form className="space-y-4" onSubmit={submit}>
            <Field
              label="Collection name"
              hint={validationMessage ?? "MongoDB creates a regular collection; add indexes separately."}
              hintError={!!validationMessage}
            >
              <Input autoFocus value={name} onChange={(event) => setName(event.target.value)} maxLength={120} placeholder="events" disabled={dialogBusy} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={closeDialog} disabled={dialogBusy}>Cancel</Button>
              <Button type="submit" disabled={!validation.success || !canWrite || dialogBusy}>
                {dialogBusy ? "Saving…" : "Rename collection"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
