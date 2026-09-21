import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Megaphone, Shield, Tag, Wrench } from "lucide-react";
import { toast } from "sonner";
import { get, patch, post } from "../api";
import { Button, Card, Confirm, Field, Input, MiniSelect, PageHeader, SkeletonRows } from "../components/ui";

const PLANS = ["free", "team", "business", "enterprise"];

export function AdminSettingsPage() {
  const qc = useQueryClient();
  const { data: overview } = useQuery({ queryKey: ["admin-overview"], queryFn: () => get("/v1/admin/overview") });
  const [maintMsg, setMaintMsg] = useState("");
  const [msgDirty, setMsgDirty] = useState(false);
  const [broadcast, setBroadcast] = useState({ title: "", body: "", link: "" });

  useEffect(() => {
    if (overview && !msgDirty) setMaintMsg(overview.maintenance?.message ?? "");
  }, [overview, msgDirty]);

  const save = useMutation({
    mutationFn: (body: {
      registrationOpen?: boolean;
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
                  <div className="text-[13px] font-medium text-text">Open registration</div>
                  <div className="mt-0.5 text-[12px] text-muted">
                    {overview.registrationOpen
                      ? "Anyone can create an account and organization."
                      : "New signups are rejected. Existing users can still sign in."}
                  </div>
                </div>
              </div>
              <Confirm
                title={overview.registrationOpen ? "Close registration?" : "Open registration?"}
                desc={
                  overview.registrationOpen
                    ? "New account and org signups will be rejected until registration is reopened. Existing users can still sign in."
                    : "Anyone will be able to create an account and organization again."
                }
                confirmLabel={overview.registrationOpen ? "Close registration" : "Open registration"}
                destructive={overview.registrationOpen}
                onConfirm={() => save.mutate({ registrationOpen: !overview.registrationOpen })}
                trigger={
                  <Button variant="outline" disabled={save.isPending}>
                    {overview.registrationOpen ? "Close registration" : "Open registration"}
                  </Button>
                }
              />
            </div>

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
