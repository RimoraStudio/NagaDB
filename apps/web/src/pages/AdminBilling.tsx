import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BadgeDollarSign, CheckCircle2, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { del, get, patch, post } from "../api";
import { Badge, Button, Card, Confirm, Field, Input, Modal, PageHeader, Select, SkeletonRows, Stat, Table } from "../components/ui";

const CURRENCIES = ["USD", "KHR"];
const METHODS = ["aba", "wing", "bakong", "cash", "comp", "other"];
const PLANS = ["free", "team", "business", "enterprise"];
const PLAN_PRICE: Record<string, number> = { free: 0, team: 49, business: 199, enterprise: -1 };

export const fmtDate = (d: any) => (d ? new Date(d).toLocaleDateString() : "—");
export const fmtAmount = (p: any) =>
  p.currency === "KHR" ? `${(p.amount / 100).toLocaleString()} KHR` : `$${(p.amount / 100).toFixed(2)}`;

const toDateInput = (d: any) => {
  if (!d) return "";
  const dt = new Date(d);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
};

export function PaymentModal({
  open,
  onClose,
  org,
  payment,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  org: { id: string; name: string };
  payment?: any;
  onSaved: () => void;
}) {
  const editing = !!payment;
  const [form, setForm] = useState({
    amount: "",
    currency: "USD",
    method: "aba",
    periodDays: "30",
    periodEndsAt: "",
    note: "",
  });
  const [loaded, setLoaded] = useState(false);
  if (open && !loaded) {
    setLoaded(true);
    setForm(
      editing
        ? {
            amount: (payment.amount / 100).toString(),
            currency: payment.currency,
            method: payment.method,
            periodDays: "30",
            periodEndsAt: toDateInput(payment.periodEndsAt),
            note: payment.note ?? "",
          }
        : { amount: "", currency: "USD", method: "aba", periodDays: "30", periodEndsAt: "", note: "" },
    );
  }
  if (!open && loaded) setLoaded(false);

  const save = useMutation({
    mutationFn: () =>
      editing
        ? patch(`/v1/admin/payments/${payment.id}`, {
            amount: Math.round(Number(form.amount) * 100),
            currency: form.currency,
            method: form.method,
            periodEndsAt: form.periodEndsAt ? new Date(`${form.periodEndsAt}T23:59:59`).toISOString() : undefined,
            note: form.note || null,
          })
        : post(`/v1/admin/orgs/${org.id}/payments`, {
            amount: Math.round(Number(form.amount) * 100),
            currency: form.currency,
            method: form.method,
            periodDays: Number(form.periodDays),
            note: form.note || undefined,
          }),
    onSuccess: () => {
      toast.success(editing ? "Payment updated" : "Payment recorded");
      onSaved();
      onClose();
    },
    onError: (e: any) => toast.error(e.message ?? "Request failed", { description: e.code }),
  });

  return (
    <Modal open={open} onClose={onClose} title={editing ? `Edit payment · ${org.name}` : `Record payment for ${org.name}`}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label={`Amount (${form.currency === "KHR" ? "៛" : "$"})`} hint="Major units. Stored as cents.">
            <Input
              type="number"
              min="0.01"
              step="0.01"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
              required
              autoFocus
            />
          </Field>
          <Field label="Currency">
            <Select value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </Select>
          </Field>
          <Field label="Method">
            <Select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
              {METHODS.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </Select>
          </Field>
          {editing ? (
            <Field label="Paid until">
              <Input
                type="date"
                value={form.periodEndsAt}
                onChange={(e) => setForm({ ...form, periodEndsAt: e.target.value })}
                required
              />
            </Field>
          ) : (
            <Field label="Period (days)">
              <Input
                type="number"
                min="1"
                max="3700"
                value={form.periodDays}
                onChange={(e) => setForm({ ...form, periodDays: e.target.value })}
                required
              />
            </Field>
          )}
        </div>
        <Field label="Note">
          <Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Optional" />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending || !form.amount || (!editing && !form.periodDays) || (editing && !form.periodEndsAt)}>
            {editing ? "Save" : "Record"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function DeletePaymentConfirm({ payment, onDeleted }: { payment: any; onDeleted: () => void }) {
  const remove = useMutation({
    mutationFn: () => del(`/v1/admin/payments/${payment.id}`),
    onSuccess: () => {
      toast.success("Payment deleted");
      onDeleted();
    },
    onError: (e: any) => toast.error(e.message ?? "Request failed", { description: e.code }),
  });
  return (
    <Confirm
      trigger={
        <Button variant="ghost" className="px-1.5" aria-label="Delete payment">
          <Trash2 className="h-3.5 w-3.5 text-danger" />
        </Button>
      }
      title="Delete payment?"
      desc={`${fmtAmount(payment)} via ${payment.method}. This cannot be undone.`}
      confirmLabel="Delete"
      destructive
      onConfirm={() => remove.mutate()}
    />
  );
}

export function SubscribeModal({
  open,
  onClose,
  org,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  org: { id: string; name: string };
  onSaved: () => void;
}) {
  const [form, setForm] = useState({ plan: "team", amount: "49", currency: "USD", method: "aba", periodDays: "30", note: "" });
  const [loaded, setLoaded] = useState(false);
  if (open && !loaded) {
    setLoaded(true);
    setForm({ plan: "team", amount: "49", currency: "USD", method: "aba", periodDays: "30", note: "" });
  }
  if (!open && loaded) setLoaded(false);

  const pickPlan = (plan: string) => {
    const p = PLAN_PRICE[plan];
    setForm({ ...form, plan, amount: p >= 0 ? String(p) : form.amount });
  };

  const save = useMutation({
    mutationFn: () =>
      post(`/v1/admin/orgs/${org.id}/subscribe`, {
        plan: form.plan,
        amount: Math.round(Number(form.amount || "0") * 100),
        currency: form.currency,
        method: form.method,
        periodDays: Number(form.periodDays),
        note: form.note || undefined,
      }),
    onSuccess: () => {
      toast.success(`${org.name} → ${form.plan}`);
      onSaved();
      onClose();
    },
    onError: (e: any) => toast.error(e.message ?? "Request failed", { description: e.code }),
  });

  return (
    <Modal open={open} onClose={onClose} title={`Sell a plan to ${org.name}`}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="Plan" hint="Sets the org's plan, clears any trial, and records the payment.">
          <Select value={form.plan} onChange={(e) => pickPlan(e.target.value)}>
            {PLANS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={`Amount (${form.currency === "KHR" ? "៛" : "$"})`} hint={form.plan === "free" ? "No payment recorded for free." : "0 = comp, no payment row."}>
            <Input type="number" min="0" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </Field>
          <Field label="Currency">
            <Select value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </Select>
          </Field>
          <Field label="Method">
            <Select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
              {METHODS.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </Select>
          </Field>
          <Field label="Period (days)">
            <Input type="number" min="1" max="3700" value={form.periodDays} onChange={(e) => setForm({ ...form, periodDays: e.target.value })} />
          </Field>
        </div>
        <Field label="Note">
          <Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Optional" />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {form.plan === "free" || Number(form.amount) === 0 ? "Assign plan" : "Charge & assign"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

const PAYMENT_TONE: Record<string, "ok" | "warn" | "neutral"> = { paid: "ok", pending: "warn", expired: "neutral" };

export function ConfirmPaymentButton({ payment, onDone }: { payment: any; onDone: () => void }) {
  const confirm = useMutation({
    mutationFn: () => post(`/v1/admin/payments/${payment.id}/confirm`),
    onSuccess: () => {
      toast.success("Payment confirmed");
      onDone();
    },
    onError: (e: any) => toast.error(e.message ?? "Request failed", { description: e.code }),
  });
  return (
    <Confirm
      trigger={
        <Button variant="ghost" className="px-1.5" aria-label="Confirm payment" title="Confirm payment">
          <CheckCircle2 className="h-3.5 w-3.5 text-accent" />
        </Button>
      }
      title="Confirm payment?"
      desc={`Marks ${fmtAmount(payment)} (${payment.plan ?? "no plan"}) as paid and activates the org's plan.`}
      confirmLabel="Confirm"
      onConfirm={() => confirm.mutate()}
    />
  );
}

export function AdminBillingPage() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["admin-billing"], queryFn: () => get("/v1/admin/billing") });
  const { data: payments } = useQuery({ queryKey: ["admin-payments"], queryFn: () => get("/v1/admin/payments?limit=100") });
  const [payModal, setPayModal] = useState<{ org: { id: string; name: string }; payment?: any } | null>(null);
  const [subModal, setSubModal] = useState<{ id: string; name: string } | null>(null);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["admin-billing"] });
    qc.invalidateQueries({ queryKey: ["admin-payments"] });
  };

  const summary = data?.summary;
  const now = Date.now();

  return (
    <div className="animate-in">
      <PageHeader title="Billing" hint="Plans, trials, and manually recorded payments.">
        <Link to="/admin/plans">
          <Button variant="outline">Edit plan limits</Button>
        </Link>
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-8">
        <Stat label="Orgs" value={summary?.totalOrgs ?? "…"} />
        <Stat label="Paying" value={summary?.paidOrgs ?? "…"} />
        <Stat label="Trialing" value={summary?.trialOrgs ?? "…"} />
        {PLANS.map((p) => (
          <Stat key={p} label={p} value={summary?.planCounts?.[p] ?? 0} sub="orgs" />
        ))}
      </div>

      <Card className="mt-6 p-5">
        <div className="mb-3 text-[13px] font-semibold text-text">Organizations</div>
        {!data ? (
          <SkeletonRows n={3} />
        ) : (
          <Table head={["Organization", "Plan", "Paid until", "Trial ends", "Members", "Usage", ""]}>
            {data.orgs.map((o: any) => {
              const paid = o.paidUntil ? new Date(o.paidUntil) : null;
              const expired = paid && paid.getTime() < now;
              const trial = o.trialEndsAt ? new Date(o.trialEndsAt) : null;
              const trialActive = trial && trial.getTime() > now;
              return (
                <tr key={o.id} className="border-t border-border/60">
                  <td className="px-3 py-2 font-medium text-text">
                    <Link to="/admin/orgs/$id" params={{ id: o.id }} className="hover:text-accent hover:underline">
                      {o.name}
                    </Link>
                  </td>
                  <td className="px-3 py-2">
                    <Badge tone="neutral">{o.plan}</Badge>
                  </td>
                  <td className="px-3 py-2">
                    {paid ? (
                      <span className={expired ? "font-mono text-[12px] text-warn" : "font-mono text-[12px] text-muted"}>
                        {fmtDate(paid)}
                        {expired && " · expired"}
                      </span>
                    ) : (
                      <span className="text-[12px] text-faint">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {trial ? (
                      <Badge tone={trialActive ? "ok" : "warn"}>{fmtDate(trial)}</Badge>
                    ) : (
                      <span className="text-[12px] text-faint">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-[12px] text-muted">{o.members}</td>
                  <td className="px-3 py-2 font-mono text-[12px] text-muted">
                    {o.databases} db / {o.servers} srv
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="flex justify-end gap-1">
                      <Button
                        variant="ghost"
                        className="px-1.5"
                        aria-label="Sell plan"
                        title="Sell plan"
                        onClick={() => setSubModal({ id: o.id, name: o.name })}
                      >
                        <BadgeDollarSign className="h-3.5 w-3.5 text-accent" />
                      </Button>
                      <Button
                        variant="ghost"
                        className="px-1.5"
                        aria-label="Record payment"
                        title="Record payment"
                        onClick={() => setPayModal({ org: { id: o.id, name: o.name } })}
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>

      <Card className="mt-6 p-5">
        <div className="mb-3 text-[13px] font-semibold text-text">Recent payments</div>
        {!payments ? (
          <SkeletonRows n={3} />
        ) : payments.length === 0 ? (
          <div className="text-[12.5px] text-faint">No payments recorded.</div>
        ) : (
          <Table head={["Organization", "Amount", "Method", "Status", "Period ends", "Note", "Recorded", ""]}>
            {payments.map((p: any) => (
              <tr key={p.id} className="border-t border-border/60">
                <td className="px-3 py-2 font-medium text-text">
                  <Link to="/admin/orgs/$id" params={{ id: p.orgId }} className="hover:text-accent hover:underline">
                    {p.orgName}
                  </Link>
                </td>
                <td className="px-3 py-2 font-mono text-[12.5px] text-text">{fmtAmount(p)}</td>
                <td className="px-3 py-2 font-mono text-[12px] text-muted">{p.method}</td>
                <td className="px-3 py-2">
                  <Badge tone={PAYMENT_TONE[p.status] ?? "neutral"}>{p.status ?? "paid"}</Badge>
                </td>
                <td className="px-3 py-2 text-[12px] text-muted">{fmtDate(p.periodEndsAt)}</td>
                <td className="max-w-40 truncate px-3 py-2 text-[12px] text-faint">{p.note ?? "—"}</td>
                <td className="px-3 py-2 text-[12px] text-faint">{fmtDate(p.createdAt)}</td>
                <td className="px-3 py-2">
                  <div className="flex justify-end gap-1">
                    {p.status === "pending" && <ConfirmPaymentButton payment={p} onDone={invalidate} />}
                    <Button
                      variant="ghost"
                      className="px-1.5"
                      aria-label="Edit payment"
                      onClick={() => setPayModal({ org: { id: p.orgId, name: p.orgName }, payment: p })}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <DeletePaymentConfirm payment={p} onDeleted={invalidate} />
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {payModal && (
        <PaymentModal
          open
          onClose={() => setPayModal(null)}
          org={payModal.org}
          payment={payModal.payment}
          onSaved={invalidate}
        />
      )}
      {subModal && <SubscribeModal open onClose={() => setSubModal(null)} org={subModal} onSaved={invalidate} />}
    </div>
  );
}
