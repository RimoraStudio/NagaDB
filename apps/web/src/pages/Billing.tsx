import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Minus, RefreshCw } from "lucide-react";
import QRCode from "qrcode";
import { toast } from "sonner";
import { get, isCommunity, post } from "../api";
import { Badge, Button, Card, Confirm, Modal, PageHeader, SkeletonRows } from "../components/ui";
import clsx from "clsx";

const fmt = (n: number) => (n >= Number.MAX_SAFE_INTEGER / 2 ? "∞" : String(n));
const price = (p: number) => (p < 0 ? "custom" : p === 0 ? "free" : `$${p}/mo`);
const PLAN_ORDER = ["free", "team", "business", "enterprise"];
const FEATURES: [string, string][] = [
  ["imports", "Imports"],
  ["perServerScoping", "Scoped access"],
  ["ssoOidc", "SSO (OIDC)"],
  ["ssoSaml", "SSO (SAML)"],
  ["auditExport", "Audit export"],
  ["webhooks", "Webhooks"],
];

type Checkout = { paymentId: string; qr: string; billNumber: string; expiresAt: string; amount: number };
type CheckoutStatus = { status: string; paidUntil?: string | null; expiresAt?: string | null; plan?: string | null };

function CheckoutModal({ plan, resumeId, onClose }: { plan: string; resumeId?: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const [qrUrl, setQrUrl] = useState("");
  const [status, setStatus] = useState("pending");
  const [now, setNow] = useState(Date.now());
  const stopped = useRef(false);

  const create = useMutation({
    mutationFn: () => post<Checkout>("/v1/billing/checkout", { plan }),
    onSuccess: async (c) => {
      setCheckout(c);
      setStatus("pending");
      setQrUrl(await QRCode.toDataURL(c.qr, { width: 220, margin: 1 }));
    },
    onError: (e: any) => toast.error(e.message ?? "Checkout failed", { description: e.code }),
  });

  useEffect(() => {
    if (resumeId) {
      get<CheckoutStatus>(`/v1/billing/checkout/${resumeId}`)
        .then((s) => setStatus(s.status))
        .catch((e: any) => toast.error(e.message ?? "Request failed", { description: e.code }));
    } else {
      create.mutate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const checkNow = useMutation({
    mutationFn: (id: string) => post<CheckoutStatus>(`/v1/billing/checkout/${id}/check`),
    onSuccess: (s) => {
      setStatus(s.status);
      if (s.status === "paid") onPaid();
    },
    onError: (e: any) => toast.error(e.message ?? "Check failed", { description: e.code }),
  });

  const onPaid = () => {
    stopped.current = true;
    toast.success("Payment confirmed. Plan upgraded.");
    qc.invalidateQueries({ queryKey: ["billing"] });
    qc.invalidateQueries({ queryKey: ["org"] });
  };

  const paymentId = checkout?.paymentId ?? resumeId;
  const expiresAt = checkout?.expiresAt ? new Date(checkout.expiresAt).getTime() : null;

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!paymentId || status !== "pending") return;
    const t = setInterval(() => {
      if (stopped.current) return;
      get<CheckoutStatus>(`/v1/billing/checkout/${paymentId}`)
        .then((s) => {
          setStatus(s.status);
          if (s.status === "paid") onPaid();
        })
        .catch(() => {});
    }, 15_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paymentId, status]);

  useEffect(() => {
    if (expiresAt && now > expiresAt && status === "pending") setStatus("expired");
  }, [now, expiresAt, status]);

  const remainMs = expiresAt ? Math.max(0, expiresAt - now) : 0;
  const countdown = `${String(Math.floor(remainMs / 60000)).padStart(2, "0")}:${String(Math.floor((remainMs % 60000) / 1000)).padStart(2, "0")}`;

  const regenerate = () => {
    stopped.current = false;
    setCheckout(null);
    setQrUrl("");
    setStatus("pending");
    create.mutate();
  };

  return (
    <Modal open onClose={onClose} title={`Checkout · ${plan}`}>
      <div className="space-y-4">
        {status === "paid" ? (
          <div className="flex flex-col items-center gap-2 py-6">
            <Badge tone="ok">paid</Badge>
            <div className="text-[13px] text-muted">Payment confirmed. Your plan was upgraded.</div>
            <Button onClick={onClose}>Done</Button>
          </div>
        ) : (
          <>
            {qrUrl ? (
              <div className="flex justify-center">
                <img src={qrUrl} alt="KHQR payment code" className="h-52 w-52 rounded-md bg-white p-2" />
              </div>
            ) : resumeId ? (
              <div className="rounded-lg border border-line bg-panel px-4 py-6 text-center text-[13px] text-muted">
                QR expired for this checkout. Status updates below.
              </div>
            ) : (
              <div className="flex h-52 items-center justify-center">
                {create.isPending ? (
                  <Loader2 className="h-5 w-5 animate-spin text-faint" />
                ) : (
                  <span className="text-[13px] text-faint">Could not generate QR.</span>
                )}
              </div>
            )}
            {checkout && (
              <div className="grid grid-cols-3 gap-3 text-center">
                {[
                  ["Bill ref", checkout.billNumber],
                  ["Amount", `$${(checkout.amount / 100).toFixed(2)}`],
                  ["Expires in", status === "expired" ? "expired" : countdown],
                ].map(([k, v]) => (
                  <div key={k}>
                    <div className="text-[11px] font-medium uppercase tracking-wide text-faint">{k}</div>
                    <div className="mt-0.5 font-mono text-[13px] tabular-nums text-text">{v}</div>
                  </div>
                ))}
              </div>
            )}
            {status === "pending" ? (
              <div className="flex items-center justify-center gap-2 text-[12.5px] text-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                Waiting for payment… scan with any Bakong app.
              </div>
            ) : status === "expired" ? (
              <div className="text-center text-[12.5px] text-warn">This QR expired. Generate a new one to retry.</div>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              {status === "expired" || (!checkout && !create.isPending && !resumeId) ? (
                <Button onClick={regenerate} disabled={create.isPending}>
                  <RefreshCw className="h-3.5 w-3.5" /> New QR
                </Button>
              ) : (
                <Button onClick={() => paymentId && checkNow.mutate(paymentId)} disabled={checkNow.isPending || !paymentId}>
                  {checkNow.isPending ? "Checking…" : "I've paid. Check now"}
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

export function BillingPage() {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["billing"], queryFn: () => get("/v1/billing"), retry: false });
  const [checkoutPlan, setCheckoutPlan] = useState<{ plan: string; resumeId?: string } | null>(null);
  const community = isCommunity();

  const checkPending = useMutation({
    mutationFn: (id: string) => post(`/v1/billing/checkout/${id}/check`),
    onSuccess: (s: any) => {
      if (s.status === "paid") toast.success("Payment confirmed. Plan upgraded.");
      else toast.info(`Payment is ${s.status}.`);
      qc.invalidateQueries({ queryKey: ["billing"] });
      qc.invalidateQueries({ queryKey: ["org"] });
    },
    onError: (e: any) => toast.error(e.message ?? "Check failed", { description: e.code }),
  });

  const changePlan = useMutation({
    mutationFn: (p: string) => post("/v1/billing/change-plan", { plan: p }),
    onSuccess: (_r, p) => {
      toast.success(`Plan changed to ${p}`);
      qc.invalidateQueries({ queryKey: ["billing"] });
      qc.invalidateQueries({ queryKey: ["org"] });
    },
    onError: (e: any) => toast.error(e.message ?? "Change failed", { description: e.code }),
  });

  if (error)
    return (
      <div>
        <PageHeader title="Billing" />
        <div className="rounded-lg border border-danger/25 bg-danger/10 px-4 py-3 text-[13px] text-danger">
          {(error as any).message}
        </div>
      </div>
    );
  if (isLoading || !data) return <SkeletonRows n={4} />;

  const plan = data.effectivePlan ?? data.plan;
  const planIdx = PLAN_ORDER.indexOf(plan);
  const trialDays = data.trialing
    ? Math.max(0, Math.ceil((new Date(data.trialEndsAt).getTime() - Date.now()) / 86400_000))
    : 0;
  const paidUntil = data.paidUntil ? new Date(data.paidUntil) : null;
  const paid = paidUntil && paidUntil.getTime() > Date.now();
  const usage = data.usage as Record<string, { used: number; max: number }>;
  const pending = data.pendingCheckout as { paymentId: string; plan: string; amount: number; expiresAt: string } | null;

  return (
    <div>
      <PageHeader title="Billing" hint="Plan and usage for this organization." />

      {pending && !community && (
        <div className="mb-4 flex items-center justify-between rounded-lg border border-warn/25 bg-warn/10 px-4 py-3 text-[13px]">
          <span className="text-warn">
            Pending KHQR checkout for <span className="font-medium capitalize">{pending.plan}</span> ($
            {(pending.amount / 100).toFixed(2)}). Expires {new Date(pending.expiresAt).toLocaleTimeString()}.
          </span>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => checkPending.mutate(pending.paymentId)} disabled={checkPending.isPending}>
              Check now
            </Button>
            <Button variant="outline" onClick={() => setCheckoutPlan({ plan: pending.plan, resumeId: pending.paymentId })}>
              View
            </Button>
          </div>
        </div>
      )}

      <Card className="px-4 py-3">
        <div className="flex items-stretch gap-6 text-[13px]">
          <div className="grid w-80 shrink-0 grid-cols-2 gap-x-6 gap-y-3 border-r border-line/60 pr-6">
            <div className="col-span-2">
              <div className="text-[11px] font-medium uppercase tracking-wide text-faint">Plan</div>
              <div className="mt-0.5 flex items-center gap-2">
                <span className="text-[15px] font-semibold capitalize">{plan}</span>
                <span className="font-mono text-[13px] text-muted">{price(data.price)}</span>
                {trialDays > 0 && <Badge tone="warn">trial {trialDays}d</Badge>}
                {paid && <Badge tone="ok">paid</Badge>}
              </div>
            </div>
            {[
              ["Payment", data.stripeConnected ? "Stripe" : paidUntil ? "manual" : "none"],
              ["Paid until", paidUntil ? paidUntil.toLocaleDateString() : "—"],
              ["Retention", data.auditRetentionDays >= Number.MAX_SAFE_INTEGER / 2 ? "∞" : `${data.auditRetentionDays}d`],
              ["Concurrency", `×${data.maxConcurrentImports}`],
              ["Member since", new Date(data.createdAt).toLocaleDateString()],
              ["Trial ends", data.trialEndsAt ? new Date(data.trialEndsAt).toLocaleDateString() : "—"],
            ].map(([k, v]) => (
              <div key={k}>
                <div className="text-[11px] font-medium uppercase tracking-wide text-faint">{k}</div>
                <div className="mt-0.5 font-mono text-[13px] tabular-nums text-muted">{v}</div>
              </div>
            ))}
          </div>
          <div className="grid flex-1 grid-cols-5 gap-x-5">
            {Object.entries(usage).map(([k, u]) => (
              <UsageRing
                key={k}
                label={k.replace(/([A-Z])/g, " $1").replace("This Month", "/mo")}
                used={u.used}
                max={u.max}
              />
            ))}
          </div>
        </div>
      </Card>

      <div className="mt-6">
        <div className="mb-2 flex items-center justify-between">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-faint">Plans</div>
          <div className="text-[11px] text-faint">billed monthly per organization</div>
        </div>
        <div className="grid grid-cols-4 gap-3">
          {(data.plans as any[]).map((p) => {
            const current = p.id === plan;
            const upgrade = PLAN_ORDER.indexOf(p.id) > planIdx && p.price >= 0;
            const L = p.limits;
            return (
              <Card key={p.id} className={clsx("flex flex-col p-4", current && "ring-1 ring-accent/40")}>
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold capitalize">{p.id}</span>
                  {current && <Badge tone="ok">current</Badge>}
                </div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums">{price(p.price)}</div>
                <div className="mt-3 space-y-1.5 border-t border-line/60 pt-3 font-mono text-[12px] tabular-nums">
                  {[
                    ["servers", L.maxServers],
                    ["databases", L.maxDatabases],
                    ["seats", L.maxSeats],
                    ["api keys", L.maxApiClients],
                    ["imports/mo", L.maxImportsPerMonth],
                    ["audit", L.auditRetentionDays >= Number.MAX_SAFE_INTEGER / 2 ? Number.MAX_SAFE_INTEGER : L.auditRetentionDays],
                  ].map(([label, v]) => (
                    <div key={label as string} className="flex justify-between text-muted">
                      <span>{label}</span>
                      <span className="text-text">
                        {label === "audit" && v !== Number.MAX_SAFE_INTEGER ? `${v}d` : fmt(v as number)}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="mt-3 space-y-1 border-t border-line/60 pt-3">
                  {FEATURES.map(([f, label]) => (
                    <div
                      key={f}
                      className={clsx("flex items-center gap-1.5 text-[12px]", L.features[f] ? "text-text" : "text-faint/60")}
                    >
                      {L.features[f] ? <Check className="h-3 w-3 text-accent" /> : <Minus className="h-3 w-3" />}
                      {label}
                    </div>
                  ))}
                </div>
                {current ? (
                  <button disabled className="mt-4 w-full rounded-md bg-surface3 px-3 py-1.5 text-[12px] font-medium text-muted opacity-50">
                    Current plan
                  </button>
                ) : community ? (
                  <button
                    disabled
                    title="Plans are free in the community edition"
                    className="mt-4 w-full rounded-md border border-line px-3 py-1.5 text-[12px] font-medium text-muted opacity-40"
                  >
                    Free
                  </button>
                ) : p.id === "enterprise" ? (
                  <button disabled title="Contact sales" className="mt-4 w-full rounded-md border border-line px-3 py-1.5 text-[12px] font-medium text-muted opacity-40">
                    Contact sales
                  </button>
                ) : upgrade ? (
                  <button
                    onClick={() => setCheckoutPlan({ plan: p.id })}
                    className="mt-4 w-full rounded-md bg-accent/15 px-3 py-1.5 text-[12px] font-medium text-accent transition-colors hover:bg-accent/25"
                  >
                    Upgrade
                  </button>
                ) : (
                  <Confirm
                    trigger={
                      <button className="mt-4 w-full rounded-md border border-line px-3 py-1.5 text-[12px] font-medium text-muted transition-colors hover:bg-panel">
                        Downgrade
                      </button>
                    }
                    title={`Downgrade to ${p.id}?`}
                    desc="Limits change immediately. Existing resources are kept but new ones may be blocked until you're under the limit."
                    confirmLabel="Downgrade"
                    onConfirm={() => changePlan.mutate(p.id)}
                  />
                )}
              </Card>
            );
          })}
        </div>
      </div>

      <p className="mt-3 text-[11px] text-faint">
        Pay with any Bakong-compatible app. Upgrades activate automatically once the payment clears.
      </p>

      {checkoutPlan && (
        <CheckoutModal plan={checkoutPlan.plan} resumeId={checkoutPlan.resumeId} onClose={() => setCheckoutPlan(null)} />
      )}
    </div>
  );
}

function UsageRing({ label, used, max }: { label: string; used: number; max: number }) {
  const unlim = max >= Number.MAX_SAFE_INTEGER / 2;
  const pct = unlim ? 0 : Math.min(1, used / Math.max(1, max));
  const r = 15;
  const c = 2 * Math.PI * r;
  const danger = !unlim && pct > 0.9;
  return (
    <div className="flex items-center gap-3">
      <svg viewBox="0 0 40 40" className="h-12 w-12 -rotate-90">
        <circle cx="20" cy="20" r={r} fill="none" strokeWidth="3.5" className="stroke-surface3" />
        <circle
          cx="20"
          cy="20"
          r={r}
          fill="none"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeDasharray={`${pct * c} ${c}`}
          className={danger ? "stroke-danger" : "stroke-accent"}
        />
      </svg>
      <div className="min-w-0">
        <div className="truncate text-[11px] font-medium uppercase tracking-wide text-faint">{label}</div>
        <div className={clsx("font-mono text-[14px] tabular-nums", danger && "text-danger")}>
          {used}
          <span className="text-faint">/{unlim ? "∞" : max}</span>
        </div>
        <div className="font-mono text-[11px] tabular-nums text-faint">{unlim ? "unlimited" : `${Math.round(pct * 100)}%`}</div>
      </div>
    </div>
  );
}
