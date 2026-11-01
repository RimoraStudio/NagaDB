import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Check, ChevronDown, Eye, FolderPlus, Layers, Plus, RefreshCw, Table2 } from "lucide-react";
import { useEffect, useState } from "react";
import { get, post } from "../api";
import { Button, Confirm, Field, Input, Modal, Select } from "./ui";
import { fmtBytes } from "../pages/ServerDetail";
import { useCan } from "../perm";

export function TableNav({
  serverId,
  database,
  dbKey,
  selTable,
  selSchemaParam,
}: {
  serverId: string;
  database: string;
  dbKey: string;
  selTable?: string;
  selSchemaParam?: string;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const canWrite = useCan("databases:write", { serverId });
  const { data: tables } = useQuery({
    queryKey: ["tables", serverId, database],
    queryFn: () => get(`/v1/servers/${serverId}/databases/${database}/tables`),
  });
  const { data: schemas, refetch: refetchSchemas } = useQuery({
    queryKey: ["schemas", serverId, database],
    queryFn: () => post(`/v1/servers/${serverId}/ops/list-schemas`, { database }).then((r) => r.result),
  });
  const [selSchema, setSelSchema] = useState("public");

  useEffect(() => {
    if (selSchemaParam) setSelSchema(selSchemaParam);
    else if (selTable?.includes(".")) setSelSchema(selTable.split(".")[0]);
  }, [selSchemaParam, selTable]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [tableQuery, setTableQuery] = useState("");
  const [newSchema, setNewSchema] = useState(false);
  const [creating, setCreating] = useState(false);

  const schemaOp = useMutation({
    mutationFn: ({ op, name }: { op: string; name: string }) =>
      post(`/v1/servers/${serverId}/ops/${op}`, { database, args: { name } }),
    onSettled: () => {
      refetchSchemas();
      qc.invalidateQueries({ queryKey: ["tables", serverId, database] });
    },
  });
  const vacuum = useMutation({
    mutationFn: () => post(`/v1/servers/${serverId}/databases/${database}/vacuum`, {}),
    onSettled: () => qc.invalidateQueries({ queryKey: ["tables", serverId, database] }),
  });

  const pick = (id: string) =>
    navigate({
      to: "/dashboard/databases/$key",
      params: { key: dbKey },
      search: { tab: "tables", t: id, s: id.split(".")[0] },
    });

  const shown = (tables ?? []).filter(
    (t: any) => t.schema === selSchema && (!tableQuery || t.name.includes(tableQuery.toLowerCase())),
  );

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-border bg-surface" aria-label="Tables">
      <div className="border-b border-border p-2.5">
        <div className="relative">
          <button
            onClick={() => setPickerOpen((o) => !o)}
            className="flex w-full items-center justify-between rounded-md border border-line bg-surface2 px-2.5 py-1.5 font-mono text-[12px] transition-colors hover:border-accent/40"
          >
            <span className="flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 text-faint" />
              {selSchema}
            </span>
            <ChevronDown className={`h-3.5 w-3.5 text-faint transition-transform ${pickerOpen ? "rotate-180" : ""}`} />
          </button>
          {pickerOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setPickerOpen(false)} />
              <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-[min(14rem,calc(100dvh-2rem))] overflow-y-auto overscroll-contain rounded-md border border-line bg-surface2 py-1 shadow-lg animate-in fade-in-0 slide-in-from-top-1 duration-100 motion-reduce:animate-none">
                {(schemas ?? []).map((s: any) => {
                  const count = (tables ?? []).filter((t: any) => t.schema === s.name).length;
                  return (
                    <button
                      key={s.name}
                      onClick={() => {
                        setSelSchema(s.name);
                        setPickerOpen(false);
                      }}
                      className={`flex w-full items-center justify-between px-3 py-1.5 font-mono text-[12px] transition-colors ${
                        s.name === selSchema ? "bg-accent/10 text-accent" : "text-muted hover:bg-surface3 hover:text-text"
                      }`}
                    >
                      {s.name}
                      <span className="flex items-center gap-1.5">
                        <span className="text-[10px] text-faint">{count}</span>
                        {s.name === selSchema && <Check className="h-3.5 w-3.5 text-accent" />}
                      </span>
                    </button>
                  );
                })}
                <button
                  onClick={() => {
                    setPickerOpen(false);
                    setNewSchema(true);
                  }}
                  className="flex w-full items-center gap-1.5 border-t border-line px-3 py-1.5 font-mono text-[12px] text-accent transition-colors hover:bg-surface3"
                >
                  <Plus className="h-3.5 w-3.5" /> New schema
                </button>
              </div>
            </>
          )}
        </div>
        <div className="mt-2 flex items-center justify-between">
          <input
            value={tableQuery}
            onChange={(e) => setTableQuery(e.target.value)}
            placeholder="Filter tables"
            className="w-28 rounded border border-line bg-surface2 px-2 py-1 font-mono text-[11px] outline-none focus:border-accent/50"
          />
          <div className="flex items-center gap-1">
            <button
              onClick={() => setCreating(true)}
              disabled={!canWrite}
              className="rounded p-1 text-faint transition-colors hover:bg-surface2 hover:text-accent disabled:opacity-40"
              title="Create table"
            >
              <Plus className="h-4 w-4" />
            </button>
            <button
              onClick={() => vacuum.mutate()}
              disabled={vacuum.isPending || !canWrite}
              className="rounded p-1 text-faint transition-colors hover:bg-surface2 hover:text-accent disabled:opacity-40"
              title="Vacuum analyze all"
            >
              <RefreshCw className={`h-4 w-4 ${vacuum.isPending ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>
      </div>

      <nav className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
        {shown.map((t: any) => {
          const id = `${t.schema}.${t.name}`;
          const active = selTable === id;
          return (
            <button
              key={id}
              onClick={() => pick(id)}
              className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors ${
                active ? "bg-accent/10 text-accent" : "text-muted hover:bg-surface2 hover:text-text"
              }`}
            >
              {t.kind === "view" ? (
                <Eye className={`h-4 w-4 shrink-0 ${active ? "text-accent" : "text-faint"}`} />
              ) : t.kind === "matview" ? (
                <Layers className={`h-4 w-4 shrink-0 ${active ? "text-accent" : "text-faint"}`} />
              ) : (
                <Table2 className={`h-4 w-4 shrink-0 ${active ? "text-accent" : "text-faint"}`} />
              )}
              <span className="min-w-0 flex-1 truncate font-mono text-[13px]">{t.name}</span>
              <span className="shrink-0 font-mono text-[11px] text-faint">{fmtBytes(t.sizeBytes)}</span>
            </button>
          );
        })}
        {tables && !shown.length && (
          <div className="px-2 py-6 text-center text-[12px] text-faint">no tables in {selSchema}</div>
        )}
      </nav>

      <div className="border-t border-border px-3 py-2 font-mono text-[10px] text-faint">
        {shown.length} object{shown.length === 1 ? "" : "s"}
      </div>

      {newSchema && (
        <Modal open onClose={() => setNewSchema(false)} title="Create schema">
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              const name = new FormData(e.currentTarget).get("name") as string;
              schemaOp.mutate(
                { op: "create-schema", name },
                {
                  onSuccess: () => {
                    setNewSchema(false);
                    setSelSchema(name);
                  },
                  onError: (e2: any) => alert(`${e2.message} (${e2.code ?? ""})`),
                },
              );
            }}
          >
            <Field label="Schema name">
              <Input name="name" required placeholder="analytics" />
            </Field>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" type="button" onClick={() => setNewSchema(false)}>
                Cancel
              </Button>
              <Button disabled={schemaOp.isPending}>Create</Button>
            </div>
          </form>
        </Modal>
      )}

      {creating && (
        <CreateTable
          serverId={serverId}
          database={database}
          schemas={(schemas ?? []).map((s: any) => s.name)}
          defaultSchema={selSchema}
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            qc.invalidateQueries({ queryKey: ["tables", serverId, database] });
            pick(id);
          }}
        />
      )}
    </aside>
  );
}

const PG_TYPES = [
  "text", "integer", "bigint", "serial", "boolean", "uuid", "numeric", "date",
  "timestamp", "timestamptz", "jsonb", "bytea", "varchar(255)",
];

export function CreateTable({
  serverId,
  database,
  schemas,
  defaultSchema,
  onClose,
  onCreated,
}: {
  serverId: string;
  database: string;
  schemas: string[];
  defaultSchema?: string;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const [cols, setCols] = useState([{ name: "id", type: "uuid", notNull: true, pk: true }]);
  const [err, setErr] = useState<string>();
  const create = useMutation({
    mutationFn: (b: any) => post(`/v1/servers/${serverId}/databases/${database}/tables`, b),
    onSuccess: (_r, v) => onCreated(`${v.schema || "public"}.${v.name}`),
    onError: (e: any) => setErr(`${e.message} (${e.code ?? ""})`),
  });
  return (
    <Modal open onClose={onClose} title="Create table">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          create.mutate({
            schema: (f.get("schema") as string) || "public",
            name: f.get("name"),
            columns: cols.filter((c) => c.name.trim() && c.type.trim()),
          });
        }}
      >
        <div className="grid grid-cols-3 gap-2">
          <Field label="Schema">
            <Select name="schema" defaultValue={defaultSchema ?? "public"}>
              {(schemas.length ? schemas : ["public"]).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          </Field>
          <div className="col-span-2">
            <Field label="Table name">
              <Input name="name" required placeholder="orders" />
            </Field>
          </div>
        </div>
        <div>
          <div className="mb-1 text-[12px] font-medium text-muted">Columns</div>
          <div className="space-y-1.5">
            {cols.map((c, i) => (
              <div key={i} className="grid grid-cols-[1fr_130px_44px_34px_26px] items-center gap-1.5">
                <Input
                  placeholder="column"
                  value={c.name}
                  onChange={(e) => setCols(cols.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                />
                <Select
                  value={c.type}
                  onChange={(e) => setCols(cols.map((x, j) => (j === i ? { ...x, type: e.target.value } : x)))}
                >
                  {PG_TYPES.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </Select>
                <label className="flex items-center gap-1 font-mono text-[10px] text-faint" title="NOT NULL">
                  <input
                    type="checkbox"
                    checked={c.notNull}
                    onChange={(e) => setCols(cols.map((x, j) => (j === i ? { ...x, notNull: e.target.checked } : x)))}
                    className="accent-[#3ddc84]"
                  />
                  nn
                </label>
                <label className="flex items-center gap-1 font-mono text-[10px] text-faint" title="PRIMARY KEY">
                  <input
                    type="checkbox"
                    checked={c.pk}
                    onChange={(e) => setCols(cols.map((x, j) => (j === i ? { ...x, pk: e.target.checked } : x)))}
                    className="accent-[#3ddc84]"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setCols(cols.filter((_, j) => j !== i))}
                  className="text-faint transition-colors hover:text-danger"
                  title="Remove column"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setCols([...cols, { name: "", type: "text", notNull: false, pk: false }])}
            className="mt-2 text-[11px] text-muted transition-colors hover:text-accent"
          >
            + add column
          </button>
        </div>
        {err && (
          <div className="rounded-md border border-danger/25 bg-danger/10 px-3 py-2 text-[12px] text-danger">{err}</div>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={create.isPending}>{create.isPending ? "Creating…" : "Create table"}</Button>
        </div>
      </form>
    </Modal>
  );
}
