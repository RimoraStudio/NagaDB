import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileStack, Plus, ScrollText, X } from "lucide-react";
import { del, get, post } from "../api";
import { Badge, Button, Empty, Field, Input, Modal, PageHeader, Select, SkeletonRows, Table } from "../components/ui";

const tone = (s: string) =>
  s === "completed" ? "ok" : s === "failed" ? "bad" : s === "running" ? "warn" : "neutral";

export function ImportsPage() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [logFor, setLogFor] = useState<any>();
  const { data, isLoading } = useQuery({
    queryKey: ["imports"],
    queryFn: () => get("/v1/imports"),
    refetchInterval: 3000,
  });
  const { data: servers } = useQuery({ queryKey: ["servers"], queryFn: () => get("/v1/servers") });

  const cancel = useMutation({
    mutationFn: (id: string) => del(`/v1/imports/${id}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["imports"] }),
  });

  return (
    <div>
      <PageHeader title="Imports" hint="Seed a blank database from a source connection string.">
        <Button onClick={() => setOpen(true)} disabled={!servers?.length}>
          <Plus className="h-3.5 w-3.5" /> New import
        </Button>
      </PageHeader>

      {isLoading ? (
        <SkeletonRows n={3} />
      ) : !data?.length ? (
        <Empty
          icon={<FileStack className="h-6 w-6" />}
          title="No import jobs yet"
          hint="Pipe an existing Postgres database into a fresh, empty target — credentials are used once and never stored."
        />
      ) : (
        <Table head={["Target", "Source", "Status", "Started", ""]}>
          {data.map((j: any) => (
            <tr key={j.id}>
              <td className="px-3 py-2.5 font-mono text-[12px]">{j.database}</td>
              <td className="px-3 py-2.5 font-mono text-[12px] text-muted">{j.sourceHost}</td>
              <td className="px-3 py-2.5">
                <Badge tone={tone(j.status) as any}>{j.status}</Badge>
                {j.error && <div className="mt-1 max-w-xs truncate text-[11px] text-danger">{j.error}</div>}
              </td>
              <td className="px-3 py-2.5 text-muted">{new Date(j.createdAt).toLocaleString()}</td>
              <td className="px-3 py-2.5 text-right">
                <Button variant="ghost" onClick={() => setLogFor(j)}>
                  <ScrollText className="h-3.5 w-3.5" /> Log
                </Button>
                {j.status === "running" && (
                  <Button variant="ghost" onClick={() => cancel.mutate(j.id)}>
                    <X className="h-3.5 w-3.5" /> Cancel
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      )}

      <LogModal job={logFor} onClose={() => setLogFor(undefined)} />

      <NewImport open={open} onClose={() => setOpen(false)} servers={servers ?? []} />
    </div>
  );
}

function LogModal({ job, onClose }: { job?: any; onClose: () => void }) {
  const { data } = useQuery({
    queryKey: ["import-log", job?.id],
    queryFn: () => get(`/v1/imports/${job.id}/log`),
    enabled: !!job,
    refetchInterval: job?.status === "running" ? 1500 : false,
  });
  return (
    <Modal open={!!job} onClose={onClose} title={job ? `Import log · ${job.database}` : ""}>
      <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-surface2 p-3 font-mono text-[11px] text-muted">
        {data?.log || "no output"}
      </pre>
      <div className="mt-3 flex justify-end">
        <Button variant="ghost" onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}

function NewImport({ open, onClose, servers }: { open: boolean; onClose: () => void; servers: any[] }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string>();
  const create = useMutation({
    mutationFn: (b: any) => post("/v1/imports", b),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["imports"] });
      onClose();
    },
    onError: (e: any) => setError(`${e.message} (${e.code ?? ""})`),
  });

  return (
    <Modal open={open} onClose={onClose} title="New import">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          create.mutate({ serverId: f.get("serverId"), database: f.get("database"), sourceUrl: f.get("sourceUrl") });
        }}
      >
        <Field label="Target server">
          <Select name="serverId" required>
            {servers.map((s: any) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Target database (must exist and be empty)">
          <Input name="database" required placeholder="ndb_acme_db" />
        </Field>
        <Field label="Source connection string">
          <Input name="sourceUrl" required placeholder="postgres://user:pass@host:5432/dbname" />
        </Field>
        {error && <div className="text-[12px] text-danger">{error}</div>}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={create.isPending}>Start import</Button>
        </div>
      </form>
    </Modal>
  );
}

