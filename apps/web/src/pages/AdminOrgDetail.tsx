import { useState } from "react";
import { Link, useParams } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, BadgeDollarSign, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { get, patch } from "../api";
import { Badge, Button, Card, Field, Input, MiniSelect, Modal, PageHeader, SkeletonRows, Stat, Table } from "../components/ui";
import { DeletePaymentConfirm, fmtAmount, PaymentModal, SubscribeModal } from "./AdminBilling";

const PLANS = ["free", "team", "business", "enterprise"];

export function AdminOrgDetailPage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["admin-org", id], queryFn: () => get(`/v1/admin/orgs/${id}`) });
  const [renameOpen, setRenameOpen] = useState(false);
  const [name, setName] = useState("");
  const [payModal, setPayModal] = useState<{ payment?: any } | null>(null);
  const [subOpen, setSubOpen] = useState(false);
  const [trialDate, setTrialDate] = useState("");

  const fmtDate = (d: any) => (d ? new Date(d).toLocaleDateString() : "—");

  const invalidate = () => qc.invalidateQueries({ queryKey: ["admin-org", id] });
  const onError = (e: any) => toast.error(e.message ?? "Request failed", { description: e.code });

  const update = useMutation({
    mutationFn: (body: { plan?: string; name?: string; trialEndsAt?: string | null }) => patch(`/v1/admin/orgs/${id}`, body),
    onSuccess: (_r, v) => {
      invalidate();
      qc.invalidateQueries({ queryKey: ["admin-orgs"] });
      if (v.plan) toast.success(`Plan set to ${v.plan}`);
      if (v.name) {
        toast.success("Organization renamed");
        setRenameOpen(false);
      }
      if (v.trialEndsAt !== undefined) toast.success(v.trialEndsAt ? "Trial updated" : "Trial cleared");
    },
    onError,
  });

  const org = data?.org;
  const trial = org?.trialEndsAt ? new Date(org.trialEndsAt) : null;
  const trialActive = trial && trial.getTime() > Date.now();

  return (
    <div className="animate-in">
      <div className="mb-4">
        <Link to="/admin/orgs" className="inline-flex items-center gap-1.5 text-[12px] text-muted transition-colors hover:text-text">
          <ArrowLeft className="h-3.5 w-3.5" /> Organizations
        </Link>
      </div>
      <PageHeader title={org?.name ?? "Organization"} hint={org ? `${org.slug} · created ${fmtDate(org.createdAt)}` : undefined}>
        {org && (
          <>
            <Badge tone="neutral">{org.plan}</Badge>
            {trial ? (
              <Badge tone={trialActive ? "ok" : "warn"}>{trialActive ? `trial until ${fmtDate(trial)}` : `trial ended ${fmtDate(trial)}`}</Badge>
            ) : (
              <Badge tone="neutral">no trial</Badge>
            )}
          </>
        )}
      </PageHeader>

      {!data ? (
        <Card className="p-5"><SkeletonRows n={3} /></Card>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Members" value={data.usage.members} />
            <Stat label="Servers" value={data.usage.servers} />
            <Stat label="Databases" value={data.usage.databases} />
            <Stat label="Plan" value={org.plan} />
          </div>

          <Card className="p-5">
            <div className="mb-3 text-[13px] font-semibold text-text">Actions</div>
            <div className="flex flex-wrap items-end gap-4">
              <Button
                variant="outline"
                onClick={() => {
                  setName(org.name);
                  setRenameOpen(true);
                }}
              >
                <Pencil className="h-3.5 w-3.5" /> Rename
              </Button>
              <Button variant="outline" onClick={() => setSubOpen(true)}>
                <BadgeDollarSign className="h-3.5 w-3.5" /> Sell plan
              </Button>
              <Field label="Plan">
                <MiniSelect
                  value={org.plan}
                  options={PLANS.map((p) => ({ v: p, label: p }))}
                  onChange={(plan) => update.mutate({ plan })}
                />
              </Field>
              <Field label="Extend trial until">
                <div className="flex items-center gap-2">
                  <Input
                    type="date"
                    value={trialDate}
                    onChange={(e) => setTrialDate(e.target.value)}
                    className="w-auto"
                  />
                  <Button
                    variant="outline"
                    disabled={!trialDate || update.isPending}
                    onClick={() => update.mutate({ trialEndsAt: new Date(`${trialDate}T23:59:59`).toISOString() })}
                  >
                    Set
                  </Button>
                  {org.trialEndsAt && (
                    <Button variant="ghost" disabled={update.isPending} onClick={() => update.mutate({ trialEndsAt: null })}>
                      Clear
                    </Button>
                  )}
                </div>
              </Field>
            </div>
          </Card>

          <Card className="p-5">
            <div className="mb-3 text-[13px] font-semibold text-text">Members</div>
            <Table head={["Email", "Role", "Flags", "Joined"]}>
              {data.members.map((m: any) => (
                <tr key={m.id} className="border-t border-border/60">
                  <td className="px-3 py-2 font-medium text-text">{m.email}</td>
                  <td className="px-3 py-2 font-mono text-[12px] text-muted">{m.role}</td>
                  <td className="px-3 py-2">
                    {m.isAdmin && <Badge tone="ok">admin</Badge>}
                    {m.disabledAt && <span className="ml-1"><Badge tone="bad">disabled</Badge></span>}
                  </td>
                  <td className="px-3 py-2 text-[12px] text-faint">{fmtDate(m.createdAt)}</td>
                </tr>
              ))}
            </Table>
          </Card>

          <Card className="p-5">
            <div className="mb-3 text-[13px] font-semibold text-text">Servers</div>
            {data.servers.length === 0 ? (
              <div className="text-[12.5px] text-faint">No servers.</div>
            ) : (
              <Table head={["Name", "Engine", "Env"]}>
                {data.servers.map((s: any) => (
                  <tr key={s.id} className="border-t border-border/60">
                    <td className="px-3 py-2 font-medium text-text">{s.name}</td>
                    <td className="px-3 py-2 font-mono text-[12px] text-muted">{s.engine}</td>
                    <td className="px-3 py-2 font-mono text-[12px] text-muted">{s.env ?? "—"}</td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>

          <Card className="p-5">
            <div className="mb-3 text-[13px] font-semibold text-text">Databases</div>
            {data.databases.length === 0 ? (
              <div className="text-[12.5px] text-faint">No databases.</div>
            ) : (
              <Table head={["Key", "Database", "Status"]}>
                {data.databases.map((d: any) => (
                  <tr key={d.key} className="border-t border-border/60">
                    <td className="px-3 py-2 font-mono text-[12.5px] font-medium text-text">{d.key}</td>
                    <td className="px-3 py-2 font-mono text-[12px] text-muted">{d.database}</td>
                    <td className="px-3 py-2 font-mono text-[12px] text-muted">{d.status}</td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>

          <Card className="p-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="text-[13px] font-semibold text-text">Payments</div>
              <Button variant="outline" onClick={() => setPayModal({})}>
                <Plus className="h-3.5 w-3.5" /> Record payment
              </Button>
            </div>
            {data.payments.length === 0 ? (
              <div className="text-[12.5px] text-faint">No payments recorded.</div>
            ) : (
              <Table head={["Amount", "Method", "Paid until", "Note", "Recorded", ""]}>
                {data.payments.map((p: any) => (
                  <tr key={p.id} className="border-t border-border/60">
                    <td className="px-3 py-2 font-mono text-[12.5px] text-text">{fmtAmount(p)}</td>
                    <td className="px-3 py-2 font-mono text-[12px] text-muted">{p.method}</td>
                    <td className="px-3 py-2 text-[12px] text-muted">{fmtDate(p.periodEndsAt)}</td>
                    <td className="max-w-40 truncate px-3 py-2 text-[12px] text-faint">{p.note ?? "—"}</td>
                    <td className="px-3 py-2 text-[12px] text-faint">{fmtDate(p.createdAt)}</td>
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          className="px-1.5"
                          aria-label="Edit payment"
                          onClick={() => setPayModal({ payment: p })}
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
        </div>
      )}

      <Modal open={renameOpen} onClose={() => setRenameOpen(false)} title={`Rename ${org?.name ?? ""}`}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            update.mutate({ name });
          }}
        >
          <Field label="Organization name">
            <Input value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setRenameOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={update.isPending || !name.trim()}>
              Save
            </Button>
          </div>
        </form>
      </Modal>

      {payModal && org && (
        <PaymentModal
          open
          onClose={() => setPayModal(null)}
          org={{ id: org.id, name: org.name }}
          payment={payModal.payment}
          onSaved={invalidate}
        />
      )}
      {org && <SubscribeModal open={subOpen} onClose={() => setSubOpen(false)} org={{ id: org.id, name: org.name }} onSaved={invalidate} />}
    </div>
  );
}
