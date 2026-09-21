import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Trash2, Webhook } from "lucide-react";
import { del, get, post, isCommunity } from "../api";
import { Button, Card, Confirm, Empty, Field, Input, Modal, SkeletonRows } from "../components/ui";
import clsx from "clsx";

const TIERS = [
  { id: "free", name: "Free", price: "$0", period: "", blurb: "1 server, 10 databases" },
  { id: "team", name: "Team", price: "$49", period: "/mo", blurb: "5 servers, 200 databases" },
  { id: "business", name: "Business", price: "$199", period: "/mo", blurb: "25 servers, 2,000 databases" },
  { id: "enterprise", name: "Enterprise", price: "Custom", period: "", blurb: "Unlimited everything" },
] as const;

export function OrgPage() {
  const { data } = useQuery({ queryKey: ["org"], queryFn: () => get("/v1/org") });
  if (!data) return <SkeletonRows n={4} />;
  const { org, usage, limits } = data;
  const trialing = org.trialEndsAt && new Date(org.trialEndsAt) > new Date();

  const rows = [
    ["Servers", usage.servers, limits.maxServers],
    ["Databases", usage.databases, limits.maxDatabases],
    ["Members", usage.seats, limits.maxSeats],
    ["API keys", usage.apiClients, limits.maxApiClients],
    ["Imports / month", usage.importsThisMonth, limits.maxImportsPerMonth],
  ] as const;

  return (
    <div className="animate-in">
      <div className="mb-6">
        <h1 className="text-xl font-semibold tracking-tight">{org.name}</h1>
        <p className="mt-0.5 font-mono text-[12px] text-muted">nagadb/{org.slug}</p>
      </div>

      <div className={clsx("grid gap-6", isCommunity() ? "grid-cols-2" : "grid-cols-5")}>
        <Card className="col-span-2 p-5">
          <div className="mb-4 flex items-baseline justify-between">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-faint">Usage</div>
            <span className="font-mono text-[10px] text-faint">{org.slug}</span>
          </div>
          <div className="space-y-4">
            {rows.map(([label, used, max]) => {
              const pct = max >= 1e15 ? 0 : Math.min(100, (used / max) * 100);
              const near = pct >= 80;
              return (
                <div key={label}>
                  <div className="mb-1.5 flex items-baseline justify-between text-[13px]">
                    <span className="text-muted">{label}</span>
                    <span className={clsx("font-mono text-[12px]", near ? "text-warn" : "text-text")}>
                      {used}
                      <span className="text-faint"> / {max >= 1e15 ? "∞" : max}</span>
                    </span>
                  </div>
                  <div className="h-1 overflow-hidden rounded-full bg-surface3">
                    <div
                      className={clsx("h-full rounded-full transition-all", near ? "bg-warn" : "bg-accent")}
                      style={{ width: `${Math.max(pct, used > 0 ? 3 : 0)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        {!isCommunity() && (
        <div className="col-span-3">
          <div className="mb-3 flex items-baseline justify-between">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-faint">Plan</div>
            {trialing && (
              <span className="text-[12px] text-warn">
                trial ends {new Date(org.trialEndsAt).toLocaleDateString()}
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            {TIERS.map((t) => {
              const current = org.plan === t.id;
              return (
                <Card
                  key={t.id}
                  className={clsx("relative p-4 transition-colors", current && "border-accent/40 bg-accent-dim/30")}
                >
                  {current && (
                    <span className="absolute right-3 top-3 rounded bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-[#0a1510]">
                      CURRENT
                    </span>
                  )}
                  <div className="text-[13px] font-medium text-muted">{t.name}</div>
                  <div className="mt-1 font-mono text-xl font-semibold tracking-tight">
                    {t.price}
                    <span className="text-[12px] font-normal text-faint">{t.period}</span>
                  </div>
                  <div className="mt-1 text-[12px] text-faint">{t.blurb}</div>
                  {!current && (
                    <Button variant="outline" className="mt-3 w-full justify-center" disabled title="Stripe billing lands next">
                      {t.id === "enterprise" ? "Contact us" : "Upgrade"}
                    </Button>
                  )}
                </Card>
              );
            })}
          </div>
          <div className="mt-3 flex items-center gap-2 text-[12px] text-faint">
            <Check className="h-3.5 w-3.5 text-accent" />
            Annual billing takes two months off. Stripe checkout is wired up next.
          </div>
        </div>
        )}
      </div>

      <div className="mt-6">
        <WebhooksCard />
      </div>
    </div>
  );
}

function WebhooksCard() {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [secret, setSecret] = useState<string>();
  const { data: hooks } = useQuery({ queryKey: ["webhooks"], queryFn: () => get("/v1/notifications/webhooks") });
  const invalidate = () => qc.invalidateQueries({ queryKey: ["webhooks"] });

  const create = useMutation({
    mutationFn: (url: string) => post("/v1/notifications/webhooks", { url }),
    onSuccess: (w: any) => {
      setAdding(false);
      setSecret(w.secret);
      invalidate();
    },
  });
  const remove = useMutation({ mutationFn: (id: string) => del(`/v1/notifications/webhooks/${id}`), onSuccess: invalidate });

  return (
    <Card className="p-5">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-faint">Webhooks</div>
          <p className="mt-1 text-[12px] text-muted">
            Every notification is POSTed to these endpoints, signed with <span className="font-mono">x-nagadb-signature</span>.
          </p>
        </div>
        <Button variant="outline" onClick={() => setAdding(true)}>Add endpoint</Button>
      </div>

      {secret && (
        <div className="mb-4 flex items-center gap-2 rounded-md border border-accent/30 bg-accent-dim/40 px-3 py-2">
          <span className="text-[12px] text-muted">Signing secret (shown once):</span>
          <code className="flex-1 truncate font-mono text-[12px] text-text">{secret}</code>
          <button
            onClick={() => navigator.clipboard.writeText(secret)}
            aria-label="Copy secret"
            className="text-muted transition-colors hover:text-text"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
          <button onClick={() => setSecret(undefined)} className="text-[11px] text-faint hover:text-muted">dismiss</button>
        </div>
      )}

      {!hooks?.length ? (
        <Empty
          icon={<Webhook className="h-5 w-5" />}
          title="No webhook endpoints"
          hint="Add an endpoint URL to receive notifications as signed HTTP POSTs."
        />
      ) : (
        <div className="divide-y divide-border/60 rounded-lg border border-border">
          {hooks.map((w: any) => (
            <div key={w.id} className="flex items-center gap-3 px-3 py-2.5">
              <span className={clsx("h-1.5 w-1.5 rounded-full", w.enabled ? "bg-accent" : "bg-faint")} />
              <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-text">{w.url}</span>
              <span className="font-mono text-[10px] text-faint">
                {new Date(w.createdAt).toLocaleDateString()}
              </span>
              <Confirm
                title="Delete webhook?"
                desc={`Notifications will no longer be delivered to ${w.url}.`}
                confirmLabel="Delete"
                destructive
                onConfirm={() => remove.mutate(w.id)}
                trigger={
                  <Button variant="ghost" className="hover:text-danger">
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                }
              />
            </div>
          ))}
        </div>
      )}

      <Modal open={adding} onClose={() => setAdding(false)} title="Add webhook endpoint">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate(new FormData(e.currentTarget).get("url") as string);
          }}
        >
          <Field label="Endpoint URL">
            <Input name="url" required type="url" placeholder="https://example.com/hooks/nagadb" />
          </Field>
          <p className="text-[12px] text-muted">
            Payloads are signed with HMAC-SHA256. Verify with the secret shown after creation.
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" type="button" onClick={() => setAdding(false)}>Cancel</Button>
            <Button disabled={create.isPending}>{create.isPending ? "Adding…" : "Add endpoint"}</Button>
          </div>
        </form>
      </Modal>
    </Card>
  );
}


