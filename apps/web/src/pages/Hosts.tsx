import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, CheckCircle2, Copy, Database, KeyRound, Plus, RefreshCw, ServerCog, Trash2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { del, get, post } from "../api";
import { Badge, Button, Card, Confirm, Empty, Field, Input, Modal, PageHeader, SkeletonRows } from "../components/ui";
import clsx from "clsx";

function fmtKb(kb: number) {
  if (!kb) return "—";
  const gb = kb / 1024 / 1024;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(kb / 1024)} MB`;
}

export function HostsPage() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [authType, setAuthType] = useState<"password" | "key">("password");
  const [metrics, setMetrics] = useState<any>();
  const [creds, setCreds] = useState<any>();
  const [testing, setTesting] = useState<string>();

  const { data, isLoading } = useQuery({ queryKey: ["hosts"], queryFn: () => get("/v1/hosts") });

  const create = useMutation({
    mutationFn: (b: any) => post("/v1/hosts", b),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hosts"] });
      setOpen(false);
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => del(`/v1/hosts/${id}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["hosts"] }),
  });
  const test = useMutation({
    mutationFn: (id: string) => post(`/v1/hosts/${id}/test`),
    onSuccess: (r: any) =>
      r.ok
        ? toast.success("SSH connection ok", { description: r.os })
        : toast.error("SSH connection failed", { description: r.code }),
  });
  const fetchMetrics = useMutation({
    mutationFn: (id: string) => get(`/v1/hosts/${id}/metrics`),
    onSuccess: (r) => setMetrics(r),
  });
  const provision = useMutation({
    mutationFn: ({ id, reuse }: { id: string; reuse?: boolean }) => post(`/v1/hosts/${id}/provision`, { reuse }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["servers"] });
      setCreds(r);
    },
    onError: (e: any, vars) => {
      if (e.status === 409)
        toast.error("Already provisioned", {
          description: "A nagadb-pg container already exists on this host.",
          action: { label: "Reuse", onClick: () => provision.mutate({ id: vars.id, reuse: true }) },
        });
    },
  });

  const connString = creds
    ? `postgres://${creds.credentials.user}:${creds.credentials.password}@${creds.server.host}:${creds.server.port}/postgres`
    : "";

  return (
    <div>
      <PageHeader title="Hosts" hint="SSH-connected machines that can run provisioned Postgres.">
        <Button onClick={() => setOpen(true)}>
          <Plus className="h-3.5 w-3.5" /> Add host
        </Button>
      </PageHeader>

      {isLoading ? (
        <SkeletonRows n={3} />
      ) : !data?.length ? (
        <Empty
          icon={<ServerCog className="h-6 w-6" />}
          title="No hosts registered"
          hint="Add a VPS over SSH to provision Postgres and monitor host metrics."
          action={
            <Button onClick={() => setOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Add host
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {data.map((h: any) => (
            <Card key={h.id} className="p-4">
              <div className="mb-3 flex items-start justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-md bg-accent/10">
                    <ServerCog className="h-4 w-4 text-accent" />
                  </div>
                  <div>
                    <div className="text-[13px] font-medium">{h.name}</div>
                    <div className="font-mono text-[11px] text-faint">
                      {h.sshUser}@{h.host}:{h.port}
                    </div>
                  </div>
                </div>
                <Badge tone={h.authType === "key" ? "ok" : "neutral"}>
                  <KeyRound className="h-3 w-3" /> {h.authType}
                </Badge>
              </div>
              <div className="border-t border-line pt-3 text-[12px] text-muted">
                added {new Date(h.createdAt).toLocaleDateString()}
              </div>
              <div className="mt-3 flex items-center justify-end gap-1 border-t border-line pt-3">
                <Button
                  variant="ghost"
                  onClick={() => {
                    setTesting(h.id);
                    test.mutate(h.id, { onSettled: () => setTesting(undefined) });
                  }}
                  disabled={testing === h.id}
                >
                  <RefreshCw className={clsx("h-3.5 w-3.5", testing === h.id && "animate-spin")} /> Test
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => fetchMetrics.mutate(h.id)}
                  disabled={fetchMetrics.isPending}
                >
                  <Activity className="h-3.5 w-3.5" /> Metrics
                </Button>
                <Confirm
                  title={`Provision Postgres on ${h.name}?`}
                  desc="Installs Docker if needed and starts a postgres:16-alpine container on port 5432."
                  confirmLabel="Provision"
                  onConfirm={() => provision.mutate({ id: h.id })}
                  trigger={
                    <Button variant="ghost" disabled={provision.isPending}>
                      <Database className="h-3.5 w-3.5" /> Provision
                    </Button>
                  }
                />
                <Confirm
                  title={`Remove ${h.name}?`}
                  desc="Removes the SSH registration. Running containers on the host are not touched."
                  confirmLabel="Remove"
                  destructive
                  onConfirm={() => remove.mutate(h.id)}
                  trigger={
                    <Button variant="ghost" className="hover:text-danger">
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  }
                />
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Add host">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            create.mutate({
              name: f.get("name"),
              host: f.get("host"),
              port: Number(f.get("port") || 22),
              sshUser: f.get("sshUser"),
              authType,
              secret: f.get("secret"),
            });
          }}
        >
          <Field label="Name">
            <Input name="name" required placeholder="prod-vps-1" />
          </Field>
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <Field label="Host">
                <Input name="host" required placeholder="203.0.113.10" />
              </Field>
            </div>
            <Field label="Port">
              <Input name="port" type="number" defaultValue={22} min={1} max={65535} />
            </Field>
          </div>
          <Field label="SSH user">
            <Input name="sshUser" required placeholder="root" />
          </Field>
          <Field label="Auth">
            <div className="flex gap-1 rounded-md border border-border bg-surface2 p-0.5">
              {(["password", "key"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setAuthType(t)}
                  className={clsx(
                    "flex-1 rounded px-2 py-1 text-[12px] transition-colors",
                    authType === t ? "bg-surface3 font-medium text-text" : "text-muted hover:text-text",
                  )}
                >
                  {t === "password" ? "Password" : "Private key"}
                </button>
              ))}
            </div>
          </Field>
          <Field label={authType === "password" ? "Password" : "Private key"}>
            {authType === "password" ? (
              <Input name="secret" type="password" required minLength={8} />
            ) : (
              <textarea
                name="secret"
                required
                minLength={8}
                rows={5}
                placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                className="w-full rounded-md border border-border bg-surface2 px-2.5 py-1.5 font-mono text-[12px] text-text outline-none transition-colors placeholder:text-faint focus:border-accent/50 focus:ring-2 focus:ring-accent/10"
              />
            )}
          </Field>
          {create.isError && <div className="text-[12px] text-danger">{(create.error as any).message}</div>}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" type="button" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={create.isPending}>{create.isPending ? "Adding…" : "Add host"}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={!!metrics} onClose={() => setMetrics(undefined)} title="Host metrics">
        {metrics && (
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-[12px] text-muted">
              {metrics.os ? <CheckCircle2 className="h-3.5 w-3.5 text-accent" /> : <XCircle className="h-3.5 w-3.5 text-danger" />}
              <span className="font-mono">{metrics.os || "unknown os"}</span>
            </div>
            <Card className="font-mono text-[12px]">
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 p-3">
                <span className="text-faint">cpu total</span>
                <span>{metrics.cpuTotal} jiffies</span>
                <span className="text-faint">cpu idle</span>
                <span>{metrics.cpuIdle} jiffies</span>
                <span className="text-faint">mem total</span>
                <span>{fmtKb(metrics.memTotalKb)}</span>
                <span className="text-faint">mem available</span>
                <span>{fmtKb(metrics.memAvailKb)}</span>
                <span className="text-faint">load 1m</span>
                <span>{metrics.load1}</span>
              </div>
            </Card>
            <div className="flex justify-end">
              <Button onClick={() => setMetrics(undefined)}>Done</Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!creds} onClose={() => setCreds(undefined)} title="Postgres credentials">
        <p className="mb-3 text-[12px] text-muted">
          {creds?.reused ? "Reused existing container. Password was rotated." : "Shown once. Store them now."}
        </p>
        {creds && (
          <Card className="font-mono text-[12px]">
            <div className="space-y-1 p-3">
              <div>host: {creds.server.host}</div>
              <div>port: {creds.server.port}</div>
              <div>user: {creds.credentials.user}</div>
              <div>password: {creds.credentials.password}</div>
              <div className="break-all pt-1 text-faint">{connString}</div>
            </div>
          </Card>
        )}
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="outline" onClick={() => navigator.clipboard.writeText(connString)}>
            <Copy className="h-3.5 w-3.5" /> Copy conn string
          </Button>
          <Button onClick={() => setCreds(undefined)}>Done</Button>
        </div>
      </Modal>
    </div>
  );
}
