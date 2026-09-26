import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Megaphone, Shield, Tag, Trash2, UserPlus, Wrench } from "lucide-react";
import { toast } from "sonner";
import { del, get, patch, post } from "../api";
import { Button, Card, Confirm, Field, Input, MiniSelect, PageHeader, SkeletonRows } from "../components/ui";

const PLANS = ["free", "team", "business", "enterprise"];
const REG_MODES = [
  { v: "open", label: "Open" },
  { v: "invite", label: "Invite only" },
  { v: "closed", label: "Closed" },
];

export function AdminSettingsPage() {
  const qc = useQueryClient();
  const { data: overview } = useQuery({ queryKey: ["admin-overview"], queryFn: () => get("/v1/admin/overview") });
  const { data: invites } = useQuery({ queryKey: ["admin-invites"], queryFn: () => get("/v1/admin/invites") });
  const [maintMsg, setMaintMsg] = useState("");
  const [msgDirty, setMsgDirty] = useState(false);
  const [broadcast, setBroadcast] = useState({ title: "", body: "", link: "" });
  const [inviteHrs, setInviteHrs] = useState("72");

  const createInvite = useMutation({
    mutationFn: () => post("/v1/admin/invites", { expiresInHours: Number(inviteHrs) || undefined }),
    onSuccess: (r: any) => {
      qc.invalidateQueries({ queryKey: ["admin-invites"] });
      navigator.clipboard?.writeText(r.token).catch(() => {});
      toast.success("Invite created — code copied to clipboard", { description: r.token });
    },
    onError: (e: any) => toast.error(e.message ?? "Request failed", { description: e.code }),
  });

  const revokeInvite = useMutation({
    mutationFn: (id: string) => del(`/v1/admin/invites/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-invites"] });
      toast.success("Invite revoked");
    },
    onError: (e: any) => toast.error(e.message ?? "Request failed", { description: e.code }),
  });

  useEffect(() => {
    if (overview && !msgDirty) setMaintMsg(overview.maintenance?.message ?? "");
  }, [overview, msgDirty]);

  const save = useMutation({
    mutationFn: (body: {
      registrationOpen?: boolean;
      registrationMode?: string;
      defaultPlan?: string;
      maintenance?: boolean;
      maintenanceMessage?: string;
    }) => patch("/v1/admin/settings", body),
    onSuccess: (r: any) => {
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
      setMsgDirty(false);
      toast.success("Settings saved");
      return r;
    },
    onError: (e: any) => toast.error(e.message ?? "Request failed", { description: e.code }),
  });

  const sendBroadcast = useMutation({
    mutationFn: () =>
      post("/v1/admin/broadcast", {
        title: broadcast.title.trim(),
        body: broadcast.body.trim() || undefined,
        link: broadcast.link.trim() || undefined,
      }),
    onSuccess: (r: any) => {
      toast.success(`Broadcast sent to ${r?.sent ?? 0} organizations`);
      setBroadcast({ title: "", body: "", link: "" });
    },
    onError: (e: any) => toast.error(e.message ?? "Request failed", { description: e.code }),
  });

  return (
    <div className="animate-in">
      <PageHeader title="Settings" hint="Instance-wide settings." />
      <Card className="p-5">
        {!overview ? (
          <SkeletonRows n={2} />
        ) : (
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <Shield className="mt-0.5 h-4 w-4 text-faint" />
                <div>
                  <div className="text-[13px] font-medium text-text">Registration</div>
                  <div className="mt-0.5 text-[12px] text-muted">
                    {overview.registrationMode === "invite"
                      ? "New signups need an invite code generated below."
                      : overview.registrationMode === "closed"
                        ? "New signups are rejected. Existing users can still sign in."
                        : "Anyone can create an account and organization."}
                  </div>
                </div>
              </div>
              <MiniSelect
                value={overview.registrationMode ?? (overview.registrationOpen ? "open" : "closed")}
                options={REG_MODES}
                onChange={(registrationMode) => save.mutate({ registrationMode })}
              />
            </div>

            {overview.registrationMode === "invite" && (
              <div className="border-t border-border/60 pt-5">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <UserPlus className="mt-0.5 h-4 w-4 text-faint" />
                    <div>
                      <div className="text-[13px] font-medium text-text">Invites</div>
                      <div className="mt-0.5 text-[12px] text-muted">Single-use codes. Paste into the signup form.</div>
                    </div>
                  </div>
                  <div className="flex items-end gap-2">
                    <Field label="Expires in (hours)">
                      <Input value={inviteHrs} onChange={(e) => setInviteHrs(e.target.value)} className="w-24" inputMode="numeric" />
                    </Field>
                    <Button variant="outline" onClick={() => createInvite.mutate()} disabled={createInvite.isPending}>
                      New invite
                    </Button>
                  </div>
                </div>
                {invites?.length > 0 && (
                  <div className="mt-3 space-y-1.5 pl-7">
                    {invites.map((i: any) => (
                      <div key={i.id} className="flex items-center justify-between rounded-md border border-border/60 bg-surface2 px-3 py-1.5">
                        <span className="font-mono text-[12px] text-muted">{i.token}</span>
                        <div className="flex items-center gap-3">
                          <span className="text-[11px] text-faint">
                            {i.usedAt ? "used" : i.expiresAt && new Date(i.expiresAt) < new Date() ? "expired" : "active"}
                          </span>
                          {!i.usedAt && (
                            <button
                              onClick={() => revokeInvite.mutate(i.id)}
                              className="text-faint transition-colors hover:text-danger"
                              title="Revoke invite"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-between gap-4 border-t border-border/60 pt-5">
              <div className="flex items-start gap-3">
                <Tag className="mt-0.5 h-4 w-4 text-faint" />
                <div>
                  <div className="text-[13px] font-medium text-text">Default plan for new orgs</div>
                  <div className="mt-0.5 text-[12px] text-muted">
                    Applied to the plan column at signup. The 14-day trial still applies on top.
                  </div>
                </div>
              </div>
              <MiniSelect
                value={overview.defaultPlan ?? "free"}
                options={PLANS.map((p) => ({ v: p, label: p }))}
                onChange={(defaultPlan) => save.mutate({ defaultPlan })}
              />
            </div>

            <div className="border-t border-border/60 pt-5">
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <Wrench className="mt-0.5 h-4 w-4 text-faint" />
                  <div>
                    <div className="text-[13px] font-medium text-text">Maintenance mode</div>
                    <div className="mt-0.5 text-[12px] text-muted">
                      {overview.maintenance?.enabled
                        ? "Non-admin requests are rejected with 503 MAINTENANCE. Admins can still use the API."
                        : "All users can use the API normally."}
                    </div>
                  </div>
                </div>
                <Confirm
                  title={overview.maintenance?.enabled ? "Disable maintenance mode?" : "Enable maintenance mode?"}
                  desc={
                    overview.maintenance?.enabled
                      ? "Normal access will be restored for all users."
                      : "All non-admin API requests will fail with 503 until disabled. You keep access as a platform admin."
                  }
                  confirmLabel={overview.maintenance?.enabled ? "Disable" : "Enable"}
                  destructive={!overview.maintenance?.enabled}
                  onConfirm={() => save.mutate({ maintenance: !overview.maintenance?.enabled })}
                  trigger={
                    <Button variant={overview.maintenance?.enabled ? "outline" : "danger"} disabled={save.isPending}>
                      {overview.maintenance?.enabled ? "Disable" : "Enable"}
                    </Button>
                  }
                />
              </div>
              <div className="mt-3 flex items-end gap-2 pl-7">
                <Field label="Maintenance message" hint="Shown to users on the banner and in the 503 error.">
                  <textarea
                    className="w-full rounded-md border border-border bg-surface2 px-2.5 py-1.5 text-[13px] text-text outline-none transition-colors placeholder:text-faint focus:border-accent/50 focus:ring-2 focus:ring-accent/10"
                    rows={2}
                    value={maintMsg}
                    onChange={(e) => {
                      setMaintMsg(e.target.value);
                      setMsgDirty(true);
                    }}
                    placeholder="Scheduled maintenance. Back soon."
                  />
                </Field>
                <Button
                  variant="outline"
                  disabled={save.isPending || !msgDirty}
                  onClick={() => save.mutate({ maintenanceMessage: maintMsg })}
                >
                  Save message
                </Button>
              </div>
            </div>
          </div>
        )}
      </Card>

      <Card className="mt-6 p-5">
        <div className="flex items-start gap-3">
          <Megaphone className="mt-0.5 h-4 w-4 text-faint" />
          <div>
            <div className="text-[13px] font-medium text-text">Broadcast announcement</div>
            <div className="mt-0.5 text-[12px] text-muted">
              Sends a notification to every organization. It appears in each user's notification bell.
            </div>
          </div>
        </div>
        <div className="mt-4 space-y-3 pl-7">
          <Field label="Title">
            <Input
              value={broadcast.title}
              onChange={(e) => setBroadcast({ ...broadcast, title: e.target.value })}
              maxLength={200}
              required
            />
          </Field>
          <Field label="Body">
            <textarea
              className="w-full rounded-md border border-border bg-surface2 px-2.5 py-1.5 text-[13px] text-text outline-none transition-colors placeholder:text-faint focus:border-accent/50 focus:ring-2 focus:ring-accent/10"
              rows={3}
              value={broadcast.body}
              onChange={(e) => setBroadcast({ ...broadcast, body: e.target.value })}
              maxLength={2000}
              placeholder="Optional"
            />
          </Field>
          <Field label="Link" hint="Optional in-app path like /dashboard/servers">
            <Input value={broadcast.link} onChange={(e) => setBroadcast({ ...broadcast, link: e.target.value })} maxLength={500} />
          </Field>
          <div className="flex justify-end">
            <Confirm
              title="Send to all organizations?"
              desc="Every org will get this announcement in the notification bell. This can't be undone."
              confirmLabel="Send broadcast"
              onConfirm={() => sendBroadcast.mutate()}
              trigger={
                <Button disabled={sendBroadcast.isPending || !broadcast.title.trim()}>Send broadcast</Button>
              }
            />
          </div>
        </div>
      </Card>
    </div>
  );
}
