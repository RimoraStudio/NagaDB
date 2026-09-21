import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, get } from "../api";
import { Badge, Button, Card, Field, Input, PageHeader, SkeletonRows } from "../components/ui";

const NUM_FIELDS: { key: string; label: string }[] = [
  { key: "maxServers", label: "Max servers" },
  { key: "maxDatabases", label: "Max databases" },
  { key: "maxSeats", label: "Max seats" },
  { key: "maxApiClients", label: "Max API clients" },
  { key: "maxImportsPerMonth", label: "Imports / month" },
  { key: "auditRetentionDays", label: "Audit retention (days)" },
  { key: "maxConcurrentImports", label: "Concurrent imports" },
];

const FEATURE_FIELDS: { key: string; label: string }[] = [
  { key: "imports", label: "Imports" },
  { key: "perServerScoping", label: "Per-server scoping" },
  { key: "ssoOidc", label: "SSO OIDC" },
  { key: "ssoSaml", label: "SSO SAML" },
  { key: "auditExport", label: "Audit export" },
  { key: "webhooks", label: "Webhooks" },
];

const INF = Number.MAX_SAFE_INTEGER;

function PlanCard({ plan, limits, overridden }: { plan: string; limits: any; overridden: boolean }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<Record<string, string>>(() =>
    Object.fromEntries(NUM_FIELDS.map((f) => [f.key, String(limits[f.key])])),
  );
  const [features, setFeatures] = useState<Record<string, boolean>>({ ...limits.features });
  const [dirty, setDirty] = useState(false);

  const save = useMutation({
    mutationFn: (body: any) => api(`/v1/admin/plans/${plan}`, { method: "PUT", body: JSON.stringify(body) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-plans"] });
      setDirty(false);
      toast.success(`Plan ${plan} updated`);
    },
    onError: (e: any) => toast.error(e.message ?? "Request failed", { description: e.code }),
  });

  const submit = () => {
    const nums: Record<string, number> = {};
    for (const f of NUM_FIELDS) {
      const n = Number(form[f.key]);
      if (!Number.isInteger(n) || n < 0) {
        toast.error(`${f.label} must be a non-negative integer`);
        return;
      }
      nums[f.key] = n;
    }
    save.mutate({ limits: { ...nums, features } });
  };

  return (
    <Card className="p-5">
      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[14px] font-semibold text-text">{plan}</span>
          {overridden && <Badge tone="warn">custom</Badge>}
        </div>
        <div className="flex gap-2">
          {overridden && (
            <Button variant="ghost" disabled={save.isPending} onClick={() => save.mutate({ reset: true })}>
              Reset override
            </Button>
          )}
          <Button variant="outline" disabled={save.isPending || !dirty} onClick={submit}>
            Save
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {NUM_FIELDS.map((f) => (
          <Field key={f.key} label={f.label} hint={Number(form[f.key]) >= INF ? "unlimited" : undefined}>
            <Input
              type="number"
              min="0"
              step="1"
              value={form[f.key]}
              onChange={(e) => {
                setForm({ ...form, [f.key]: e.target.value });
                setDirty(true);
              }}
              className="font-mono"
            />
          </Field>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2">
        {FEATURE_FIELDS.map((f) => (
          <label key={f.key} className="flex cursor-pointer items-center gap-2 text-[12.5px] text-muted">
            <input
              type="checkbox"
              checked={!!features[f.key]}
              onChange={(e) => {
                setFeatures({ ...features, [f.key]: e.target.checked });
                setDirty(true);
              }}
              className="h-3.5 w-3.5 accent-[#3ddc84]"
            />
            {f.label}
          </label>
        ))}
      </div>
    </Card>
  );
}

export function AdminPlansPage() {
  const { data } = useQuery({ queryKey: ["admin-plans"], queryFn: () => get("/v1/admin/plans") });
  return (
    <div className="animate-in">
      <PageHeader title="Plan limits" hint="Override shared plan defaults. Changes apply to limit checks immediately." />
      {!data ? (
        <Card className="p-5">
          <SkeletonRows n={3} />
        </Card>
      ) : (
        <div className="space-y-4">
          {data.map((p: any) => (
            <PlanCard key={`${p.plan}:${p.overridden}`} plan={p.plan} limits={p.limits} overridden={p.overridden} />
          ))}
        </div>
      )}
    </div>
  );
}
