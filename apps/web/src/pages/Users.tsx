import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Plus, X } from "lucide-react";
import { get, patch, post } from "../api";
import { Badge, Button, Field, Input, Modal, PageHeader, Select, SkeletonRows, Table } from "../components/ui";

const ROLES = [
  { v: "admin", d: "Everything except billing" },
  { v: "member", d: "Provision & manage databases" },
  { v: "viewer", d: "Read-only" },
  { v: "billing", d: "Billing & org settings only" },
];

export function UsersPage() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [grantFor, setGrantFor] = useState<any>(null);
  const { data, isLoading } = useQuery({ queryKey: ["users"], queryFn: () => get("/v1/users") });

  const invalidate = () => qc.invalidateQueries({ queryKey: ["users"] });
  const create = useMutation({
    mutationFn: (b: any) => post("/v1/users", b),
    onSuccess: () => {
      invalidate();
      setOpen(false);
    },
  });
  const update = useMutation({
    mutationFn: ({ id, ...b }: any) => patch(`/v1/users/${id}`, b),
    onSettled: invalidate,
  });

  return (
    <div>
      <PageHeader title="Members" hint="Dashboard users in your org.">
        <Button onClick={() => setOpen(true)}>
          <Plus className="h-3.5 w-3.5" /> Invite
        </Button>
      </PageHeader>

      {isLoading ? (
        <SkeletonRows n={3} />
      ) : (
        <Table head={["Email", "Role", "Grants", "Status", ""]}>
          {(data ?? []).map((u: any) => (
            <tr key={u.id}>
              <td className="px-3 py-2.5">{u.email}</td>
              <td className="px-3 py-2.5">
                {u.role === "owner" ? (
                  <Badge tone="warn">owner</Badge>
                ) : (
                  <Select
                    className="w-28"
                    value={u.role}
                    onChange={(e) => update.mutate({ id: u.id, role: e.target.value })}
                  >
                    {ROLES.map((r) => (
                      <option key={r.v} value={r.v}>
                        {r.v}
                      </option>
                    ))}
                  </Select>
                )}
              </td>
              <td className="px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-1">
                  {(u.extraScopes ?? []).slice(0, 3).map((s: string) => (
                    <Badge key={s} tone="ok">
                      {s.replace(/^(.*)@/, "@")}
                    </Badge>
                  ))}
                  {(u.extraScopes?.length ?? 0) > 3 && (
                    <span className="text-[11px] text-muted">+{u.extraScopes.length - 3}</span>
                  )}
                  {u.role !== "owner" && (
                    <button
                      onClick={() => setGrantFor(u)}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted hover:bg-panel hover:text-ink"
                    >
                      <KeyRound className="h-3 w-3" /> edit
                    </button>
                  )}
                </div>
              </td>
              <td className="px-3 py-2.5 text-muted">{u.disabledAt ? "disabled" : "active"}</td>
              <td className="px-3 py-2.5 text-right">
                {u.role !== "owner" && (
                  <Button variant="ghost" onClick={() => update.mutate({ id: u.id, disabled: !u.disabledAt })}>
                    {u.disabledAt ? "Enable" : "Disable"}
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Invite user">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            create.mutate({ email: f.get("email"), password: f.get("password"), role: f.get("role") });
          }}
        >
          <Field label="Email">
            <Input name="email" type="email" required />
          </Field>
          <Field label="Temporary password">
            <Input name="password" type="password" required minLength={8} />
          </Field>
          <Field label="Role">
            <Select name="role" defaultValue="member">
              {ROLES.map((r) => (
                <option key={r.v} value={r.v}>
                  {r.v} — {r.d}
                </option>
              ))}
            </Select>
          </Field>
          {create.isError && <div className="text-[12px] text-danger">{(create.error as any).message}</div>}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" type="button" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={create.isPending}>Create</Button>
          </div>
        </form>
      </Modal>

      {grantFor && <GrantsModal user={grantFor} onClose={() => setGrantFor(null)} />}
    </div>
  );
}

/** Grant a user write access to specific servers/databases on top of their role. */
function GrantsModal({ user, onClose }: { user: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: servers } = useQuery({ queryKey: ["servers"], queryFn: () => get("/v1/servers") });
  const { data: databases } = useQuery({ queryKey: ["databases"], queryFn: () => get("/v1/databases") });
  const [scopes, setScopes] = useState<string[]>(user.extraScopes ?? []);

  const save = useMutation({
    mutationFn: () => patch(`/v1/users/${user.id}`, { extraScopes: scopes }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["users"] });
      onClose();
    },
  });

  const toggle = (s: string) => setScopes((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));

  return (
    <Modal open onClose={onClose} title={`Access grants — ${user.email}`}>
      <p className="mb-3 text-[12px] text-muted">
        Role grants apply org-wide. Add write access to specific resources for viewer/billing members.
      </p>
      <div className="max-h-64 space-y-1 overflow-y-auto">
        <div className="px-1 py-1 text-[11px] font-medium uppercase tracking-wide text-muted">Servers</div>
        {(servers ?? []).map((s: any) => {
          const scope = `databases:write@server:${s.id}`;
          return (
            <GrantRow key={s.id} label={s.name} sub={s.host} on={scopes.includes(scope)} onToggle={() => toggle(scope)} />
          );
        })}
        <div className="px-1 py-1 pt-3 text-[11px] font-medium uppercase tracking-wide text-muted">Databases</div>
        {(databases ?? []).map((d: any) => {
          const scope = `databases:write@db:${d.key}`;
          return (
            <GrantRow key={d.id} label={d.key} sub={d.dbName} on={scopes.includes(scope)} onToggle={() => toggle(scope)} />
          );
        })}
      </div>
      <div className="flex justify-end gap-2 pt-4">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={save.isPending} onClick={() => save.mutate()}>
          Save grants
        </Button>
      </div>
    </Modal>
  );
}

function GrantRow({ label, sub, on, onToggle }: { label: string; sub?: string; on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`flex w-full items-center justify-between rounded border px-2.5 py-1.5 text-left text-[13px] transition-colors ${
        on ? "border-accent/40 bg-accent/5" : "border-line hover:bg-panel"
      }`}
    >
      <span>
        <span className="font-mono">{label}</span>
        {sub && <span className="ml-2 text-[11px] text-muted">{sub}</span>}
      </span>
      {on ? <X className="h-3.5 w-3.5 text-accent" /> : <Plus className="h-3.5 w-3.5 text-muted" />}
    </button>
  );
}
