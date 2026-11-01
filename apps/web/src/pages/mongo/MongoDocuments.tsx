import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Braces, ChevronLeft, ChevronRight, Copy, FilePlus2, Maximize2, Minimize2, Plus, RefreshCw, Save, Search, Trash2 } from "lucide-react";
import { del, get, patch, post } from "../../api";
import { Badge, Button, Card, Confirm, Empty, Input, SkeletonRows } from "../../components/ui";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import type { MongoCollection, MongoDatabase, MongoDocument } from "./types";
import { copyText, formatJson, prettyDocument } from "./utils";

const PAGE_SIZE = 25;
const EMPTY_DOCUMENT = "{\n  \n}";
const textareaClass = "min-h-56 w-full resize-y rounded-md border border-border bg-[#090b0c] px-3 py-2.5 font-mono text-[11px] leading-5 text-text outline-none transition-colors placeholder:text-faint focus:border-accent/50 focus:ring-2 focus:ring-accent/10";

export function MongoDocuments({
  database,
  collections,
  collectionName,
  onCollectionChange,
  onCreateCollection,
  canWrite,
}: {
  database: MongoDatabase;
  collections: MongoCollection[];
  collectionName: string;
  onCollectionChange: (name: string) => void;
  onCreateCollection: () => void;
  canWrite: boolean;
}) {
  const queryClient = useQueryClient();
  const [collectionSearch, setCollectionSearch] = useState("");
  const [filterDraft, setFilterDraft] = useState("");
  const [filter, setFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const [editingId, setEditingId] = useState<string>();
  const [expandedDocumentId, setExpandedDocumentId] = useState<string>();
  const [editDraft, setEditDraft] = useState("");
  const [newDocumentOpen, setNewDocumentOpen] = useState(false);
  const [newDocument, setNewDocument] = useState(EMPTY_DOCUMENT);
  const selectedCollection = collections.find((collection) => collection.name === collectionName);
  const editable = canWrite && !database.readOnly && selectedCollection?.type !== "view";
  const visibleCollections = collections.filter((collection) => collection.name.toLowerCase().includes(collectionSearch.trim().toLowerCase()));

  useEffect(() => {
    setFilterDraft("");
    setFilter("");
    setOffset(0);
    setEditingId(undefined);
    setExpandedDocumentId(undefined);
    setEditDraft("");
  }, [collectionName]);

  useEffect(() => {
    setNewDocumentOpen(false);
    setNewDocument(EMPTY_DOCUMENT);
  }, [database.key]);

  const documentsQuery = useQuery({
    queryKey: ["mongo-documents", database.key, collectionName, offset, filter],
    queryFn: () => {
      const params = new URLSearchParams({ collection: collectionName, limit: String(PAGE_SIZE), offset: String(offset) });
      if (filter) params.set("filter", filter);
      return get(`/v1/databases/${encodeURIComponent(database.key)}/mongo/documents?${params}`);
    },
    enabled: !!collectionName && !!selectedCollection,
  });
  const documents = (documentsQuery.data?.documents ?? []) as MongoDocument[];
  const invalidateDocuments = () => {
    void queryClient.invalidateQueries({ queryKey: ["mongo-documents", database.key, collectionName] });
    void queryClient.invalidateQueries({ queryKey: ["mongo-collections", database.key] });
    void queryClient.invalidateQueries({ queryKey: ["mongo-database-stats", database.key] });
    void queryClient.invalidateQueries({ queryKey: ["mongo-collection-stats", database.key, collectionName] });
  };
  const insert = useMutation({
    mutationFn: () => post(`/v1/databases/${encodeURIComponent(database.key)}/mongo/documents`, { collection: collectionName, document: newDocument }),
    onSuccess: () => {
      setNewDocumentOpen(false);
      setNewDocument(EMPTY_DOCUMENT);
      setOffset(0);
      invalidateDocuments();
      toast.success("MongoDB document inserted");
    },
    onError: (error: Error) => toast.error("Document insert failed", { description: error.message }),
  });
  const replace = useMutation({
    mutationFn: ({ id, document }: { id: string; document: string }) =>
      patch(`/v1/databases/${encodeURIComponent(database.key)}/mongo/documents`, { collection: collectionName, id, document }),
    onSuccess: () => {
      setEditingId(undefined);
      setExpandedDocumentId(undefined);
      setEditDraft("");
      invalidateDocuments();
      toast.success("MongoDB document saved");
    },
    onError: (error: Error) => toast.error("Document update failed", { description: error.message }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => del(`/v1/databases/${encodeURIComponent(database.key)}/mongo/documents`, { collection: collectionName, id }),
    onSuccess: () => {
      invalidateDocuments();
      toast.success("MongoDB document deleted");
    },
    onError: (error: Error) => toast.error("Document delete failed", { description: error.message }),
  });

  const applyFilter = () => {
    setOffset(0);
    setFilter(filterDraft.trim());
  };
  const startEdit = (document: MongoDocument) => {
    setEditingId(document.id);
    setEditDraft(prettyDocument(document.document));
  };
  const formatDraft = (value: string, setValue: (next: string) => void) => {
    const formatted = formatJson(value);
    if (formatted) setValue(formatted);
  };
  const submitInsert = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (editable && !insert.isPending) insert.mutate();
  };

  return (
    <div className="grid min-w-0 gap-4 xl:grid-cols-[230px_minmax(0,1fr)]">
      <Card className="h-fit p-3">
        <div className="mb-2 flex items-center justify-between gap-2 px-2 py-1">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-faint">Collections · {collections.length}</div>
          <Button
            variant="outline"
            className="h-7 px-2 text-[10px]"
            onClick={onCreateCollection}
            disabled={!canWrite || database.readOnly || database.status !== "active"}
            title={!canWrite ? "Requires databases:write" : "Create a MongoDB collection"}
            aria-label="Create MongoDB collection"
          >
            <Plus className="h-3 w-3" /> New
          </Button>
        </div>
        <label className="relative mb-2 block">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
          <Input value={collectionSearch} onChange={(event) => setCollectionSearch(event.target.value)} placeholder="Search…" aria-label="Search MongoDB collections" className="pl-8 text-[11px]" />
        </label>
        {visibleCollections.length ? (
          <div className="space-y-0.5">
            {visibleCollections.map((collection) => (
              <button
                key={collection.name}
                type="button"
                onClick={() => onCollectionChange(collection.name)}
                className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[12px] transition-colors ${collectionName === collection.name ? "bg-accent/10 text-accent" : "text-muted hover:bg-surface2 hover:text-text"}`}
              >
                <span className="min-w-0 truncate font-mono">{collection.name}</span>
                {collection.type === "view" && <Badge tone="warn">view</Badge>}
              </button>
            ))}
          </div>
        ) : <p className="px-2 py-3 text-[11px] text-muted">{collections.length ? "No matching collections." : "No readable collections."}</p>}
      </Card>

      <div className="min-w-0 space-y-3">
        <Card className="p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[9.5px] font-medium uppercase tracking-wider text-faint">Collection</div>
              <h2 className="mt-0.5 truncate font-mono text-[14px] font-semibold">{collectionName || "Select a collection"}</h2>
              {selectedCollection && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <Badge tone={selectedCollection.type === "view" ? "warn" : "neutral"}>{selectedCollection.type === "view" ? "view · read only" : "collection"}</Badge>
                  {!!selectedCollection.options?.capped && <Badge tone="neutral">capped</Badge>}
                  {!!selectedCollection.options?.timeseries && <Badge tone="neutral">time series</Badge>}
                  {!!selectedCollection.options?.clusteredIndex && <Badge tone="neutral">clustered index</Badge>}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2">
              {editable && collectionName && <Button onClick={() => setNewDocumentOpen(true)}><FilePlus2 className="h-3.5 w-3.5" /> New document</Button>}
              <Button variant="outline" onClick={() => void documentsQuery.refetch()} disabled={!collectionName || documentsQuery.isFetching} aria-label="Refresh documents">
                <RefreshCw className={`h-3.5 w-3.5 ${documentsQuery.isFetching ? "animate-spin" : ""}`} />
              </Button>
            </div>
          </div>
          <div className="mt-3 grid gap-2 md:grid-cols-[minmax(0,1fr)_auto]">
            <textarea
              value={filterDraft}
              onChange={(event) => setFilterDraft(event.target.value)}
              placeholder={'Exact-match JSON filter, e.g. {"status":"active"}'}
              aria-label="MongoDB exact-match filter"
              className="min-h-10 resize-y rounded-md border border-border bg-surface2 px-3 py-2 font-mono text-[11px] text-text outline-none placeholder:text-faint focus:border-accent/50"
            />
            <div className="flex items-end gap-2">
              <Button variant="outline" onClick={() => { setFilterDraft(""); setFilter(""); setOffset(0); }}>Clear</Button>
              <Button variant="outline" onClick={applyFilter}>Apply filter</Button>
            </div>
          </div>
          <p className="mt-1.5 text-[10px] text-faint">Equality filters only. Mongo operators are blocked; pagination is capped at 100 documents per request.</p>
        </Card>

        <Dialog open={newDocumentOpen} onOpenChange={(open) => !open && setNewDocumentOpen(false)}>
          <DialogContent className="sm:max-w-2xl">
            <DialogHeader><DialogTitle>Insert document</DialogTitle></DialogHeader>
            <form className="space-y-3" onSubmit={submitInsert}>
              <p className="text-[11px] text-muted">Add a document to <code className="font-mono text-accent">{collectionName}</code>. MongoDB generates <code className="font-mono text-accent">_id</code> unless you provide one.</p>
              <textarea autoFocus value={newDocument} onChange={(event) => setNewDocument(event.target.value)} spellCheck={false} className={`${textareaClass} min-h-72`} aria-label="New MongoDB document JSON" />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button type="button" variant="outline" onClick={() => formatDraft(newDocument, setNewDocument)}>Format JSON</Button>
                <div className="flex gap-2">
                  <Button type="button" variant="ghost" onClick={() => setNewDocumentOpen(false)}>Cancel</Button>
                  <Button type="submit" disabled={insert.isPending || !editable}><Save className="h-3.5 w-3.5" /> {insert.isPending ? "Inserting…" : "Insert document"}</Button>
                </div>
              </div>
            </form>
          </DialogContent>
        </Dialog>

        {!collectionName ? (
          <Empty icon={<Braces className="h-5 w-5" />} title="No collection selected" hint="Choose a collection to browse its documents." />
        ) : documentsQuery.isPending ? <SkeletonRows n={4} /> : documentsQuery.isError ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger/20 bg-danger/5 p-4 text-[12px] text-danger">
            <span>{(documentsQuery.error as Error).message}</span>
            <Button variant="outline" onClick={() => void documentsQuery.refetch()}>Retry</Button>
          </div>
        ) : !documents.length ? (
          <Empty icon={<Braces className="h-5 w-5" />} title="No matching documents" hint="Try another exact-match filter or insert a document." />
        ) : (
          <div className="space-y-2">
            {documents.map((document, index) => {
              const editing = editingId === document.id;
              return (
                <Card key={`${document.id}-${index}`} className="min-w-0 overflow-hidden">
                  <div className="flex items-center justify-between gap-3 border-b border-line px-3 py-2">
                    <div className="min-w-0">
                      <div className="text-[9px] font-semibold uppercase tracking-wider text-faint">Document {offset + index + 1}</div>
                      <div className="mt-0.5 truncate font-mono text-[10px] text-muted" title={document.id}>_id {document.id}</div>
                    </div>
                    {!editing ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <Button variant="ghost" aria-label="Copy document JSON" title="Copy document JSON" onClick={() => void copyText(prettyDocument(document.document), "Document JSON copied")}><Copy className="h-3.5 w-3.5" /></Button>
                        <Button variant="ghost" aria-label={expandedDocumentId === document.id ? "Collapse document" : "Expand document"} title={expandedDocumentId === document.id ? "Collapse document" : "Expand document"} onClick={() => setExpandedDocumentId((current) => current === document.id ? undefined : document.id)}>
                          {expandedDocumentId === document.id ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                        </Button>
                        {editable && <>
                          <Button variant="outline" onClick={() => startEdit(document)}>Edit</Button>
                          <Confirm title="Delete this MongoDB document?" desc="This permanently deletes the selected document. This cannot be undone." confirmLabel={remove.isPending ? "Deleting…" : "Delete document"} destructive onConfirm={() => remove.mutate(document.id)} trigger={<Button variant="ghost" aria-label="Delete document" className="hover:text-danger"><Trash2 className="h-3.5 w-3.5" /></Button>} />
                        </>}
                      </div>
                    ) : <Button variant="ghost" onClick={() => { setEditingId(undefined); setEditDraft(""); }}>Cancel</Button>}
                  </div>
                  {editing ? (
                    <div className="p-3">
                      <p className="mb-2 text-[10px] text-muted">Edit Extended JSON inline. Keep <code className="font-mono text-accent">_id</code> unchanged.</p>
                      <textarea value={editDraft} onChange={(event) => setEditDraft(event.target.value)} spellCheck={false} className={textareaClass} aria-label="Edit MongoDB document JSON" />
                      <div className="mt-3 flex justify-between">
                        <Button variant="outline" onClick={() => formatDraft(editDraft, setEditDraft)}>Format JSON</Button>
                        <Button disabled={replace.isPending || !editable} onClick={() => replace.mutate({ id: document.id, document: editDraft })}><Save className="h-3.5 w-3.5" /> {replace.isPending ? "Saving…" : "Save document"}</Button>
                      </div>
                    </div>
                  ) : (
                    <pre className={`${expandedDocumentId === document.id ? "max-h-[min(70vh,900px)]" : "max-h-[420px]"} overflow-auto bg-[#090b0c]/70 p-3 font-mono text-[10.5px] leading-5 text-muted`}>{prettyDocument(document.document)}</pre>
                  )}
                </Card>
              );
            })}
          </div>
        )}

        <div className="flex items-center justify-between rounded-md border border-line bg-surface px-3 py-2">
          <span className="text-[11px] text-muted">{documents.length ? `Documents ${offset + 1}–${offset + documents.length}` : "No documents on this page"}</span>
          <div className="flex items-center gap-2">
            <Button variant="outline" disabled={offset === 0 || documentsQuery.isFetching} onClick={() => setOffset((current) => Math.max(0, current - PAGE_SIZE))}><ChevronLeft className="h-3.5 w-3.5" /> Previous</Button>
            <Button variant="outline" disabled={!documentsQuery.data?.hasMore || documentsQuery.isFetching} onClick={() => setOffset((current) => current + PAGE_SIZE)}>Next <ChevronRight className="h-3.5 w-3.5" /></Button>
          </div>
        </div>
      </div>
    </div>
  );
}
