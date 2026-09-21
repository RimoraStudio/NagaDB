import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { toast } from "sonner";
import { get, patch } from "../api";
import { Button, Card, Field, Input, MiniSelect, Modal, PageHeader, SkeletonRows, Table } from "../components/ui";

const PLANS = ["free", "team", "business", "enterprise"];

export function AdminOrgsPage() {
  const qc = useQueryClient();
  const { data: orgs } = useQuery({ queryKey: ["admin-orgs"], queryFn: () => get("/v1/admin/orgs") });
  const [editOrg, setEditOrg] = useState<any>(null);
  const [name, setName] = useState("");
  const fmtDate = (d: any) => (d ? new Date(d).toLocaleDateString() : "—");

  const update = useMutation({
    mutationFn: ({ id, ...body }: { id: string; plan?: string; name?: string }) => patch(`/v1/admin/orgs/${id}`, body),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ["admin-orgs"] });
      if (v.plan) toast.success(`Plan set to ${v.plan}`);
      if (v.name) {
        toast.success("Organization renamed");
        setEditOrg(null);
      }
    },
    onError: (e: any) => toast.error(e.message ?? "Request failed", { description: e.code }),
  });

  return (
    <div className="animate-in">
      <PageHeader title="Organizations" hint="All organizations on this instance." />
      <Card className="p-5">
        {!orgs ? (
          <SkeletonRows n={3} />
        ) : (
          <Table head={["Name", "Slug", "Plan", "Members", "Servers", "Databases", "Created"]}>
            {orgs.map((o: any) => (
              <tr key={o.id} className="border-t border-border/60">
                <td className="px-3 py-2 font-medium text-text">
                  <span className="inline-flex items-center gap-1.5">
                    <Link to="/admin/orgs/$id" params={{ id: o.id }} className="hover:text-accent hover:underline">
                      {o.name}
                    </Link>
                    <button
                      aria-label={`Rename ${o.name}`}
                      className="text-faint transition-colors hover:text-text"
                      onClick={() => {
                        setEditOrg(o);
                        setName(o.name);
                      }}
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                  </span>
                </td>
                <td className="px-3 py-2 font-mono text-[12px] text-muted">{o.slug}</td>
                <td className="px-3 py-2">
                  <MiniSelect
                    value={o.plan}
                    options={PLANS.map((p) => ({ v: p, label: p }))}
                    onChange={(plan) => update.mutate({ id: o.id, plan })}
                  />
                </td>
                <td className="px-3 py-2 font-mono text-[12px]">{o.members}</td>
                <td className="px-3 py-2 font-mono text-[12px]">{o.servers}</td>
                <td className="px-3 py-2 font-mono text-[12px]">{o.databases}</td>
                <td className="px-3 py-2 text-[12px] text-faint">{fmtDate(o.createdAt)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal open={!!editOrg} onClose={() => setEditOrg(null)} title={`Rename ${editOrg?.name ?? ""}`}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            update.mutate({ id: editOrg.id, name });
          }}
        >
          <Field label="Organization name">
            <Input value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setEditOrg(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={update.isPending || !name.trim()}>
              Save
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
