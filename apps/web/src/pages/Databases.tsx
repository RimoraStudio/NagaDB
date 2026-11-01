import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, AlertTriangle, Database, GitBranch, KeyRound, Plus, Server, Trash2 } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import clsx from "clsx";
import { scopeAllows } from "@nagadb/shared";
import { toast } from "sonner";
import { del, get, post } from "../api";
import { Badge, Button, Card, Confirm, Empty, Field, Input, MiniSelect, Modal, PageHeader, Select, SkeletonRows, StatusDot } from "../components/ui";
import { EngineIcon, engineIconFor } from "./Servers";

const tone = (s: string) =>
  s === "active" ? "ok" : s === "failed" ? "bad" : s === "deprovisioned" ? "neutral" : "warn";

export function DatabasesPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [creds, setCreds] = useState<any>();
  const [serverFilter, setServerFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const { data, isLoading } = useQuery({ queryKey: ["databases"], queryFn: () => get("/v1/databases") });
  const { data: servers } = useQuery({ queryKey: ["servers"], queryFn: () => get("/v1/servers") });
  const { data: metrics } = useQuery({ queryKey: ["metrics"], queryFn: () => get("/v1/metrics") });
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: () => get("/v1/auth/me") });
  const [serverSel, setServerSel] = useState<string>();
  const [redisDatabaseSel, setRedisDatabaseSel] = useState("");

  const srvStatus = (id: string) => metrics?.find((m: any) => m.serverId === id)?.status;
  const firstHealthy = servers?.find((s: any) => srvStatus(s.id) === "ok") ?? servers?.[0];
  const effectiveServer = serverSel ?? firstHealthy?.id ?? "";

  const engineFor = (serverId: string) => servers?.find((s: any) => s.id === serverId)?.engine ?? "postgres";
  const serverFor = (serverId: string) => servers?.find((s: any) => s.id === serverId);
  const provisionServer = serverFor(effectiveServer);
  const { data: redisCatalog } = useQuery({
    queryKey: ["redis-db-catalog", effectiveServer],
    queryFn: () => get(`/v1/servers/${effectiveServer}/redis/databases`),
    enabled: provisionServer?.engine === "redis",
  });
  const registeredRedisIndexes = new Set((data ?? [])
    .filter((entry: any) => entry.serverId === effectiveServer && entry.engine === "redis" && entry.status !== "deprovisioned")
    .map((entry: any) => Number(entry.database)));
  const freeRedisIndexes = (redisCatalog?.databases ?? []).filter((entry: any) => entry.keys === 0 && !registeredRedisIndexes.has(entry.index));
  const canProvision = !!provisionServer && (provisionServer.engine === "redis"
    ? freeRedisIndexes.length > 0
    : provisionServer.engine !== "mongodb" && provisionServer.capabilities?.createDatabase !== false && provisionServer.capabilities?.manageRoles !== false);
  const visibleDatabases = (data ?? []).filter((database: any) => database.status !== "deprovisioned");
  const filtered = visibleDatabases.filter(
    (t: any) => (!serverFilter || t.serverId === serverFilter) && (!statusFilter || t.status === statusFilter),
  );
  const byServer: Record<string, any[]> = {};
  for (const t of filtered) (byServer[t.serverId] ??= []).push(t);
  const active = visibleDatabases.filter((t: any) => t.status === "active").length;
  const failed = visibleDatabases.filter((t: any) => t.status === "failed").length;

  const rotate = useMutation({
    mutationFn: (key: string) => post(`/v1/databases/${key}/rotate`),
    onSuccess: (r) => setCreds(r),
  });
  const remove = useMutation({
    mutationFn: (key: string) => del(`/v1/databases/${key}`),
    onSuccess: (_r, key) => {
      toast.success(`${key} deleted`);
      qc.invalidateQueries({ queryKey: ["databases"] });
    },
    onError: (e: any, key) => toast.error(`Could not delete ${key}`, { description: e.message }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["databases"] }),
  });
  const create = useMutation({
    mutationFn: (b: any) => post("/v1/databases", b),
    onSuccess: (r, v) => {
      qc.invalidateQueries({ queryKey: ["databases"] });
      setOpen(false);
      navigate({ to: "/dashboard/databases/$key", params: { key: v.key }, search: { tab: "overview" } });
    },
  });

  return (
    <div>
      <PageHeader title="Databases" hint="Managed database resources across your connected servers.">
        {servers && servers.length > 1 && (
          <Select value={serverFilter} onChange={(e) => setServerFilter(e.target.value)} className="w-44">
            <option value="">All servers</option>
            {servers.map((s: any) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </Select>
        )}
        <Button onClick={() => setOpen(true)} disabled={!canProvision} title={!canProvision && provisionServer?.engine === "mongodb" ? "Provision MongoDB databases from the MongoDB server view, or adopt an existing database there." : undefined}>
          <Plus className="h-3.5 w-3.5" /> New database
        </Button>
      </PageHeader>

      {!!visibleDatabases.length && (
        <div className="mb-5 flex divide-x divide-line overflow-hidden rounded-lg border border-line">
          {[
            { id: "", label: "databases", value: visibleDatabases.length, icon: <Database className="h-3.5 w-3.5" /> },
            { id: "active", label: "active", value: active, icon: <Activity className="h-3.5 w-3.5" /> },
            { id: "failed", label: "failed", value: failed, icon: <AlertTriangle className="h-3.5 w-3.5" /> },
          ].map((s) => (
            <button
              key={s.id || "all"}
              onClick={() => setStatusFilter((f) => (f === s.id ? "" : s.id))}
              title={s.id ? `Show only ${s.id}` : "Show all"}
              className={clsx(
                "flex flex-1 items-center gap-2 bg-surface px-4 py-2 text-left transition-colors hover:bg-surface2",
                statusFilter === s.id && "bg-surface2",
              )}
            >
              <span className={statusFilter === s.id ? "text-accent" : "text-faint"}>{s.icon}</span>
              <span className="font-mono text-[15px] font-semibold tabular-nums leading-none">{s.value}</span>
              <span className={clsx("text-[11px] uppercase tracking-wider", statusFilter === s.id ? "text-accent" : "text-faint")}>
                {s.label}
              </span>
            </button>
          ))}
          <div className="flex flex-1 items-center gap-2 bg-surface px-4 py-2">
            <span className="text-faint"><Server className="h-3.5 w-3.5" /></span>
            <span className="font-mono text-[15px] font-semibold tabular-nums leading-none">{servers?.length ?? 0}</span>
            <span className="text-[11px] uppercase tracking-wider text-faint">servers</span>
          </div>
        </div>
      )}

      {isLoading ? (
        <SkeletonRows n={4} />
      ) : !visibleDatabases.length ? (
        <Empty
          icon={<Plus className="h-6 w-6" />}
          title="No databases yet"
          hint="Provision an isolated SQL database + role, or adopt an existing MongoDB database from its server."
          action={
            <Button onClick={() => setOpen(true)} disabled={!canProvision}>
              New SQL database
            </Button>
          }
        />
      ) : !filtered.length ? (
        <div className="rounded-lg border border-dashed border-border2 px-8 py-10 text-center text-[13px] text-muted">
          No databases match the current filters.
          <button
            className="ml-2 text-accent hover:underline"
            onClick={() => {
              setServerFilter("");
              setStatusFilter("");
            }}
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          {Object.entries(byServer).map(([serverId, dbs]) => {
            const srv = servers?.find((s: any) => s.id === serverId);
            return (
              <section key={serverId}>
                <div className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-wider text-faint">
                  {engineIconFor(engineFor(serverId)) && (
                    <EngineIcon icon={engineIconFor(engineFor(serverId))!} className="h-3.5 w-3.5" />
                  )}
                  {srv?.name ?? serverId}
                  <span className="font-normal normal-case tracking-normal">({dbs.length})</span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {dbs.map((t: any) => {
                    const isMongo = engineFor(serverId) === "mongodb";
                    const isRedis = engineFor(serverId) === "redis";
                    const hasServerCredentials = isMongo || isRedis;
                    return (
                    <div
                      key={t.key}
                      role="button"
                      tabIndex={0}
                      onClick={() => navigate({ to: "/dashboard/databases/$key", params: { key: t.key }, search: { tab: "overview" } })}
                      onKeyDown={(e) =>
                        e.key === "Enter" &&
                        navigate({ to: "/dashboard/databases/$key", params: { key: t.key }, search: { tab: "overview" } })
                      }
                      className="cursor-pointer"
                    >
                      <Card className="group h-full p-4 transition-colors hover:border-accent/40 hover:bg-panel">
                        <div className="mb-3 flex items-start justify-between">
                          <div className="flex items-center gap-2.5">
                            <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line bg-surface2">
                              <Database className="h-4 w-4 text-muted" />
                              <span className="absolute -bottom-1 -right-1 flex [&_.status-dot]:h-2 [&_.status-dot]:w-2 [&_.status-dot]:ring-2 [&_.status-dot]:ring-panel">
                                <StatusDot
                                  status={t.status === "active" ? "ok" : t.status === "failed" ? "bad" : "unknown"}
                                  live={t.status === "active"}
                                />
                              </span>
                            </span>
                            <div className="min-w-0">
                              <div className="truncate text-[13px] font-medium transition-colors group-hover:text-accent">{t.key}</div>
                              <div className="truncate font-mono text-[11px] text-faint">{t.database}</div>
                            </div>
                          </div>
                          <Badge tone={tone(t.status) as any}>{t.status}</Badge>
                        </div>
                        <div className="grid grid-cols-3 gap-2 border-t border-line pt-2.5 text-[11px]">
                          <div className="min-w-0">
                            <div className="text-[9.5px] uppercase tracking-wide text-faint">{hasServerCredentials ? "access" : "role"}</div>
                            <div className="mt-0.5 truncate font-mono text-muted" title={hasServerCredentials ? "Registered server credentials" : t.user}>{hasServerCredentials ? "server credentials" : t.user}</div>
                          </div>
                          <div className="min-w-0">
                            <div className="text-[9.5px] uppercase tracking-wide text-faint">host</div>
                            <div className="mt-0.5 truncate font-mono text-muted" title={`${t.host}:${t.port}`}>
                              {t.host}:{t.port}
                            </div>
                          </div>
                          <div>
                            <div className="text-[9.5px] uppercase tracking-wide text-faint">{isMongo || isRedis ? "data model" : "branches"}</div>
                            <div className="mt-0.5 flex items-center gap-1 text-muted">
                              {isMongo || isRedis ? <span className="font-mono">{isMongo ? "documents" : "key-value"}</span> : <><GitBranch className="h-3 w-3 text-faint" /><span className="font-mono tabular-nums">{t.branchCount ?? 0}</span></>}
                            </div>
                          </div>
                        </div>
                        <div className="mt-2 flex items-center justify-between text-[10.5px] text-faint">
                          <span>ssl {t.ssl ?? "require"}</span>
                          <span>{new Date(t.createdAt).toLocaleDateString("en-GB")}</span>
                        </div>
                          {t.status !== "deprovisioned" && (
                          <div className="mt-2.5 flex items-center justify-end gap-1 border-t border-line pt-2.5">
                            {t.status === "active" && !hasServerCredentials && (
                              <Confirm
                                title={`Rotate password for ${t.key}?`}
                                desc="A new password is generated and shown once. Existing connections keep working until they reconnect."
                                confirmLabel="Rotate"
                                onConfirm={() => rotate.mutate(t.key)}
                                trigger={
                                  <Button
                                    variant="ghost"
                                    disabled={rotate.isPending}
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <KeyRound className="h-3.5 w-3.5" /> Rotate
                                  </Button>
                                }
                              />
                            )}
                            {scopeAllows(me?.caller?.scopes ?? [], "databases:write", { serverId: t.serverId, dbKey: t.key }) && (
                            <Confirm
                              title={`Delete database ${t.key}?`}
                              desc={hasServerCredentials ? `Removes this ${isRedis ? "Redis logical DB" : "MongoDB database"} from NagaDB management only. Remote data and server credentials remain untouched.` : "This permanently drops the database, its managed users, and snapshots from the server. It cannot be undone."}
                              confirmLabel="Delete database"
                              destructive
                              requireText={t.key}
                              onConfirm={() => remove.mutate(t.key)}
                              trigger={
                                <Button
                                  variant="ghost"
                                  className="hover:text-danger"
                                  disabled={remove.isPending || t.status === "provisioning" || t.status === "deprovisioning" || (t.branchCount ?? 0) > 0 || (!hasServerCredentials && t.serverCaps?.dropDatabase === false)}
                                  title={
                                    !hasServerCredentials && t.serverCaps?.dropDatabase === false
                                      ? "server admin role cannot drop databases"
                                      : (t.branchCount ?? 0) > 0
                                        ? "delete this database's branches first"
                                        : hasServerCredentials ? "Remove NagaDB registration; remote data is preserved" : "Delete database and its managed users"
                                  }
                                  aria-label={`Delete database ${t.key}`}
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <Trash2 className="h-3.5 w-3.5" /> Delete
                                </Button>
                              }
                            />
                            )}
                          </div>
                        )}
                      </Card>
                    </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="New database">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            create.mutate({
              key: f.get("key"),
              ...(effectiveServer ? { serverId: effectiveServer } : {}),
              ...(provisionServer?.engine === "redis" ? { databaseIndex: Number(f.get("databaseIndex")) } : {}),
            });
          }}
        >
          <Field label="Database key">
            <Input name="key" required placeholder="acme" pattern="[a-z][a-z0-9_-]{1,30}" />
          </Field>
          {provisionServer?.engine === "redis" && <Field label="Redis logical database" hint="Standalone Redis supports numbered DBs; Redis Cluster only supports DB 0.">
            <Select
              name="databaseIndex"
              required
              value={freeRedisIndexes.some((entry: any) => String(entry.index) === redisDatabaseSel) ? redisDatabaseSel : String(freeRedisIndexes[0]?.index ?? "")}
              onChange={(event) => setRedisDatabaseSel(event.target.value)}
              disabled={!freeRedisIndexes.length}
            >
              {freeRedisIndexes.map((entry: any) => <option key={entry.index} value={entry.index}>DB {entry.index} · empty</option>)}
            </Select>
            {!freeRedisIndexes.length && <div className="mt-1 text-[11px] text-warn">No empty unregistered logical DB is available. Adopt a populated DB or increase the Redis DB count.</div>}
          </Field>}
          <Field label="Server">
            <MiniSelect
              className="w-full"
              value={effectiveServer}
              options={(servers ?? []).map((s: any) => ({
                v: s.id,
                label: s.name,
                dot: srvStatus(s.id) === "ok" ? "ok" : srvStatus(s.id) === "unreachable" ? "bad" : "unknown",
              }))}
              onChange={(value) => { setServerSel(value); setRedisDatabaseSel(""); }}
            />
          </Field>
          {create.isError && <div className="text-[12px] text-danger">{(create.error as any).message}</div>}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" type="button" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={create.isPending || !canProvision} title={!canProvision ? "Choose a server with an available database resource." : undefined}>{create.isPending ? "Registering…" : provisionServer?.engine === "redis" ? "Register logical DB" : "Provision"}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={!!creds} onClose={() => setCreds(undefined)} title="Credentials">
        <p className="mb-3 text-[12px] text-muted">Shown once. Store them now.</p>
        <Card className="break-all p-4 font-mono text-[12px]">
          {creds &&
            ["host", "port", "database", "user", "password"].map(
              (k) => creds[k] !== undefined && <div key={k}>{k}: {String(creds[k])}</div>,
            )}
        </Card>
        <div className="mt-3 flex justify-end">
          <Button onClick={() => setCreds(undefined)}>Done</Button>
        </div>
      </Modal>
    </div>
  );
}
