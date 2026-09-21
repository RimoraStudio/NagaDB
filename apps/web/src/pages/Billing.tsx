import { useQuery } from "@tanstack/react-query";
import { Check, Minus } from "lucide-react";
import { get } from "../api";
import { Badge, Card, PageHeader, SkeletonRows } from "../components/ui";
import clsx from "clsx";

const fmt = (n: number) => (n >= Number.MAX_SAFE_INTEGER / 2 ? "∞" : String(n));
const price = (p: number) => (p < 0 ? "custom" : p === 0 ? "free" : `$${p}/mo`);
const FEATURES: [string, string][] = [
  ["imports", "Imports"],
  ["perServerScoping", "Scoped access"],
  ["ssoOidc", "SSO (OIDC)"],
  ["ssoSaml", "SSO (SAML)"],
  ["auditExport", "Audit export"],
  ["webhooks", "Webhooks"],
];

export function BillingPage() {
  const { data, isLoading, error } = useQuery({ queryKey: ["billing"], queryFn: () => get("/v1/billing"), retry: false });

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
  const trialDays = data.trialing
    ? Math.max(0, Math.ceil((new Date(data.trialEndsAt).getTime() - Date.now()) / 86400_000))
    : 0;
  const paidUntil = data.paidUntil ? new Date(data.paidUntil) : null;
  const paid = paidUntil && paidUntil.getTime() > Date.now();
  const usage = data.usage as Record<string, { used: number; max: number }>;

  return (
    <div>
      <PageHeader title="Billing" hint="Plan and usage for this organization." />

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
                <button
                  disabled={current}
                  title="Stripe checkout is not wired up yet"
                  className={clsx(
                    "mt-auto w-full rounded-md px-3 py-1.5 pt-1.5 text-[12px] font-medium transition-colors",
                    current
                      ? "mt-4 bg-surface3 text-muted opacity-50"
                      : "mt-4 border border-line text-muted hover:bg-panel disabled:opacity-40",
                  )}
                >
                  {current ? "Current plan" : p.id === "enterprise" ? "Contact sales" : "Upgrade"}
                </button>
              </Card>
            );
          })}
        </div>
      </div>

      <p className="mt-3 text-[11px] text-faint">
        Checkout and the customer portal will be enabled once Stripe is connected.
      </p>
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
