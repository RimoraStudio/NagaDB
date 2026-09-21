import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { del, get, post } from "../api";
import { Badge, Button, Card, Field, Input, Modal, PageHeader, SkeletonRows, Table } from "../components/ui";

const SCOPE_OPTIONS = [
  "servers:read", "servers:write", "databases:read", "databases:write",
  "databases:write", "imports:read", "imports:write",
  "clients:write", "users:write", "audit:read",
];

export function ClientsPage() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [newKey, setNewKey] = useState<string>();
  const { data, isLoading } = useQuery({ queryKey: ["clients"], queryFn: () => get("/v1/apiclients") });

  const create = useMutation({
    mutationFn: (b: any) => post("/v1/apiclients", b),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["clients"] });
      setOpen(false);
      setNewKey(r.key);
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => del(`/v1/apiclients/${id}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["clients"] }),
  });

  return (
    <div>
      <PageHeader title="API Keys" hint="Machine credentials for external integrations.">
        <Button onClick={() => setOpen(true)}>
          <Plus className="h-3.5 w-3.5" /> New key
        </Button>
      </PageHeader>

      {isLoading ? (
        <SkeletonRows n={3} />
      ) : (
      <Table head={["Name", "Key", "Scopes", "Last used", ""]}>
        {(data ?? []).map((c: any) => (
          <tr key={c.id}>
            <td className="px-3 py-2.5 font-medium">{c.name}</td>
            <td className="px-3 py-2.5 font-mono text-[12px] text-muted">{c.keyPrefix}…</td>
            <td className="px-3 py-2.5">
              <div className="flex flex-wrap gap-1">
                {c.scopes.map((s: string) => (
                  <Badge key={s}>{s}</Badge>
                ))}
              </div>
            </td>
            <td className="px-3 py-2.5 text-muted">{c.lastUsedAt ? new Date(c.lastUsedAt).toLocaleDateString() : "never"}</td>
            <td className="px-3 py-2.5 text-right">
              {c.revokedAt ? (
                <Badge tone="bad">revoked</Badge>
              ) : (
                <Button variant="ghost" className="hover:text-danger" onClick={() => revoke.mutate(c.id)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              )}
            </td>
          </tr>
        ))}
      </Table>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="New API key">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const scopes = SCOPE_OPTIONS.filter((s) => f.get(s) === "on");
            if (f.get("all") === "on") scopes.push("*");
            create.mutate({ name: f.get("name"), scopes });
          }}
        >
          <Field label="Name">
            <Input name="name" required placeholder="ci-provisioner" />
          </Field>
          <div>
            <div className="mb-1 text-[12px] text-muted">Scopes</div>
            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex items-center gap-2 text-[12px]">
                <input type="checkbox" name="all" /> <span className="font-mono">*</span>
              </label>
              {SCOPE_OPTIONS.map((s) => (
                <label key={s} className="flex items-center gap-2 text-[12px]">
                  <input type="checkbox" name={s} /> <span className="font-mono">{s}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" type="button" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={create.isPending}>Create</Button>
          </div>
        </form>
      </Modal>

      <Modal open={!!newKey} onClose={() => setNewKey(undefined)} title="API key created">
        <p className="mb-3 text-[12px] text-muted">Shown once. Copy it now.</p>
        <Card className="break-all font-mono text-[12px] text-accent">{newKey}</Card>
        <div className="mt-3 flex justify-end">
          <Button onClick={() => setNewKey(undefined)}>Done</Button>
        </div>
      </Modal>
    </div>
  );
}

