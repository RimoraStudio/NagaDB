import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Pencil, Plus, RefreshCw, Search, X } from "lucide-react";
import { get, patch, post } from "../api";
import { Badge, Button, Card, Field, Input, Select, SkeletonRows, Table } from "../components/ui";
import { useCan } from "../perm";
import { toast } from "sonner";

export function RedisBrowser({ serverId, fixedDatabase, databaseKey, initialDatabase, readOnly = false }: { serverId: string; fixedDatabase?: string; databaseKey?: string; initialDatabase?: string; readOnly?: boolean }) {
  const [selectedDatabase, setSelectedDatabase] = useState(initialDatabase ?? "0");
  useEffect(() => {
    if (initialDatabase !== undefined) setSelectedDatabase(initialDatabase);
  }, [initialDatabase]);
  const database = fixedDatabase ?? selectedDatabase;
  const base = databaseKey ? `/v1/databases/${encodeURIComponent(databaseKey)}/redis` : `/v1/servers/${serverId}/redis`;
  const [patternDraft, setPatternDraft] = useState("*");
  const [pattern, setPattern] = useState("*");
  const [scanCount, setScanCount] = useState(50);
  const [cursor, setCursor] = useState("0");
  const [selectedKey, setSelectedKey] = useState<string>();
  const [editingKey, setEditingKey] = useState<string>();
  const [editingKeyName, setEditingKeyName] = useState<string>();
  const [keyNameDraft, setKeyNameDraft] = useState("");
  const [loadingEditKey, setLoadingEditKey] = useState<string>();
  const [isCreating, setIsCreating] = useState(false);
  const [creatingKey, setCreatingKey] = useState("");
  const [creatingValue, setCreatingValue] = useState("");
  const [editValue, setEditValue] = useState("");
  const [editError, setEditError] = useState("");
  const queryClient = useQueryClient();
  const canWrite = useCan("databases:write", { serverId, dbKey: databaseKey }) && !readOnly;
  const dbs = useQuery({
    queryKey: ["redis-db-catalog", serverId],
    queryFn: () => get(`/v1/servers/${serverId}/redis/databases`),
    enabled: !fixedDatabase && !databaseKey,
  });
  const keys = useQuery({
    queryKey: ["redis-keys", serverId, databaseKey, database, pattern, cursor, scanCount],
    queryFn: () => get(`${base}/keys?${databaseKey ? "" : `db=${database}&`}match=${encodeURIComponent(pattern)}&cursor=${encodeURIComponent(cursor)}&count=${scanCount}`),
  });
  const saveValue = useMutation({
    mutationFn: ({ key, value }: { key: string; value: string }) =>
      patch(`/v1/databases/${encodeURIComponent(databaseKey!)}/redis/key`, { key, value }),
    onSuccess: async (_, variables) => {
      setEditingKey(undefined);
      setEditError("");
      toast.success("Redis string updated");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["redis-keys", serverId, databaseKey, database, pattern] }),
        queryClient.invalidateQueries({ queryKey: ["redis-key", serverId, databaseKey, database, variables.key] }),
        queryClient.invalidateQueries({ queryKey: ["redis-db-info", databaseKey] }),
      ]);
    },
    onError: (error: Error) => setEditError(error.message),
  });
  const createValue = useMutation({
    mutationFn: ({ key, value }: { key: string; value: string }) =>
      post(`/v1/databases/${encodeURIComponent(databaseKey!)}/redis/key`, { key, value }),
    onSuccess: async (_, variables) => {
      setIsCreating(false);
      setCreatingKey("");
      setCreatingValue("");
      setPatternDraft("*");
      setPattern("*");
      setCursor("0");
      setSelectedKey(variables.key);
      setEditError("");
      toast.success("Redis key created");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["redis-keys", serverId, databaseKey, database] }),
        queryClient.invalidateQueries({ queryKey: ["redis-db-info", databaseKey] }),
      ]);
    },
    onError: (error: Error) => setEditError(error.message),
  });
  const renameKey = useMutation({
    mutationFn: ({ key, nextKey }: { key: string; nextKey: string }) =>
      patch(`/v1/databases/${encodeURIComponent(databaseKey!)}/redis/key-name`, { key, nextKey }),
    onSuccess: async (_, variables) => {
      setEditingKeyName(undefined);
      setEditError("");
      setPatternDraft("*");
      setPattern("*");
      setCursor("0");
      setSelectedKey(variables.nextKey);
      toast.success(variables.key === variables.nextKey ? "Key name unchanged" : "Redis key renamed");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["redis-keys", serverId, databaseKey, database] }),
        queryClient.invalidateQueries({ queryKey: ["redis-key", serverId, databaseKey, database] }),
        queryClient.invalidateQueries({ queryKey: ["redis-db-info", databaseKey] }),
      ]);
    },
    onError: (error: Error) => setEditError(error.message),
  });
  const createKeyConflict = (createValue.error as any)?.code === "DATABASE_EXISTS";
  const renameKeyConflict = (renameKey.error as any)?.code === "DATABASE_EXISTS";

  const beginEdit = async (key: string) => {
    setEditError("");
    saveValue.reset();
    setEditingKeyName(undefined);
    renameKey.reset();
    setIsCreating(false);
    setSelectedKey(key);
    setLoadingEditKey(key);
    try {
      const value = await queryClient.fetchQuery({
        queryKey: ["redis-key", serverId, databaseKey, database, key],
        queryFn: () => get(`${base}/key?${databaseKey ? "" : `db=${database}&`}key=${encodeURIComponent(key)}`),
        staleTime: 0,
      });
      if (value.type !== "string") {
        setEditError("Inline editing currently supports Redis strings only.");
      } else if (value.valueTruncated) {
        setEditError("This string is larger than the 64 KB inline-edit limit. Use the command console instead.");
      } else {
        setEditValue(value.value ?? "");
        setEditingKey(key);
      }
    } catch (error) {
      setEditError((error as Error).message);
    } finally {
      setLoadingEditKey(undefined);
    }
  };

  const beginRename = (key: string) => {
    setEditError("");
    renameKey.reset();
    saveValue.reset();
    setIsCreating(false);
    setEditingKey(undefined);
    setSelectedKey(key);
    setEditingKeyName(key);
    setKeyNameDraft(key);
  };

  const search = (event: FormEvent) => {
    event.preventDefault();
    applyPattern(patternDraft);
  };

  const applyPattern = (value: string) => {
    const next = value.trim() || "*";
    setPatternDraft(next);
    setPattern(next);
    setSelectedKey(undefined);
    setCursor("0");
  };

  return (
    <div className="space-y-4">
      <form onSubmit={search} className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-2">
        {!fixedDatabase && !databaseKey && (
          <Select
            aria-label="Logical database"
            className="w-36 shrink-0"
            value={selectedDatabase}
            onChange={(event) => { setSelectedDatabase(event.target.value); setCursor("0"); setSelectedKey(undefined); }}
          >
            {(dbs.data?.databases ?? [{ index: 0, keys: 0 }]).map((entry: any) => (
              <option key={entry.index} value={entry.index}>DB {entry.index} · {entry.keys} keys</option>
            ))}
          </Select>
        )}
        <div className="relative min-w-[160px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
          <Input
            value={patternDraft}
            onChange={(event) => setPatternDraft(event.target.value)}
            maxLength={256}
            placeholder="Filter keys · e.g. session:*"
            aria-label="Filter Redis keys by glob pattern"
            title="Redis glob pattern: * matches any characters, ? matches one character"
            className="h-8 border-transparent bg-transparent py-1 pl-8 font-mono text-[12px] focus:bg-surface2 focus:ring-0"
          />
        </div>
        {(pattern !== "*" || patternDraft !== "*") && (
          <Button type="button" variant="ghost" className="px-2 py-1" onClick={() => applyPattern("*")} title="Clear filter" aria-label="Clear key filter">
            <X className="h-3.5 w-3.5" />
          </Button>
        )}
        <Button type="submit" className="px-2.5 py-1 text-[11px]">
          <Search className="h-3.5 w-3.5" /> Filter
        </Button>
      </form>

      <Card className="min-w-0 p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="text-[13px] font-semibold text-text">Keys <span className="font-mono text-faint">{pattern}</span></div>
            <div className="flex items-center gap-1">
              {databaseKey && canWrite && <Button variant="outline" onClick={() => { setEditError(""); saveValue.reset(); renameKey.reset(); createValue.reset(); setIsCreating(true); setEditingKey(undefined); setEditingKeyName(undefined); }}><Plus className="h-3.5 w-3.5" /> Add key</Button>}
              {databaseKey && !canWrite && <span className="text-[11px] text-faint">Read-only · write scope required</span>}
              <Button variant="ghost" aria-label="Refresh keys" onClick={() => void keys.refetch()}><RefreshCw className="h-3.5 w-3.5" /></Button>
            </div>
          </div>
          {keys.isLoading ? <SkeletonRows n={5} /> : keys.isError ? (
            <div className="text-[12px] text-danger">Could not scan this Redis keyspace. Check the account’s key-scan permissions.</div>
          ) : keys.data?.keys.length || isCreating ? (
            <Table head={["Key", "Value"]}>
              {isCreating && (
                <tr className="border-t border-accent/30 bg-accent/5 align-top">
                  <td className="w-[38%] px-3 py-3">
                    <Input
                      value={creatingKey}
                      onChange={(event) => { setCreatingKey(event.target.value); createValue.reset(); setEditError(""); }}
                      maxLength={16_384}
                      placeholder="new:key"
                      aria-label="New Redis key"
                      aria-invalid={createKeyConflict}
                      autoFocus
                      className={`font-mono ${createKeyConflict ? "redis-conflict-input" : ""}`}
                    />
                    <div className="mt-1.5 text-[10px] text-faint">Creates a string key in DB {database}</div>
                  </td>
                  <td className="min-w-0 px-3 py-2.5">
                    <div className="space-y-2">
                      <textarea
                        value={creatingValue}
                        onChange={(event) => setCreatingValue(event.target.value)}
                        maxLength={65_536}
                        rows={3}
                        aria-label="New Redis value"
                        placeholder="value"
                        onKeyDown={(event) => {
                          if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && creatingKey.trim()) {
                            event.preventDefault();
                            createValue.mutate({ key: creatingKey, value: creatingValue });
                          }
                        }}
                        className="w-full resize-y rounded-md border border-border bg-surface2 px-3 py-2 font-mono text-[12px] leading-5 text-text outline-none focus:border-accent/50"
                      />
                      <div className="flex justify-end gap-1.5">
                        <Button type="button" variant="ghost" disabled={createValue.isPending} onClick={() => { setIsCreating(false); createValue.reset(); setEditError(""); }}><X className="h-3.5 w-3.5" /> Cancel</Button>
                        <Button type="button" disabled={createValue.isPending || !creatingKey.trim()} onClick={() => createValue.mutate({ key: creatingKey, value: creatingValue })}><Check className="h-3.5 w-3.5" /> {createValue.isPending ? "Creating…" : "Create key"}</Button>
                      </div>
                    </div>
                  </td>
                </tr>
              )}
              {keys.data.keys.map((entry: any) => (
                <tr key={entry.key} className={`border-t border-border/60 align-top ${selectedKey === entry.key ? "bg-accent/5" : ""}`}>
                  <td className="w-[38%] max-w-0 px-3 py-3">
                    {editingKeyName === entry.key ? (
                      <div className="flex min-w-0 items-center gap-1.5">
                        <Input
                          value={keyNameDraft}
                          onChange={(event) => { setKeyNameDraft(event.target.value); renameKey.reset(); setEditError(""); }}
                          maxLength={16_384}
                          autoFocus
                          aria-label={`Rename Redis key ${entry.key}`}
                          aria-invalid={renameKeyConflict}
                          onKeyDown={(event) => {
                            if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && keyNameDraft.trim()) {
                              event.preventDefault();
                              renameKey.mutate({ key: entry.key, nextKey: keyNameDraft });
                            } else if (event.key === "Escape" && !renameKey.isPending) {
                              setEditingKeyName(undefined);
                              renameKey.reset();
                              setEditError("");
                            }
                          }}
                          className={`min-w-0 font-mono text-[12px] ${renameKeyConflict ? "redis-conflict-input" : ""}`}
                        />
                        <Button type="button" variant="ghost" aria-label="Save key name" title="Save · Ctrl+Enter" disabled={renameKey.isPending || !keyNameDraft.trim()} onClick={() => renameKey.mutate({ key: entry.key, nextKey: keyNameDraft })}><Check className="h-3.5 w-3.5" /></Button>
                        <Button type="button" variant="ghost" aria-label="Cancel key rename" title="Cancel" disabled={renameKey.isPending} onClick={() => { setEditingKeyName(undefined); renameKey.reset(); setEditError(""); }}><X className="h-3.5 w-3.5" /></Button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setSelectedKey(entry.key)}
                        onDoubleClick={() => databaseKey && canWrite && void beginRename(entry.key)}
                        className={`break-all text-left font-mono text-[12px] text-text ${databaseKey && canWrite ? "cursor-text hover:text-accent" : ""}`}
                        title={databaseKey && canWrite ? "Double-click to rename" : entry.key}
                      >{entry.key}</button>
                    )}
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <Badge>{entry.type}</Badge>
                      <span className="font-mono text-[10px] text-faint">{entry.ttlSeconds === -1 ? "persistent" : entry.ttlSeconds < 0 ? "expired" : `TTL ${entry.ttlSeconds}s`}</span>
                    </div>
                  </td>
                  <td className="min-w-0 px-3 py-2.5">
                    {editingKey === entry.key ? (
                      <div className="space-y-2">
                        <textarea
                          value={editValue}
                          onChange={(event) => setEditValue(event.target.value)}
                          maxLength={65_536}
                          rows={Math.min(8, Math.max(3, editValue.split("\n").length))}
                          autoFocus
                          aria-label={`Edit value for ${entry.key}`}
                          onKeyDown={(event) => {
                            if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                              event.preventDefault();
                              saveValue.mutate({ key: entry.key, value: editValue });
                            } else if (event.key === "Escape" && !saveValue.isPending) {
                              setEditingKey(undefined);
                              saveValue.reset();
                              setEditError("");
                            }
                          }}
                          className="w-full resize-y rounded-md border border-accent/40 bg-surface2 px-3 py-2 font-mono text-[12px] leading-5 text-text outline-none focus:ring-2 focus:ring-accent/15"
                        />
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] text-faint">{editValue.length.toLocaleString()} / 65,536 characters · existing TTL is preserved</span>
                          <div className="flex gap-1.5">
                            <Button type="button" variant="ghost" aria-label="Cancel edit" disabled={saveValue.isPending} onClick={() => { setEditingKey(undefined); saveValue.reset(); setEditError(""); }}><X className="h-3.5 w-3.5" /> Cancel</Button>
                            <Button type="button" disabled={saveValue.isPending} onClick={() => saveValue.mutate({ key: entry.key, value: editValue })}><Check className="h-3.5 w-3.5" /> {saveValue.isPending ? "Saving…" : "Save"}</Button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="flex min-w-0 items-start gap-2">
                        <button
                          onClick={() => setSelectedKey(entry.key)}
                          onDoubleClick={() => databaseKey && canWrite && entry.type === "string" && void beginEdit(entry.key)}
                          className={`min-w-0 flex-1 whitespace-pre-wrap break-words text-left font-mono text-[11px] leading-5 text-muted hover:text-text ${databaseKey && canWrite && entry.type === "string" ? "cursor-text" : ""}`}
                          title={databaseKey && canWrite && entry.type === "string" ? "Double-click to edit" : typeof entry.value === "string" ? entry.value : JSON.stringify(entry.value)}
                        >
                          {entry.value == null ? <span className="text-faint">(empty)</span> : typeof entry.value === "string" ? entry.value : JSON.stringify(entry.value)}
                        </button>
                        {databaseKey && entry.type === "string" && canWrite && (
                          <Button type="button" variant="ghost" aria-label={`Edit value for ${entry.key}`} title="Edit string value" disabled={loadingEditKey === entry.key} onClick={() => void beginEdit(entry.key)}>
                            {loadingEditKey === entry.key ? "Loading…" : <><Pencil className="h-3.5 w-3.5" /> Edit</>}
                          </Button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          ) : <div className="py-8 text-center text-[12px] text-faint">No matching keys in this scan batch.</div>}
          <div className="mt-3 flex items-center justify-between gap-2">
            <div className="flex shrink-0 items-center gap-2 whitespace-nowrap text-[10px] text-faint" title="Redis SCAN count is a hint; each scan may return a different number of keys.">
              <label htmlFor="redis-scan-count">Scan size</label>
              <Select
                id="redis-scan-count"
                aria-label="Keys per scan hint"
                className="w-[4.5rem] py-1 text-[11px]"
                value={scanCount}
                onChange={(event) => { setScanCount(Number(event.target.value)); setCursor("0"); setSelectedKey(undefined); }}
              >
                {[10, 25, 50, 100].map((size) => <option key={size} value={size}>{size}</option>)}
              </Select>
              {keys.data && <span>{keys.data.keys.length} returned</span>}
            </div>
            <Button variant="outline" disabled={!keys.data || keys.data.cursor === "0" || keys.isFetching} onClick={() => setCursor(keys.data.cursor)}>Next scan page</Button>
          </div>
        {editError && <p className="mt-3 text-[12px] text-danger">{editError}</p>}
        {saveValue.isError && !editError && <p className="mt-3 text-[12px] text-danger">{(saveValue.error as Error).message}</p>}
      </Card>
    </div>
  );
}
