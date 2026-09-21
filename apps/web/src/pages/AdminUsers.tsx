import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { get, patch, post } from "../api";
import { Button, Card, Confirm, Field, Input, Modal, PageHeader, SkeletonRows, Table } from "../components/ui";

export function AdminUsersPage() {
  const qc = useQueryClient();
  const { data: users } = useQuery({ queryKey: ["admin-users"], queryFn: () => get("/v1/admin/users") });
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: () => get("/v1/auth/me") });
  const [resetUser, setResetUser] = useState<any>(null);
  const [newPw, setNewPw] = useState("");
  const fmtDate = (d: any) => (d ? new Date(d).toLocaleDateString() : "—");

  const update = useMutation({
    mutationFn: ({ id, ...body }: { id: string; disabled?: boolean; isAdmin?: boolean }) =>
      patch(`/v1/admin/users/${id}`, body),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ["admin-users"] });
      toast.success(
        v.disabled !== undefined ? (v.disabled ? "User disabled" : "User enabled") : v.isAdmin ? "Admin granted" : "Admin revoked",
      );
    },
    onError: (e: any) => toast.error(e.message ?? "Request failed", { description: e.code }),
  });

  const resetPw = useMutation({
    mutationFn: ({ id, password }: { id: string; password: string }) =>
      post(`/v1/admin/users/${id}/reset-password`, { password }),
    onSuccess: () => {
      toast.success("Password reset. Active sessions were revoked.");
      setResetUser(null);
      setNewPw("");
    },
    onError: (e: any) => toast.error(e.message ?? "Request failed", { description: e.code }),
  });

  return (
    <div className="animate-in">
      <PageHeader title="Users" hint="All user accounts on this instance." />
      <Card className="p-5">
        {!users ? (
          <SkeletonRows n={3} />
        ) : (
          <Table head={["Email", "Org", "Role", "Orgs", "Created", ""]}>
            {users.map((u: any) => {
              const self = u.id === me?.caller?.id;
              return (
                <tr key={u.id} className="border-t border-border/60">
                  <td className="px-3 py-2 font-medium text-text">
                    {u.email}
                    {u.isAdmin && (
                      <span className="ml-2 rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-accent">
                        admin
                      </span>
                    )}
                    {u.disabledAt && (
                      <span className="ml-2 rounded bg-danger/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-danger">
                        disabled
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-[12px] text-muted">{u.orgName}</td>
                  <td className="px-3 py-2 font-mono text-[12px] text-muted">{u.role}</td>
                  <td className="px-3 py-2 font-mono text-[12px]">{u.orgs}</td>
                  <td className="px-3 py-2 text-[12px] text-faint">{fmtDate(u.createdAt)}</td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-1.5">
                      <Button
                        variant="ghost"
                        className="px-2 py-1 text-[11px]"
                        onClick={() => {
                          setResetUser(u);
                          setNewPw("");
                        }}
                      >
                        Reset password
                      </Button>
                      {!self && (
                        <>
                          <Confirm
                            title={u.isAdmin ? `Revoke admin for ${u.email}?` : `Make ${u.email} a platform admin?`}
                            desc={
                              u.isAdmin
                                ? "They will lose access to the platform admin area."
                                : "They will get full instance-level admin access."
                            }
                            confirmLabel={u.isAdmin ? "Revoke admin" : "Make admin"}
                            destructive={u.isAdmin}
                            onConfirm={() => update.mutate({ id: u.id, isAdmin: !u.isAdmin })}
                            trigger={
                              <Button variant="ghost" className="px-2 py-1 text-[11px]" disabled={update.isPending}>
                                {u.isAdmin ? "Revoke admin" : "Make admin"}
                              </Button>
                            }
                          />
                          <Confirm
                            title={u.disabledAt ? `Enable ${u.email}?` : `Disable ${u.email}?`}
                            desc={
                              u.disabledAt
                                ? "They will be able to sign in again."
                                : "They will be signed out and unable to sign in until re-enabled."
                            }
                            confirmLabel={u.disabledAt ? "Enable" : "Disable"}
                            destructive={!u.disabledAt}
                            onConfirm={() => update.mutate({ id: u.id, disabled: !u.disabledAt })}
                            trigger={
                              <Button
                                variant={u.disabledAt ? "outline" : "danger"}
                                className="px-2 py-1 text-[11px]"
                                disabled={update.isPending}
                              >
                                {u.disabledAt ? "Enable" : "Disable"}
                              </Button>
                            }
                          />
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>

      <Modal open={!!resetUser} onClose={() => setResetUser(null)} title={`Reset password for ${resetUser?.email ?? ""}`}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            resetPw.mutate({ id: resetUser.id, password: newPw });
          }}
        >
          <Field label="New password" hint="At least 8 characters. Existing sessions are revoked.">
            <Input
              type="password"
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              minLength={8}
              required
              autoFocus
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setResetUser(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={resetPw.isPending || newPw.length < 8}>
              Set password
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
