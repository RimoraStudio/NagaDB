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

  const srvStatus = (id: string) => metrics?.find((m: any) => m.serverId === id)?.status;
  const firstHealthy = servers?.find((s: any) => srvStatus(s.id) === "ok") ?? servers?.[0];
  const effectiveServer = serverSel ?? firstHealthy?.id ?? "";

  const engineFor = (serverId: string) => servers?.find((s: any) => s.id === serverId)?.engine ?? "postgres";
  const filtered = (data ?? []).filter(
    (t: any) => (!serverFilter || t.serverId === serverFilter) && (!statusFilter || t.status === statusFilter),
  );
  const byServer: Record<string, any[]> = {};
  for (const t of filtered) (byServer[t.serverId] ??= []).push(t);
  const active = data?.filter((t: any) => t.status === "active").length ?? 0;
  const failed = data?.filter((t: any) => t.status === "failed").length ?? 0;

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
      <PageHeader title="Databases" hint="Isolated database + role bundles on your servers.">
        {servers && servers.length > 1 && (
          <Select value={serverFilter} onChange={(e) => setServerFilter(e.target.value)} className="w-44">
            <option value="">All servers</option>
            {servers.map((s: any) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </Select>
        )}
        <Button onClick={() => setOpen(true)} disabled={!servers?.length}>
          <Plus className="h-3.5 w-3.5" /> New database
        </Button>
      </PageHeader>

      {!!data?.length && (
        <div className="mb-5 flex divide-x divide-line overflow-hidden rounded-lg border border-line">
          {[
            { id: "", label: "databases", value: data.length, icon: <Database className="h-3.5 w-3.5" /> },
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
      ) : !data?.length ? (
        <Empty
          icon={<Plus className="h-6 w-6" />}
          title="No databases yet"
          hint="Provision an isolated database + role on any registered server."
          action={
            <Button onClick={() => setOpen(true)} disabled={!servers?.length}>
              New database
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
                  {dbs.map((t: any) => (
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
                            <div className="text-[9.5px] uppercase tracking-wide text-faint">role</div>
                            <div className="mt-0.5 truncate font-mono text-muted" title={t.user}>{t.user}</div>
                          </div>
                          <div className="min-w-0">
                            <div className="text-[9.5px] uppercase tracking-wide text-faint">host</div>
                            <div className="mt-0.5 truncate font-mono text-muted" title={`${t.host}:${t.port}`}>
                              {t.host}:{t.port}
                            </div>
                          </div>
                          <div>
                            <div className="text-[9.5px] uppercase tracking-wide text-faint">branches</div>
                            <div className="mt-0.5 flex items-center gap-1 text-muted">
                              <GitBranch className="h-3 w-3 text-faint" />
                              <span className="font-mono tabular-nums">{t.branchCount ?? 0}</span>
                            </div>
                          </div>
                        </div>
                        <div className="mt-2 flex items-center justify-between text-[10.5px] text-faint">
                          <span>ssl {t.ssl ?? "require"}</span>
                          <span>{new Date(t.createdAt).toLocaleDateString("en-GB")}</span>
                        </div>
                          {t.status !== "deprovisioned" && (
                          <div className="mt-2.5 flex items-center justify-end gap-1 border-t border-line pt-2.5">
                            {t.status === "active" && (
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
                              desc="This permanently drops the database, its managed users, and snapshots from the server. It cannot be undone."
                              confirmLabel="Delete database"
                              destructive
                              requireText={t.key}
                              onConfirm={() => remove.mutate(t.key)}
                              trigger={
                                <Button
                                  variant="ghost"
                                  className="hover:text-danger"
                                  disabled={remove.isPending || t.status === "provisioning" || t.status === "deprovisioning" || (t.branchCount ?? 0) > 0 || t.serverCaps?.dropDatabase === false}
                                  title={
                                    t.serverCaps?.dropDatabase === false
                                      ? "server admin role cannot drop databases"
                                      : (t.branchCount ?? 0) > 0
                                        ? "delete this database's branches first"
                                        : "Delete database and its managed users"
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
                  ))}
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
            create.mutate({ key: f.get("key"), ...(effectiveServer ? { serverId: effectiveServer } : {}) });
          }}
        >
          <Field label="Database key">
            <Input name="key" required placeholder="acme" pattern="[a-z][a-z0-9_-]{1,30}" />
          </Field>
          <Field label="Server">
            <MiniSelect
              className="w-full"
              value={effectiveServer}
              options={(servers ?? []).map((s: any) => ({
                v: s.id,
                label: s.name,
                dot: srvStatus(s.id) === "ok" ? "ok" : srvStatus(s.id) === "unreachable" ? "bad" : "unknown",
              }))}
              onChange={setServerSel}
            />
          </Field>
          {create.isError && <div className="text-[12px] text-danger">{(create.error as any).message}</div>}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" type="button" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={create.isPending}>{create.isPending ? "Provisioning…" : "Provision"}</Button>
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
