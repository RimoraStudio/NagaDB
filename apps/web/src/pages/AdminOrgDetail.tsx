import { useState } from "react";
import { Link, useParams } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, BadgeDollarSign, Check, Copy, Pencil, Plus, Trash2, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { del, get, patch, post } from "../api";
import { Badge, Button, Card, Confirm, Field, Input, MiniSelect, Modal, PageHeader, Select, SkeletonRows, Stat, Table } from "../components/ui";
import { DeletePaymentConfirm, fmtAmount, PaymentModal, SubscribeModal } from "./AdminBilling";

const PLANS = ["free", "team", "business", "enterprise"];

export function AdminOrgDetailPage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["admin-org", id], queryFn: () => get(`/v1/admin/orgs/${id}`) });
  const invitesQuery = useQuery({
    queryKey: ["admin-org-invites", id],
    queryFn: () => get(`/v1/admin/orgs/${id}/member-invites`),
  });
  const [renameOpen, setRenameOpen] = useState(false);
  const [name, setName] = useState("");
  const [payModal, setPayModal] = useState<{ payment?: any } | null>(null);
  const [subOpen, setSubOpen] = useState(false);
  const [trialDate, setTrialDate] = useState("");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("member");
  const [inviteExpiry, setInviteExpiry] = useState("168");
  const [createdInvite, setCreatedInvite] = useState<{ id: string; email: string; role: string; expiresAt: string; token: string } | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);

  const fmtDate = (d: any) => (d ? new Date(d).toLocaleDateString() : "—");

  const invalidate = () => qc.invalidateQueries({ queryKey: ["admin-org", id] });
  const onError = (e: any) => toast.error(e.message ?? "Request failed", { description: e.code });
  const closeInvite = () => {
    setInviteOpen(false);
    setCreatedInvite(null);
    setInviteCopied(false);
    setInviteEmail("");
    setInviteRole("member");
    setInviteExpiry("168");
  };

  const createInvite = useMutation({
    mutationFn: (body: { email: string; role: string; expiresInHours: number }) => post(`/v1/admin/orgs/${id}/member-invites`, body),
    onSuccess: (invite: any) => {
      setCreatedInvite(invite);
      setInviteCopied(false);
      qc.invalidateQueries({ queryKey: ["admin-org-invites", id] });
      toast.success("Invite link created");
    },
    onError,
  });

  const revokeInvite = useMutation({
    mutationFn: (inviteId: string) => del(`/v1/admin/orgs/${id}/member-invites/${inviteId}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-org-invites", id] });
      toast.success("Invite revoked");
    },
    onError,
  });

  const inviteUrl = createdInvite ? `${window.location.origin}/member-invites/${createdInvite.token}` : "";
  const copyInviteUrl = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setInviteCopied(true);
      toast.success("Invite link copied");
    } catch {
      toast.error("Clipboard access is unavailable", { description: "Select the link and copy it manually." });
    }
  };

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
            <div className="mb-3 flex items-center justify-between gap-3">
              <div className="text-[13px] font-semibold text-text">Members</div>
              <Button
                onClick={() => {
                  setCreatedInvite(null);
                  setInviteEmail("");
                  setInviteOpen(true);
                }}
              >
                <UserPlus className="h-3.5 w-3.5" /> Add member
              </Button>
            </div>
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
            <div className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-text">
              Pending invitations
              {!!invitesQuery.data?.length && <Badge>{invitesQuery.data.length}</Badge>}
            </div>
            {invitesQuery.isLoading ? (
              <SkeletonRows n={2} />
            ) : invitesQuery.isError ? (
              <div className="text-[12.5px] text-danger">Could not load pending invitations.</div>
            ) : invitesQuery.data?.length ? (
              <Table head={["Email", "Role", "Expires", ""]}>
                {invitesQuery.data.map((invite: any) => (
                  <tr key={invite.id} className="border-t border-border/60">
                    <td className="px-3 py-2 font-medium text-text">{invite.email}</td>
                    <td className="px-3 py-2 font-mono text-[12px] text-muted">{invite.role}</td>
                    <td className="px-3 py-2 text-[12px] text-faint">{new Date(invite.expiresAt).toLocaleString()}</td>
                    <td className="px-3 py-2 text-right">
                      <Confirm
                        trigger={
                          <Button variant="ghost" className="px-2 text-danger" aria-label={`Revoke invite for ${invite.email}`}>
                            <Trash2 className="h-3.5 w-3.5" /> Revoke
                          </Button>
                        }
                        title="Revoke invite link?"
                        desc={`The link sent to ${invite.email} will stop working.`}
                        confirmLabel="Revoke invite"
                        destructive
                        onConfirm={() => revokeInvite.mutate(invite.id)}
                      />
                    </td>
                  </tr>
                ))}
              </Table>
            ) : (
              <div className="text-[12.5px] text-faint">No pending invitations.</div>
            )}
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

      <Modal open={inviteOpen} onClose={closeInvite} title={createdInvite ? "Invite link created" : `Add member to ${org?.name ?? "organization"}`}>
        {createdInvite ? (
          <div className="space-y-4">
            <div className="rounded-md border border-accent/25 bg-accent/5 p-3 text-[12.5px] leading-5 text-muted">
              This link is for <span className="font-medium text-text">{createdInvite.email}</span> as <span className="font-mono text-text">{createdInvite.role}</span>.
              It expires {new Date(createdInvite.expiresAt).toLocaleString()}. Copy it now; the full link will not be shown again.
            </div>
            <Field label="Invite link" hint="Anyone with this link can join the organization until it expires or is revoked.">
              <Input readOnly value={inviteUrl} onFocus={(event) => event.currentTarget.select()} className="font-mono text-[11px]" />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={closeInvite}>Close</Button>
              <Button onClick={() => void copyInviteUrl()}>
                {inviteCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {inviteCopied ? "Copied" : "Copy invite link"}
              </Button>
            </div>
          </div>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              createInvite.mutate({ email: inviteEmail, role: inviteRole, expiresInHours: Number(inviteExpiry) });
            }}
          >
            <Field label="Member email">
              <Input type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} required maxLength={254} autoFocus />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Organization role">
                <Select value={inviteRole} onChange={(event) => setInviteRole(event.target.value)}>
                  <option value="member">Member</option>
                  <option value="admin">Admin</option>
                  <option value="viewer">Viewer</option>
                  <option value="billing">Billing</option>
                </Select>
              </Field>
              <Field label="Link expires">
                <Select value={inviteExpiry} onChange={(event) => setInviteExpiry(event.target.value)}>
                  <option value="24">In 24 hours</option>
                  <option value="72">In 3 days</option>
                  <option value="168">In 7 days</option>
                  <option value="336">In 14 days</option>
                  <option value="720">In 30 days</option>
                </Select>
              </Field>
            </div>
            <p className="text-[12px] leading-5 text-muted">No email is sent yet. Create the link, then copy and share it yourself. The invitee will choose a password when accepting.</p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" type="button" onClick={closeInvite}>Cancel</Button>
              <Button type="submit" disabled={!inviteEmail.trim() || createInvite.isPending}>
                <Plus className="h-3.5 w-3.5" /> Create invite link
              </Button>
            </div>
          </form>
        )}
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
