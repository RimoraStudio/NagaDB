import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams, useSearch, Link, useNavigate } from "@tanstack/react-router";
import { Activity, AlertTriangle, Archive, ArrowDown, ArrowUp, ArrowUpDown, Calendar, Camera, Check, ChevronDown, CircleUserRound, Columns3, Copy, CopyPlus, Database, Download, Ellipsis, Eye, EyeOff, FileCode, FolderPlus, Gauge, GitBranch, GitCompareArrows, KeyRound, Layers, ListFilter, OctagonX, Pause, Pencil, Play, Plus, RotateCcw, Rows3, Table2, Trash2, RefreshCw, Puzzle, Undo2, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, del, get, getToken, patch, post } from "../api";
import { Badge, Button, Card, Confirm, Empty, EngineLogo, Field, Input, MiniSelect, Modal, Select, SkeletonRows, Stat, StatusDot, Table } from "../components/ui";
import { AreaChart, fmtBytes, OpsPanel, SqlPanel } from "./ServerDetail";
import { useCan } from "../perm";
import { toast } from "sonner";
import clsx from "clsx";
import { MongoDatabasePage } from "./MongoDatabase";
import { RedisDatabasePage } from "./RedisDatabase";

const tone = (s: string) =>
  s === "active" ? "ok" : s === "failed" ? "bad" : s === "deprovisioned" ? "neutral" : "warn";

export function DatabaseDetailPage() {
  const { key } = useParams({ from: "/dashboard/databases/$key" });
  const { tab, t: selTable, b: selBranch, s: selSchemaParam } = useSearch({ from: "/dashboard/databases/$key" }) as {
    tab: string;
    t?: string;
    b?: string;
    s?: string;
  };
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [creds, setCreds] = useState<any>();

  const { data: database, isLoading } = useQuery({
    queryKey: ["database", key],
    queryFn: () => get(`/v1/databases/${key}`),
  });
  const canWrite = useCan("databases:write", { serverId: database?.serverId, dbKey: key });
  const canReadServer = useCan("servers:read", { serverId: database?.serverId });
  const caps = database?.serverCaps as Record<string, boolean> | undefined;
  const { data: imports } = useQuery({
    queryKey: ["imports", database?.serverId, database?.database],
    queryFn: () => get(`/v1/imports?serverId=${database.serverId}&database=${encodeURIComponent(database.database)}`),
    enabled: !!database && !["mongodb", "redis"].includes(database.engine) && tab === "settings",
    refetchInterval: 3000,
  });
  const { data: tables } = useQuery({
    queryKey: ["tables", database?.serverId, database?.database],
    queryFn: () => get(`/v1/servers/${database.serverId}/databases/${database.database}/tables`),
    enabled: !!database && !["mongodb", "redis"].includes(database.engine) && (tab === "tables" || tab === "overview" || tab === "settings"),
  });
  const { data: schemas, refetch: refetchSchemas } = useQuery({
    queryKey: ["schemas", database?.serverId, database?.database],
    queryFn: () =>
      post(`/v1/servers/${database.serverId}/ops/list-schemas`, { database: database.database }).then((r) => r.result),
    enabled: !!database && !["mongodb", "redis"].includes(database.engine) && tab === "tables",
  });
  const schemaOp = useMutation({
    mutationFn: ({ op, name }: { op: string; name: string }) =>
      post(`/v1/servers/${database.serverId}/ops/${op}`, { database: database.database, args: { name } }),
    onSettled: () => {
      refetchSchemas();
      qc.invalidateQueries({ queryKey: ["tables", database.serverId, database.database] });
    },
  });
  const [selSchema, setSelSchema] = useState("public");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [newSchema, setNewSchema] = useState(false);
  const [creating, setCreating] = useState(false);
  const [tableQuery, setTableQuery] = useState("");
  const { data: extensions } = useQuery({
    queryKey: ["exts", database?.serverId, database?.database],
    queryFn: () => get(`/v1/servers/${database.serverId}/databases/${database.database}/extensions`),
    enabled: !!database && !["mongodb", "redis"].includes(database.engine) && tab === "extensions",
  });
  const { data: svDbs } = useQuery({
    queryKey: ["svdbs", database?.serverId],
    queryFn: () => get(`/v1/servers/${database.serverId}/databases`),
    enabled: !!database && !["mongodb", "redis"].includes(database.engine) && canReadServer && (tab === "overview" || tab === "branches"),
  });
  const { data: activity } = useQuery({
    queryKey: ["svactivity", database?.serverId],
    queryFn: () => get(`/v1/servers/${database.serverId}/activity`),
    enabled: !!database && !["mongodb", "redis"].includes(database.engine) && canReadServer && (tab === "activity" || tab === "overview"),
    refetchInterval: 5000,
  });
  const { data: dbMetrics } = useQuery({
    queryKey: ["dbmetrics", key],
    queryFn: () => get(`/v1/databases/${key}/metrics`),
    enabled: !!database && !["mongodb", "redis"].includes(database.engine) && tab === "overview",
    refetchInterval: 300_000,
  });
  const [extQuery, setExtQuery] = useState("");
  const [hmHover, setHmHover] = useState<number>();
  const [schemaOpen, setSchemaOpen] = useState(false);
  const [schemaName, setSchemaName] = useState("");
  const [schemaError, setSchemaError] = useState<string>();
  const { data: dbSchemas } = useQuery({
    queryKey: ["db-schemas", database?.serverId, database?.database],
    queryFn: () => get(`/v1/servers/${database.serverId}/databases/${database.database}/schemas`),
    enabled: !!database && !["mongodb", "redis"].includes(database.engine) && tab === "schemas",
  });
  const createSchema = useMutation({
    mutationFn: (name: string) =>
      post(`/v1/servers/${database.serverId}/databases/${database.database}/schemas`, { name }),
    onSuccess: () => {
      setSchemaOpen(false);
      setSchemaName("");
      setSchemaError(undefined);
      qc.invalidateQueries({ queryKey: ["db-schemas"] });
      qc.invalidateQueries({ queryKey: ["tables"] });
    },
    onError: (e: any) => setSchemaError(e.message),
  });
  const dropSchema = useMutation({
    mutationFn: (name: string) =>
      del(`/v1/servers/${database.serverId}/databases/${database.database}/schemas/${encodeURIComponent(name)}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["db-schemas"] });
      qc.invalidateQueries({ queryKey: ["tables"] });
    },
  });
  const [copied, setCopied] = useState(false);
  const [view, setView] = useState<"structure" | "data">("data");
  const { data: tableDetail } = useQuery({
    queryKey: ["table", database?.serverId, database?.database, selTable],
    queryFn: () =>
      get(`/v1/servers/${database.serverId}/databases/${database.database}/tables/${encodeURIComponent(selTable!)}`),
    enabled: !!database && !["mongodb", "redis"].includes(database.engine) && !!selTable,
  });
  const { data: branches } = useQuery({
    queryKey: ["branches", key],
    queryFn: () => get(`/v1/databases/${key}/branches`),
    enabled: !!database && !["mongodb", "redis"].includes(database.engine) && (tab === "branches" || (tab === "overview" && !database.parentId)),
    refetchInterval: 5000,
  });
  const familyRootKey = database?.parentId ? database.rootKey : key;
  const { data: familyRoot } = useQuery({
    queryKey: ["database", familyRootKey],
    queryFn: () => get(`/v1/databases/${familyRootKey}`),
    enabled: !!database?.parentId && !["mongodb", "redis"].includes(database.engine) && !!familyRootKey && (tab === "overview" || tab === "branches"),
  });
  const { data: familyBranches } = useQuery({
    queryKey: ["branches", familyRootKey],
    queryFn: () => get(`/v1/databases/${familyRootKey}/branches`),
    enabled: !!database?.parentId && !["mongodb", "redis"].includes(database.engine) && !!familyRootKey && tab === "overview",
  });
  const family: any[] | undefined = !database
    ? undefined
    : database.parentId
      ? familyRoot && familyBranches
        ? [familyRoot, ...familyBranches.filter((b: any) => b.status !== "deprovisioned")]
        : undefined
      : branches
        ? [database, ...branches.filter((b: any) => b.status !== "deprovisioned")]
        : undefined;
  const selBranchKey = selBranch ?? key;
  const { data: selDbRec } = useQuery({
    queryKey: ["database", selBranchKey],
    queryFn: () => get(`/v1/databases/${selBranchKey}`),
    enabled: !!database && !["mongodb", "redis"].includes(database.engine) && tab === "branches",
  });
  const { data: selDbTables } = useQuery({
    queryKey: ["tables", selDbRec?.serverId, selDbRec?.database],
    queryFn: () => get(`/v1/servers/${selDbRec.serverId}/databases/${selDbRec.database}/tables`),
    enabled: !!selDbRec && database?.engine !== "mongodb" && database?.engine !== "redis" && tab === "branches",
  });
  const [menuFor, setMenuFor] = useState<{ key: string; x: number; y: number }>();
  const [branchAction, setBranchAction] = useState<{ key: string; kind: "reset" | "delete" }>();
  const [branchTyped, setBranchTyped] = useState("");
  const [diffKey, setDiffKey] = useState<string>();
  const { data: diff, isFetching: diffLoading, error: diffError } = useQuery({
    queryKey: ["db-diff", diffKey],
    queryFn: () => get(`/v1/databases/${diffKey}/diff`),
    enabled: !!diffKey,
  });
  const [branching, setBranching] = useState(false);
  const [branchFrom, setBranchFrom] = useState<string>();
  const [branchError, setBranchError] = useState<string>();
  const [branchMode, setBranchMode] = useState<"full" | "schema" | "empty">("full");
  const createBranch = useMutation({
    mutationFn: ({ key: bk, mode }: { key: string; mode: string }) => {
      toast.loading(`Creating branch ${bk}…`, { id: `branch-${bk}` });
      return post(`/v1/databases/${branchFrom ?? key}/branch`, { key: bk, mode });
    },
    onSuccess: (r: any, v) => {
      toast.success(`Branch ${v.key} is ready`, { id: `branch-${v.key}` });
      setBranching(false);
      setBranchError(undefined);
      setCreds({ ...r, _branch: true });
      qc.invalidateQueries({ queryKey: ["branches"] });
    },
    onError: (e: any, v) => {
      toast.error(`Branch ${v.key} failed`, { id: `branch-${v.key}`, description: e.message });
      setBranchError(e.message);
    },
  });

  const terminate = useMutation({
    mutationFn: (pid: number) => post(`/v1/servers/${database.serverId}/activity/${pid}/terminate`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["svactivity", database.serverId] }),
  });

  const rotate = useMutation({
    mutationFn: () => post(`/v1/databases/${key}/rotate`),
    onSuccess: (r) => setCreds(r),
  });
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameName, setRenameName] = useState("");
  const [renameError, setRenameError] = useState<string>();
  const rename = useMutation({
    mutationFn: (name: string) => patch(`/v1/databases/${key}`, { database: name }),
    onSuccess: () => {
      setRenameOpen(false);
      setRenameName("");
      setRenameError(undefined);
      qc.invalidateQueries({ queryKey: ["database"] });
      qc.invalidateQueries({ queryKey: ["databases"] });
      qc.invalidateQueries({ queryKey: ["tables"] });
      qc.invalidateQueries({ queryKey: ["db-schemas"] });
    },
    onError: (e: any) => setRenameError(`${e.message}${e.code ? ` (${e.code})` : ""}`),
  });
  const [deprovError, setDeprovError] = useState<string>();
  const remove = useMutation({
    mutationFn: (force?: boolean) => {
      toast.loading(`Deprovisioning ${key}…`, { id: `deprov-${key}` });
      return del(`/v1/databases/${key}${force ? "?force=1" : ""}`);
    },
    onSuccess: () => {
      toast.success(`${key} deprovisioned`, { id: `deprov-${key}` });
      qc.invalidateQueries({ queryKey: ["databases"] });
      navigate({ to: "/dashboard/databases" });
    },
    onError: (e: any) => {
      setDeprovError(e.message);
      toast.error(`Deprovision failed for ${key}`, { id: `deprov-${key}`, description: e.message });
    },
  });
  const clearDb = useMutation({
    mutationFn: (mode: "data" | "all") => post(`/v1/databases/${key}/clear`, { mode }),
    onSuccess: (r: any, mode) => {
      const parts = [
        typeof r?.rowsCleared === "number" ? `${r.rowsCleared.toLocaleString()} rows` : undefined,
        r?.freedBytes ? `${fmtBytes(r.freedBytes)} freed` : undefined,
      ].filter(Boolean).join(", ");
      toast.success(
        (mode === "data" ? "All rows cleared" : "Database wiped to an empty schema") + (parts ? ` — ${parts}` : ""),
      );
      qc.invalidateQueries({ queryKey: ["tables", database.serverId, database.database] });
      qc.invalidateQueries({ queryKey: ["database", key] });
    },
  });
  const removeBranch = useMutation({
    mutationFn: (branchKey: string) => {
      toast.loading(`Deleting branch ${branchKey}…`, { id: `del-${branchKey}` });
      return del(`/v1/databases/${branchKey}`);
    },
    onSuccess: (_r, branchKey) => toast.success(`Branch ${branchKey} deleted`, { id: `del-${branchKey}` }),
    onError: (e: any, branchKey) =>
      toast.error(`Failed to delete ${branchKey}`, { id: `del-${branchKey}`, description: e.message }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["branches"] });
      qc.invalidateQueries({ queryKey: ["databases"] });
    },
  });
  const resetBranch = useMutation({
    mutationFn: (branchKey: string) => {
      toast.loading(`Resetting ${branchKey} from parent…`, { id: `reset-${branchKey}` });
      return post(`/v1/databases/${branchKey}/reset`);
    },
    onSuccess: (_r, branchKey) => toast.success(`${branchKey} reset complete`, { id: `reset-${branchKey}` }),
    onError: (e: any, branchKey) =>
      toast.error(`Reset failed for ${branchKey}`, { id: `reset-${branchKey}`, description: e.message }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["branches"] });
      qc.invalidateQueries({ queryKey: ["database"] });
    },
  });
  const cancelImport = useMutation({
    mutationFn: (id: string) => del(`/v1/imports/${id}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["imports"] }),
  });
  const [exporting, setExporting] = useState(false);
  const doExport = async () => {
    setExporting(true);
    try {
      const res = await fetch(`/v1/databases/${key}/export`, {
        headers: { authorization: `Bearer ${getToken()}` },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? "export failed");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${key}.dump`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setExporting(false);
    }
  };
  const [importOpen, setImportOpen] = useState(false);
  const [importUrl, setImportUrl] = useState("");
  const [importMode, setImportMode] = useState<"url" | "file">("url");
  const [importFile, setImportFile] = useState<File>();
  const [importError, setImportError] = useState<string>();
  const startFileImport = useMutation({
    mutationFn: (file: File) =>
      api(
        `/v1/imports/file?serverId=${database.serverId}&database=${encodeURIComponent(database.database)}&filename=${encodeURIComponent(file.name)}`,
        { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file },
      ),
    onSuccess: () => {
      setImportOpen(false);
      setImportFile(undefined);
      setImportError(undefined);
      qc.invalidateQueries({ queryKey: ["imports"] });
      toast.success("Import started");
    },
    onError: (e: any) => setImportError(`${e.message}${e.code ? ` (${e.code})` : ""}`),
  });
  const startImport = useMutation({
    mutationFn: (sourceUrl: string) =>
      post("/v1/imports", { serverId: database.serverId, database: database.database, sourceUrl }),
    onSuccess: () => {
      setImportOpen(false);
      setImportUrl("");
      setImportError(undefined);
      qc.invalidateQueries({ queryKey: ["imports"] });
    },
    onError: (e: any) => setImportError(`${e.message}${e.code ? ` (${e.code})` : ""}`),
  });
  const vacuum = useMutation({
    mutationFn: (table?: string) =>
      post(`/v1/servers/${database.serverId}/databases/${database.database}/vacuum`, table ? { table } : {}),
    onSettled: () => qc.invalidateQueries({ queryKey: ["tables", database.serverId, database.database] }),
  });
  const toggleExt = useMutation({
    mutationFn: ({ ext, on }: { ext: string; on: boolean }) =>
      on
        ? post(`/v1/servers/${database.serverId}/databases/${database.database}/extensions`, { extension: ext })
        : del(`/v1/servers/${database.serverId}/databases/${database.database}/extensions/${ext}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["exts", database.serverId, database.database] }),
  });
  const [addCol, setAddCol] = useState<{ schema: string; table: string }>();
  const [colType, setColType] = useState("text");
  const [colErr, setColErr] = useState<string>();
  const addColumn = useMutation({
    mutationFn: (args: { name: string; type: string; nullable: boolean; default?: string }) =>
      post(`/v1/servers/${database.serverId}/ops/add_column`, {
        database: database.database,
        args: { schema: addCol!.schema, table: addCol!.table, ...args },
      }),
    onSuccess: () => {
      setAddCol(undefined);
      setColErr(undefined);
      qc.invalidateQueries({ queryKey: ["table", database.serverId, database.database] });
    },
    onError: (e: any) => setColErr(`${e.message}${e.code ? ` (${e.code})` : ""}`),
  });
  const dropColumn = useMutation({
    mutationFn: (a: { schema: string; table: string; name: string }) =>
      post(`/v1/servers/${database.serverId}/ops/drop_column`, {
        database: database.database,
        args: a,
      }),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: ["table", database.serverId, database.database] }),
    onError: (e: any) => toast.error("Drop column failed", { description: e.message }),
  });
  const [editCol, setEditCol] = useState<{ schema: string; table: string; col: any }>();
  const [editColType, setEditColType] = useState("text");
  const [editColClearDef, setEditColClearDef] = useState(false);
  const [editColErr, setEditColErr] = useState<string>();
  const alterColumn = useMutation({
    mutationFn: (args: { type?: string; nullable?: boolean; default?: string | null }) =>
      post(`/v1/servers/${database.serverId}/ops/alter_column`, {
        database: database.database,
        args: {
          schema: editCol!.schema,
          table: editCol!.table,
          column: editCol!.col.name,
          ...args,
        },
      }),
    onSuccess: () => {
      setEditCol(undefined);
      setEditColErr(undefined);
      qc.invalidateQueries({ queryKey: ["table", database.serverId, database.database] });
    },
    onError: (e: any) => setEditColErr(`${e.message}${e.code ? ` (${e.code})` : ""}`),
  });
  const [ddlOpen, setDdlOpen] = useState(false);
  const ddl = useMutation({
    mutationFn: () =>
      post(`/v1/servers/${database.serverId}/ops/table_ddl`, {
        database: database.database,
        args: { schema: tableDetail.schema, table: tableDetail.name },
      }),
  });

  useEffect(() => {
    if (tab !== "tables" || selTable || !tables?.length) return;
    const first = selSchemaParam
      ? tables.find((t: any) => t.schema === selSchemaParam)
      : tables[0];
    if (!first) return;
    navigate({
      to: ".",
      search: { tab: "tables", t: `${first.schema}.${first.name}`, s: first.schema },
      replace: true,
    });
  }, [tab, selTable, tables, selSchemaParam]);

  if (isLoading) return <SkeletonRows n={4} />;
  if (!database) return <div className="text-muted">database not found.</div>;
  if (database.engine === "mongodb") return <MongoDatabasePage database={database} />;
  if (database.engine === "redis") return <RedisDatabasePage database={database} tab={tab} />;

  const dbImports = (imports ?? []).filter((j: any) => j.database === database.database);

  return (
    <div>
      {tab !== "tables" && (
      <div className="mb-4 flex items-start justify-between">
        <div className="flex items-start gap-3">
          <span className="relative flex h-7 w-7 shrink-0 self-center">
            <EngineLogo engine={database.engine ?? "postgres"} className="h-7 w-7 shrink-0" />
            <span className="absolute -bottom-0.5 -right-0.5 flex [&_.status-dot]:h-2 [&_.status-dot]:w-2 [&_.status-dot]:ring-1 [&_.status-dot]:ring-panel">
              <StatusDot status={database.status === "active" ? "ok" : database.status === "failed" ? "bad" : "unknown"} live={database.status === "active"} />
            </span>
          </span>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-semibold tracking-tight">{database.key}</h1>
            </div>
          </div>
          <Badge tone={tone(database.status) as any}>{database.status}</Badge>
        </div>
        {family && family.length > 1 && (
          <div className="shrink-0">
            <MiniSelect
              value={key}
              options={family.map((m: any) => ({
                v: m.key,
                label: m.key === key
                  ? `${m.key} (current)`
                  : m.parentId ? `${m.key} · branch` : `${m.key} (primary)`,
              }))}
              onChange={(k) =>
                k !== key &&
                navigate({
                  to: "/dashboard/databases/$key",
                  params: { key: k },
                  search: { tab: "overview" },
                })
              }
            />
          </div>
        )}
      </div>
      )}

      {tab === "overview" && (() => {
        const live = (svDbs ?? []).find((d: any) => d.name === database.database);
        return (
          <div className="space-y-4">
            {tables && tables.length === 0 && database.status === "active" && (
              <div className="flex items-center justify-between rounded-lg border border-dashed border-border2 bg-surface/50 px-4 py-3">
                <div className="flex items-center gap-2.5 text-[13px] text-muted">
                  <Database className="h-4 w-4 text-faint" />
                  {database.parentId
                    ? "This branch is blank. Import an external Postgres database into it."
                    : "This database is empty. Import an external Postgres database to get started."}
                </div>
                <Button variant="outline" onClick={() => setImportOpen(true)} disabled={!canWrite}>
                  <Plus className="h-3.5 w-3.5" /> Import data
                </Button>
              </div>
            )}
            <div className="grid grid-cols-4 gap-3">
              <Stat label="Size" value={live ? fmtBytes(live.sizeBytes) : "—"} icon={<Database className="h-4 w-4" />} highlight />
              <Stat label="Connections" value={live?.connections ?? "—"} icon={<Activity className="h-4 w-4" />} />
              <Stat
                label="Cache hit"
                value={live ? (live.cacheHitPct === null ? "—" : `${live.cacheHitPct}%`) : "—"}
                sub={(live?.deadlocks ?? 0) > 0 ? `${live.deadlocks} deadlocks` : undefined}
                icon={<Puzzle className="h-4 w-4" />}
              />
              <Stat label="Tables" value={tables?.length ?? "—"} icon={<Table2 className="h-4 w-4" />} />
            </div>

            {dbMetrics?.heatmap?.length > 0 && (() => {
              const hm = dbMetrics.heatmap;
              const cell = (h: number) => hm.find((x: any) => x.hour === h);
              const max = Math.max(1, ...hm.map((x: any) => x.avgConns));
              const peak = hm.reduce((a: any, b: any) => (b.avgConns > (a?.avgConns ?? -1) ? b : a), null);
              const hover = hmHover !== undefined ? cell(hmHover) : undefined;
              const series = dbMetrics.series ?? [];
              const connPts = series.map((s: any) => s.connections ?? 0);
              const commitPts = series.map((s: any, i: number) => {
                const p = series[i - 1];
                if (!p) return 0;
                const dt = Math.max(1, (new Date(s.createdAt).getTime() - new Date(p.createdAt).getTime()) / 1000);
                return Math.max(0, ((s.commits ?? 0) - (p.commits ?? 0)) / dt);
              });
              return (
                <Card className="p-5">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">
                      Activity · last 7 days
                    </span>
                    {hmHover !== undefined ? (
                      <span className="font-mono text-[11px] text-text">
                        {String(hmHover).padStart(2, "0")}:00 ·{" "}
                        {hover ? `${hover.avgConns.toFixed(1)} conns · ${hover.commitsDelta} txns` : "no data"}
                      </span>
                    ) : peak ? (
                      <span className="font-mono text-[11px] text-faint">
                        peak ~{String(peak.hour).padStart(2, "0")}:00 · {peak.avgConns.toFixed(1)} conns
                      </span>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-3 gap-6">
                    <div>
                      <div className="mb-1.5 flex items-baseline justify-between">
                        <span className="text-[10px] uppercase tracking-wide text-faint">conns</span>
                        <span className="font-mono text-[11px] tabular-nums text-accent">
                          {connPts.length ? connPts[connPts.length - 1] : "—"}
                        </span>
                      </div>
                      <AreaChart points={connPts} color="#3ddc84" times={series.map((s: any) => new Date(s.createdAt).getTime())} />
                    </div>
                    <div>
                      <div className="mb-1.5 flex items-baseline justify-between">
                        <span className="text-[10px] uppercase tracking-wide text-faint">commits/s</span>
                        <span className="font-mono text-[11px] tabular-nums text-accent">
                          {commitPts.length ? commitPts[commitPts.length - 1].toFixed(2) : "—"}
                        </span>
                      </div>
                      <AreaChart points={commitPts} color="#60a5fa" times={series.map((s: any) => new Date(s.createdAt).getTime())} />
                    </div>
                    <div>
                      <div className="mb-1.5 text-[10px] uppercase tracking-wide text-faint">connections by hour</div>
                      <div className="grid grid-cols-[repeat(24,minmax(0,1fr))] gap-px">
                        {Array.from({ length: 24 }, (_, h) => {
                          const c = cell(h);
                          const a = c ? Math.max(0.06, c.avgConns / max) : 0;
                          return (
                            <div
                              key={h}
                              onMouseEnter={() => setHmHover(h)}
                              onMouseLeave={() => setHmHover(undefined)}
                              className={`h-10 cursor-crosshair rounded-[2px] ${hmHover === h ? "ring-1 ring-text" : ""} ${!c ? "bg-surface3" : ""}`}
                              style={c ? { backgroundColor: `rgba(61,220,132,${a.toFixed(2)})` } : undefined}
                            />
                          );
                        })}
                      </div>
                      <div className="mt-1 flex justify-between font-mono text-[9px] text-faint">
                        <span>00</span><span>06</span><span>12</span><span>18</span><span>23</span>
                      </div>
                    </div>
                  </div>
                </Card>
              );
            })()}

            <Card className="p-5">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">Connection</span>
                <Badge tone={tone(database.status) as any}>{database.status}</Badge>
              </div>
              <ConnString dbKey={key} c={database} />
              <div className="mt-4 grid grid-cols-3 gap-x-6 gap-y-2.5 border-t border-line pt-4">
                <Kv k="host" v={database.host} mono />
                <Kv k="port" v={String(database.port)} mono />
                <Kv k="database" v={database.database} mono />
                <Kv k="user" v={database.user} mono />
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-faint">password</div>
                  <PasswordValue dbKey={key} />
                </div>
                <Kv k="ssl" v={database.ssl} mono />
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-faint">server</div>
                  <Link
                    to="/dashboard/servers/$id"
                    params={{ id: database.serverId }}
                    search={{ tab: "all" }}
                    className="text-[12.5px] hover:text-accent"
                  >
                    {database.serverName}
                  </Link>
                </div>
                <Kv k="created" v={new Date(database.createdAt).toLocaleDateString()} />
                {live && <Kv k="encoding" v={`${live.encoding} · ${live.collate}`} mono />}
              </div>
            </Card>

            <DbUsersCard dbKey={key} database={database} canWrite={canWrite} onCreds={setCreds} />

            <div className="grid grid-cols-2 gap-4">
              <Card className="p-5">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">Largest tables</span>
                  <Link to="." search={{ tab: "tables" }} className="text-[11px] text-muted transition-colors hover:text-accent">
                    view all
                  </Link>
                </div>
                {!tables ? (
                  <SkeletonRows n={3} />
                ) : !tables.length ? (
                  <div className="text-[12.5px] text-muted">No user tables yet.</div>
                ) : (
                  <div className="space-y-1">
                    {[...tables]
                      .sort((a: any, b: any) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0))
                      .slice(0, 5)
                      .map((t: any) => (
                        <button
                          key={`${t.schema}.${t.name}`}
                          onClick={() => navigate({ to: ".", search: { tab: "tables", t: `${t.schema}.${t.name}` } })}
                          className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-surface2"
                        >
                          <span className="min-w-0 flex-1 truncate font-mono text-[12px]">
                            {t.schema !== "public" && <span className="text-faint">{t.schema}.</span>}
                            {t.name}
                          </span>
                          <span className="shrink-0 font-mono text-[10.5px] text-faint">{fmtBytes(t.sizeBytes)}</span>
                        </button>
                      ))}
                  </div>
                )}
              </Card>
              <Card className="p-5">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">Live connections</span>
                  <Link to="." search={{ tab: "activity" }} className="text-[11px] text-muted transition-colors hover:text-accent">
                    view all
                  </Link>
                </div>
                {(() => {
                  const conns = (activity ?? []).filter(
                    (a: any) => (a.database ?? a.datname) === database.database,
                  );
                  if (!activity) return <SkeletonRows n={3} />;
                  if (!conns.length)
                    return <div className="text-[12.5px] text-muted">No active connections.</div>;
                  return (
                    <div className="space-y-1">
                      {conns.slice(0, 5).map((a: any) => (
                        <div key={a.pid} className="flex items-center gap-2.5 rounded-md px-2 py-1.5">
                          <StatusDot status={a.state === "active" ? "ok" : "unknown"} live={a.state === "active"} />
                          <span className="font-mono text-[11px] text-muted">{a.usename ?? a.user}</span>
                          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-faint" title={a.query}>
                            {a.query}
                          </span>
                          <span className="shrink-0 font-mono text-[10.5px] text-faint">
                            {a.duration?.split(".")[0]}
                          </span>
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </Card>
            </div>
          </div>
        );
      })()}

      {tab === "tables" && (
        !tables ? (
          <SkeletonRows n={4} />
        ) : (
        <div>
          <div className="min-w-0 flex-1">
            {!tables.length ? (
              <Empty
                icon={<Database className="h-6 w-6" />}
                title="No tables"
                hint={
                  database.parentId
                    ? "This branch is blank. Import from an external database, or use + in the sidebar to create tables."
                    : "This database has no user tables yet. Import a schema, or use + in the sidebar to create one."
                }
                action={
                  canWrite && database.status === "active" ? (
                    <Button onClick={() => setImportOpen(true)}>
                      <Plus className="h-3.5 w-3.5" /> Import data
                    </Button>
                  ) : undefined
                }
              />
            ) : !selTable ? (
              <Card className="p-8 text-center text-muted">Pick a table.</Card>
            ) : !tableDetail ? (
              <SkeletonRows n={4} />
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[14px] font-semibold">
                      {tableDetail.schema !== "public" && <span className="text-faint">{tableDetail.schema}.</span>}
                      {tableDetail.name}
                    </span>
                    {tableDetail.kind !== "table" && <Badge tone="neutral">{tableDetail.kind}</Badge>}
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex rounded-lg border border-line bg-surface2 p-0.5">
                      {(
                        [
                          { v: "data", label: "Data", icon: Rows3 },
                          { v: "structure", label: "Structure", icon: Columns3 },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.v}
                          onClick={() => setView(m.v)}
                          className={clsx(
                            "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                            view === m.v ? "bg-surface text-text shadow-sm" : "text-muted hover:text-text",
                          )}
                        >
                          <m.icon className={clsx("h-3.5 w-3.5", view === m.v && "text-accent")} />
                          {m.label}
                        </button>
                      ))}
                    </div>
                    {view === "structure" && tableDetail.kind === "table" && (
                      <Button variant="outline" onClick={() => vacuum.mutate(tableDetail.name)} disabled={vacuum.isPending || !canWrite}>
                        <RefreshCw className="h-3.5 w-3.5" /> Vacuum analyze
                      </Button>
                    )}
                    {view === "structure" && (
                      <Button
                        variant="outline"
                        onClick={() => {
                          setDdlOpen(true);
                          ddl.mutate();
                        }}
                      >
                        <FileCode className="h-3.5 w-3.5" /> DDL
                      </Button>
                    )}
                  </div>
                </div>
                {view === "data" ? (
                  <TableDataView
                    serverId={database.serverId}
                    database={database.database}
                    table={selTable!}
                    columns={tableDetail.columns.map((c: any) => c.name)}
                    pks={tableDetail.columns.filter((c: any) => c.pk).map((c: any) => c.name)}
                    fks={tableDetail.fks ?? []}
                    canWrite={canWrite}
                    readOnly={tableDetail.kind !== "table"}
                  />
                ) : (
                <>
                {tableDetail.stats && (
                  <div className="grid grid-cols-4 gap-3">
                    <Stat label="Rows" value={tableDetail.stats.rows.toLocaleString()} />
                    <Stat label="Size" value={fmtBytes(tableDetail.stats.sizeBytes)} />
                    <Stat label="Dead tuples" value={tableDetail.stats.deadTuples.toLocaleString()} />
                    <Stat label="Seq/Idx scans" value={`${tableDetail.stats.seqScans}/${tableDetail.stats.idxScans}`} />
                  </div>
                )}
                <Card className="p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">
                      Columns · {tableDetail.columns.length}
                    </span>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setColType("text");
                        setColErr(undefined);
                        setAddCol({ schema: tableDetail.schema, table: tableDetail.name });
                      }}
                      disabled={!canWrite || tableDetail.kind !== "table"}
                    >
                      <Plus className="h-3.5 w-3.5" /> Add column
                    </Button>
                  </div>
                  <Table head={["Name", "Type", "Null", "Default", "PK", ""]}>
                    {tableDetail.columns.map((c: any) => (
                      <tr key={c.name}>
                        <td className="px-4 py-1.5 font-mono text-[12px]">{c.name}</td>
                        <td className="px-4 py-1.5 font-mono text-[11px] text-muted">{c.type}</td>
                        <td className="px-4 py-1.5 font-mono text-[11px] text-muted">{c.nullable ? "yes" : "no"}</td>
                        <td className="max-w-48 truncate px-4 py-1.5 font-mono text-[11px] text-muted" title={c.default ?? ""}>
                          {c.default ?? "—"}
                        </td>
                        <td className="px-4 py-1.5">{c.pk && <Badge tone="ok">pk</Badge>}</td>
                        <td className="px-2 py-1.5 text-right">
                          {canWrite && tableDetail.kind === "table" && (
                            <span className="flex items-center justify-end gap-0.5">
                              <button
                                onClick={() => {
                                  setEditCol({ schema: tableDetail.schema, table: tableDetail.name, col: c });
                                  setEditColType(COL_TYPES.includes(c.type) ? c.type : "custom");
                                  setEditColClearDef(false);
                                  setEditColErr(undefined);
                                }}
                                className="rounded p-1 text-faint transition-colors hover:text-accent"
                                title="Alter column"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <Confirm
                                title={`Drop column ${c.name}?`}
                                desc={`Drops ${c.name} from ${tableDetail.schema}.${tableDetail.name}. Data in the column is lost.`}
                                confirmLabel="Drop"
                                destructive
                                onConfirm={() =>
                                  dropColumn.mutate({ schema: tableDetail.schema, table: tableDetail.name, name: c.name })
                                }
                                trigger={
                                  <button
                                    className="rounded p-1 text-faint transition-colors hover:text-danger"
                                    title="Drop column"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                }
                              />
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </Table>
                </Card>
                <Card className="p-4">
                  <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-faint">
                    Indexes · {tableDetail.indexes.length}
                  </div>
                  {tableDetail.indexes.length === 0 ? (
                    <div className="text-[12px] text-muted">no indexes</div>
                  ) : (
                    <div className="space-y-2">
                      {tableDetail.indexes.map((i: any) => (
                        <div key={i.name} className="rounded-md border border-line bg-surface2 px-3 py-2">
                          <div className="flex items-center justify-between">
                            <span className="font-mono text-[12px]">{i.name}</span>
                            <span className="font-mono text-[11px] text-muted">{fmtBytes(i.sizeBytes)}</span>
                          </div>
                          <div className="mt-1 truncate font-mono text-[10px] text-faint" title={i.def}>
                            {i.def}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
                </>
                )}
              </div>
            )}
          </div>
          <DbObjects serverId={database.serverId} database={database.database} />
        </div>
        )
      )}

      {tab === "schemas" && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">
              {dbSchemas ? `${dbSchemas.length} schemas` : "Schemas"}
            </span>
            <Button onClick={() => setSchemaOpen(true)} disabled={!canWrite}>
              <Plus className="h-3.5 w-3.5" /> Schema
            </Button>
          </div>
          {!dbSchemas ? (
            <SkeletonRows n={3} />
          ) : dbSchemas.length === 0 ? (
            <Empty
              title="No schemas"
              hint="Create a schema to organize tables, views, and functions into namespaces."
              action={
                <Button onClick={() => setSchemaOpen(true)} disabled={!canWrite}>
                  <Plus className="h-3.5 w-3.5" /> Create schema
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-3 gap-3">
              {dbSchemas.map((s: any) => (
                <div
                  key={s.name}
                  role="link"
                  tabIndex={0}
                  onClick={() => navigate({ to: ".", search: { tab: "tables", s: s.name } })}
                  onKeyDown={(e: React.KeyboardEvent) => e.key === "Enter" && navigate({ to: ".", search: { tab: "tables", s: s.name } })}
                  className="group cursor-pointer rounded-lg border border-border bg-surface p-4 transition-colors hover:border-accent/40 hover:bg-panel"
                >
                  <div className="mb-3 flex items-start justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-8 w-8 items-center justify-center rounded-md bg-surface2 transition-colors group-hover:bg-accent/10">
                        <Layers className="h-4 w-4 text-faint transition-colors group-hover:text-accent" />
                      </div>
                      <div>
                        <div className="font-mono text-[13px] font-medium">{s.name}</div>
                        <div className="text-[11px] text-faint">owner: {s.owner}</div>
                      </div>
                    </div>
                    {s.name === "public" && <Badge tone="neutral">default</Badge>}
                  </div>
                  <div className="grid grid-cols-2 gap-2 border-t border-line pt-3">
                    <div>
                      <div className="text-[10px] uppercase tracking-wide text-faint">tables</div>
                      <div className="mt-0.5 font-mono text-[13px] tabular-nums">{s.tables}</div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase tracking-wide text-faint">size</div>
                      <div className="mt-0.5 font-mono text-[13px] tabular-nums">{fmtBytes(s.sizeBytes)}</div>
                    </div>
                  </div>
                  {s.name !== "public" && canWrite && (
                    <div
                      className="mt-3 flex justify-end border-t border-line pt-2.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Confirm
                        title={`Drop schema ${s.name}?`}
                        desc="Drops the schema and everything in it (CASCADE)."
                        confirmLabel="Drop"
                        destructive
                        onConfirm={() => dropSchema.mutate(s.name)}
                        trigger={
                          <button className="flex items-center gap-1 text-[11px] text-faint transition-colors hover:text-danger">
                            <Trash2 className="h-3.5 w-3.5" /> Drop
                          </button>
                        }
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          <Modal open={schemaOpen} onClose={() => setSchemaOpen(false)} title="Create schema">
            <Field label="Schema name">
              <Input
                autoFocus
                value={schemaName}
                onChange={(e) => setSchemaName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && schemaName.trim() && createSchema.mutate(schemaName.trim())}
                placeholder="analytics"
                className="font-mono"
              />
            </Field>
            {schemaError && <p className="mt-2 text-[12px] text-danger">{schemaError}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setSchemaOpen(false)}>Cancel</Button>
              <Button onClick={() => createSchema.mutate(schemaName.trim())} disabled={!schemaName.trim() || createSchema.isPending}>
                Create
              </Button>
            </div>
          </Modal>
        </div>
      )}

      {tab === "extensions" && (() => {
        const PRETTY: Record<string, string> = {
          amcheck: "Amcheck",
          bloom: "Bloom",
          "btree_gin": "B-tree GiN",
          "btree_gist": "B-tree GiST",
          citext: "citext",
          cube: "Cube",
          dblink: "dblink",
          dict_int: "Dict Int",
          earthdistance: "Earth Distance",
          file_fdw: "file_fdw",
          "fuzzystrmatch": "Fuzzy String Match",
          hstore: "hstore",
          "intagg": "Int Aggregator",
          intarray: "Int Array",
          isn: "ISN",
          lo: "Large Objects",
          ltree: "ltree",
          pageinspect: "Page Inspect",
          passwordcheck: "Password Check",
          pg_buffercache: "Buffer Cache",
          pg_freespacemap: "Free Space Map",
          pg_prewarm: "Prewarm",
          pg_stat_statements: "Stat Statements",
          pg_surgery: "pg_surgery",
          pg_trgm: "Trigram Search",
          pg_visibility: "Visibility Map",
          pgaudit: "Audit Log",
          pgcrypto: "pgcrypto",
          pgrowlocks: "Row Locks",
          pgstattuple: "Tuple Stats",
          plpgsql: "PL/pgSQL",
          postgres_fdw: "Postgres FDW",
          seg: "Seg",
          sepgsql: "sepgsql",
          spi: "SPI",
          sslinfo: "SSL Info",
          tablefunc: "Table Func",
          tcn: "TCN",
          tsm_system_rows: "System Rows",
          tsm_system_time: "System Time",
          unaccent: "Unaccent",
          "uuid-ossp": "UUID Generator",
          xml2: "XML2",
        };
        return (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
              <Puzzle className="h-3.5 w-3.5" /> Extensions · {(extensions ?? []).filter((e: any) => e.installed).length} installed
            </div>
            <input
              value={extQuery}
              onChange={(e) => setExtQuery(e.target.value)}
              placeholder="filter…"
              className="w-44 rounded-md border border-line bg-surface2 px-2.5 py-1.5 font-mono text-[11px] outline-none focus:border-accent/50"
            />
          </div>
          <div className="grid grid-cols-3 gap-3">
            {(extensions ?? [])
              .filter((e: any) => !extQuery || e.name.includes(extQuery.toLowerCase()))
              .map((e: any) => (
                <Card
                  key={e.name}
                  className={`flex flex-col p-3.5 transition-colors ${e.installed ? "border-accent/30" : "hover:bg-panel"}`}
                >
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-[12px] font-medium">{PRETTY[e.name] ?? e.name}</div>
                      <div className="truncate font-mono text-[10px] text-faint">{e.name}</div>
                    </div>
                    {e.installed ? (
                      <Badge tone="ok">{e.version ?? "installed"}</Badge>
                    ) : (
                      <Badge tone="neutral">available</Badge>
                    )}
                  </div>
                  <p className="mb-3 line-clamp-2 min-h-8 text-[11px] leading-snug text-muted">
                    {e.desc ?? "No description."}
                  </p>
                  <div className="mt-auto">
                    {e.name === "plpgsql" ? (
                      <span className="font-mono text-[10px] text-faint">required by postgres</span>
                    ) : (
                      <Confirm
                        title={`${e.installed ? "Drop" : "Install"} ${e.name}?`}
                        desc={`This will ${e.installed ? "drop" : "install"} the extension on ${database.database}.`}
                        confirmLabel={e.installed ? "Drop" : "Install"}
                        destructive={e.installed}
                        onConfirm={() => toggleExt.mutate({ ext: e.name, on: !e.installed })}
                        trigger={
                          <Button variant={e.installed ? "danger" : "outline"} disabled={toggleExt.isPending || !canWrite}>
                            {e.installed ? "Drop" : "Install"}
                          </Button>
                        }
                      />
                    )}
                  </div>
                </Card>
              ))}
          </div>
        </div>
        );
      })()}

      {tab === "activity" && (
        <Table head={["Pid", "User", "State", "Wait", "Duration", "Query", ""]}>
          {(activity ?? [])
            .filter((a: any) => a.database === database.database)
            .map((a: any) => (
              <tr key={a.pid}>
                <td className="px-4 py-2 font-mono text-[12px] tabular-nums">{a.pid}</td>
                <td className="px-4 py-2 font-mono text-[12px] text-muted">{a.user}</td>
                <td className="px-4 py-2">
                  <Badge tone={a.state === "active" ? "ok" : a.state?.startsWith("idle") ? "warn" : "neutral"}>
                    {a.state}
                  </Badge>
                </td>
                <td className="px-4 py-2 font-mono text-[11px] text-muted">{a.waitEvent ?? "—"}</td>
                <td className="px-4 py-2 font-mono text-[11px] text-muted">{a.duration ?? "—"}</td>
                <td className="max-w-md truncate px-4 py-2 font-mono text-[11px] text-muted" title={a.query}>
                  {a.query}
                </td>
                <td className="px-4 py-2 text-right">
                  <Confirm
                    title={`Terminate pid ${a.pid}?`}
                    desc="pg_terminate_backend kills the session. In-flight transactions roll back."
                    confirmLabel="Terminate"
                    destructive
                    onConfirm={() => terminate.mutate(a.pid)}
                    trigger={
                      <Button variant="ghost" disabled={!canWrite}>
                        <OctagonX className="h-3.5 w-3.5" /> Kill
                      </Button>
                    }
                  />
                </td>
              </tr>
            ))}
        </Table>
      )}

      {menuFor && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setMenuFor(undefined)} onContextMenu={(e) => { e.preventDefault(); setMenuFor(undefined); }} />
          <div
            className="fixed z-20 max-h-[calc(100dvh-1rem)] w-44 overflow-y-auto overscroll-contain rounded-md border border-line bg-surface2 py-1 shadow-lg animate-in fade-in-0 zoom-in-95 duration-100 motion-reduce:animate-none"
            style={{
              left: Math.max(8, Math.min(menuFor.x, window.innerWidth - 190)),
              top: Math.max(8, Math.min(menuFor.y, window.innerHeight - 160)),
            }}
          >
            {(() => {
              const b = (branches ?? []).find((x: any) => x.key === menuFor.key);
              if (!b) return null;
              return (
                <>
                  <button
                    onClick={() => {
                      setMenuFor(undefined);
                      navigate({ to: "/dashboard/databases/$key", params: { key: b.key }, search: { tab: "overview" } });
                    }}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] text-muted transition-colors hover:bg-surface3 hover:text-text"
                  >
                    <Database className="h-3.5 w-3.5" /> Open
                  </button>
                  <button
                    onClick={() => {
                      setMenuFor(undefined);
                      setDiffKey(b.key);
                    }}
                    disabled={b.status !== "active"}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] text-muted transition-colors hover:bg-surface3 hover:text-text disabled:opacity-40"
                  >
                    <GitCompareArrows className="h-3.5 w-3.5" /> Diff vs parent
                  </button>
                  <button
                    onClick={() => {
                      setMenuFor(undefined);
                      setBranchTyped("");
                      setBranchAction({ key: b.key, kind: "reset" });
                    }}
                    disabled={b.status !== "active" || !canWrite || caps?.cloneDatabase === false}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] text-muted transition-colors hover:bg-surface3 hover:text-text disabled:opacity-40"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Reset from parent
                  </button>
                  <button
                    onClick={() => {
                      setMenuFor(undefined);
                      setBranchTyped("");
                      setBranchAction({ key: b.key, kind: "delete" });
                    }}
                    disabled={!canWrite || caps?.dropDatabase === false}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] text-danger transition-colors hover:bg-danger/10 disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete branch
                  </button>
                </>
              );
            })()}
          </div>
        </>
      )}

      {branchAction && (
        <Modal
          open
          onClose={() => { setBranchAction(undefined); setBranchTyped(""); }}
          title={
            branchAction.kind === "reset"
              ? `Reset ${branchAction.key} from parent?`
              : `Delete branch ${branchAction.key}?`
          }
        >
          <div className="mb-3 flex gap-2.5 rounded-md border border-danger/25 bg-danger/10 p-3 text-[12px] text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {branchAction.kind === "reset"
                ? "Drops the branch and re-clones it from its parent. All changes in the branch are lost."
                : "This drops the cloned database and its user on the server."}
            </span>
          </div>
          <div className="mb-3 space-y-1.5">
            <div className="text-[12px] text-muted">
              Type <span className="font-mono font-medium text-text">{branchAction.key}</span> to confirm
            </div>
            <Input
              value={branchTyped}
              onChange={(e) => setBranchTyped(e.target.value)}
              placeholder={branchAction.key}
              autoFocus
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setBranchAction(undefined)}>Cancel</Button>
            <Button
              variant="danger"
              disabled={branchTyped !== branchAction.key}
              onClick={() => {
                if (branchAction.kind === "reset") resetBranch.mutate(branchAction.key);
                else {
                  removeBranch.mutate(branchAction.key);
                  if (selBranch === branchAction.key) navigate({ to: ".", search: { tab: "branches", b: key } });
                }
                setBranchAction(undefined);
              }}
            >
              {branchAction.kind === "reset" ? "Reset" : "Delete"}
            </Button>
          </div>
        </Modal>
      )}

      <Modal open={!!diffKey} onClose={() => setDiffKey(undefined)} title={diffKey ? `Diff: ${diffKey} vs parent` : "Diff"}>
        {diffLoading ? (
          <SkeletonRows n={3} />
        ) : diffError ? (
          <div className="rounded-md border border-danger/25 bg-danger/10 px-3 py-2 text-[12px] text-danger">
            {(diffError as any).message}
          </div>
        ) : diff ? (
          <DiffResult diff={diff} />
        ) : null}
      </Modal>

      {tab === "branches" && (() => {
        const rootKey = database.rootKey ?? database.key;
        const live = (branches ?? []).filter((b: any) => b.status !== "deprovisioned");
        const tree: any[] = [{ key: rootKey, main: true, depth: 0, status: database.rootKey ? undefined : database.status }];
        const walk = (pk: string, depth: number) => {
          for (const b of (branches ?? []).filter((x: any) => x.parentKey === pk)) {
            if (b.status !== "deprovisioned") tree.push({ ...b, depth });
            walk(b.key, depth + 1);
          }
        };
        walk(rootKey, 1);
        const sel = tree.find((b) => b.key === (selBranch ?? key)) ?? tree[0];
        const selDb = sel?.key === database.key ? database : selDbRec;
        const selChildren = (branches ?? []).filter(
          (x: any) => x.parentKey === sel?.key && x.status !== "deprovisioned",
        );
        const selLive = selDb && (svDbs ?? []).find((d: any) => d.name === selDb.database);
        const childCount = (pk: string) =>
          (branches ?? []).filter((x: any) => x.parentKey === pk && x.status !== "deprovisioned").length;
        return (
          <div className="flex gap-5">
            <div className="w-80 shrink-0">
              <div className="mb-3 flex items-center justify-between px-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">
                  Branches · {live.length}
                </span>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setBranchFrom(familyRootKey ?? key);
                    setBranching(true);
                  }}
                  disabled={
                    !canWrite ||
                    caps?.manageRoles === false ||
                    (caps?.createDatabase === false && caps?.cloneDatabase === false)
                  }
                  title={
                    caps?.manageRoles === false || (caps?.createDatabase === false && caps?.cloneDatabase === false)
                      ? "server admin role lacks the required privileges"
                      : "New branch"
                  }
                >
                  <Plus className="h-3.5 w-3.5" />
                </Button>
              </div>
              <div className="space-y-1.5">
                {tree.map((b) => {
                  const kids = childCount(b.key);
                  return (
                    <div key={b.key} className="flex items-stretch">
                      {Array.from({ length: b.depth }).map((_, i) => (
                        <div key={i} className="w-4 shrink-0 border-l border-border/60" />
                      ))}
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => navigate({ to: ".", search: { tab: "branches", b: b.key } })}
                        onKeyDown={(e: React.KeyboardEvent) =>
                          e.key === "Enter" && navigate({ to: ".", search: { tab: "branches", b: b.key } })
                        }
                        onContextMenu={(e) => {
                          if (b.main) return;
                          e.preventDefault();
                          setMenuFor({ key: b.key, x: e.clientX, y: e.clientY });
                        }}
                        className="group/br relative min-w-0 flex-1 cursor-pointer rounded-lg border border-line bg-surface p-2.5 text-left transition-colors hover:border-accent/30 hover:bg-surface2"
                      >
                        <div className="flex items-center gap-2">
                          {b.main ? (
                            <Database className="h-3.5 w-3.5 shrink-0 text-muted" />
                          ) : (
                            <GitBranch className="h-3.5 w-3.5 shrink-0 text-faint" />
                          )}
                          <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] font-medium">
                            {b.key}
                          </span>
                          {b.main ? (
                            <span className="rounded bg-accent/15 px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide text-accent">
                              main
                            </span>
                          ) : (
                            <>
                              <StatusDot
                                status={b.status === "active" ? "ok" : b.status === "failed" ? "bad" : "unknown"}
                                live={b.status === "active"}
                              />
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDiffKey(b.key);
                                }}
                                className="rounded p-0.5 text-faint transition-colors hover:bg-surface3 hover:text-text"
                                title="Diff vs parent"
                              >
                                <GitCompareArrows className="h-3.5 w-3.5" />
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const r = e.currentTarget.getBoundingClientRect();
                                  setMenuFor(
                                    menuFor?.key === b.key
                                      ? undefined
                                      : { key: b.key, x: r.right, y: r.bottom + 4 },
                                  );
                                }}
                                className="rounded p-0.5 text-faint transition-colors hover:bg-surface3 hover:text-text"
                                title="Actions"
                              >
                                <Ellipsis className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>

                        <div className="mt-1.5 flex items-center gap-2 text-[10px] text-faint">
                          {b.createdAt && <span>{new Date(b.createdAt).toLocaleDateString()}</span>}
                          {kids > 0 && (
                            <span className="ml-auto flex items-center gap-1">
                              <GitBranch className="h-2.5 w-2.5" />
                              {kids}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="min-w-0 flex-1 space-y-4">
              {!sel || !selDb ? (
                <SkeletonRows n={3} />
              ) : (
                <>
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div
                        className={clsx(
                          "flex h-9 w-9 items-center justify-center rounded-lg border",
                          sel.main ? "border-line bg-surface2" : "border-accent/25 bg-accent/10",
                        )}
                      >
                        {sel.main ? (
                          <Database className="h-4 w-4 text-muted" />
                        ) : (
                          <GitBranch className="h-4 w-4 text-accent" />
                        )}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[15px] font-semibold">{sel.key}</span>
                          {sel.main ? (
                            <Badge tone="ok">main</Badge>
                          ) : (
                            <Badge tone="neutral">branch</Badge>
                          )}
                          {sel.status && <Badge tone={tone(sel.status) as any}>{sel.status}</Badge>}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-faint">
                          {selDb.database} on {selDb.serverName}
                        </div>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      {sel.key !== key && (
                        <Link to="/dashboard/databases/$key" params={{ key: sel.key }} search={{ tab: "overview" }}>
                          <Button variant="outline">Open</Button>
                        </Link>
                      )}
                      {!sel.main && (
                        <>
                          <Confirm
                            title={`Reset ${sel.key} from ${sel.parentKey ?? rootKey}?`}
                            desc="Drops the branch and re-clones it from its parent. All changes in the branch are lost."
                            confirmLabel="Reset"
                            destructive
                            onConfirm={() => resetBranch.mutate(sel.key)}
                            trigger={
                              <Button
                                variant="outline"
                                disabled={!canWrite || sel.status !== "active" || caps?.cloneDatabase === false}
                                title={caps?.cloneDatabase === false ? "server admin role cannot clone databases" : undefined}
                              >
                                <RotateCcw className="h-3.5 w-3.5" /> Reset
                              </Button>
                            }
                          />
                          <Confirm
                            title={`Delete branch ${sel.key}?`}
                            desc="This drops the cloned database and its user on the server."
                            confirmLabel="Delete"
                            destructive
                            onConfirm={() => {
                              removeBranch.mutate(sel.key);
                              navigate({ to: ".", search: { tab: "branches", b: rootKey } });
                            }}
                            trigger={
                              <Button
                                variant="danger"
                                disabled={!canWrite || caps?.dropDatabase === false}
                                title={caps?.dropDatabase === false ? "server admin role cannot drop databases" : undefined}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            }
                          />
                        </>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-4 gap-3">
                    <Stat label="Size" value={selLive ? fmtBytes(selLive.sizeBytes) : "—"} icon={<Database className="h-4 w-4" />} highlight />
                    <Stat label="Connections" value={selLive?.connections ?? "—"} icon={<Activity className="h-4 w-4" />} />
                    <Stat label="Tables" value={selDbTables?.length ?? "—"} icon={<Table2 className="h-4 w-4" />} />
                    <Stat
                      label="Cache hit"
                      value={selLive ? (selLive.cacheHitPct === null ? "—" : `${selLive.cacheHitPct}%`) : "—"}
                      icon={<Puzzle className="h-4 w-4" />}
                    />
                  </div>

                  <Card className="p-5">
                    <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-faint">Details</div>
                    <div className="space-y-2 text-[13px]">
                      <div className="flex justify-between">
                        <span className="flex items-center gap-2 text-muted"><KeyRound className="h-3.5 w-3.5 text-faint" />Key</span>
                        <span className="font-mono text-[12px]">{selDb.key}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="flex items-center gap-2 text-muted"><Database className="h-3.5 w-3.5 text-faint" />Database</span>
                        <span className="font-mono text-[12px]">{selDb.database}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="flex items-center gap-2 text-muted"><CircleUserRound className="h-3.5 w-3.5 text-faint" />User</span>
                        <span className="font-mono text-[12px]">{selDb.user}</span>
                      </div>
                      {sel.parentKey && (
                        <div className="flex justify-between">
                          <span className="flex items-center gap-2 text-muted"><ArrowUp className="h-3.5 w-3.5 text-faint" />Parent</span>
                          <button
                            onClick={() => navigate({ to: ".", search: { tab: "branches", b: sel.parentKey } })}
                            className="font-mono text-[12px] hover:text-accent"
                          >
                            {sel.parentKey}
                          </button>
                        </div>
                      )}
                      <div className="flex justify-between">
                        <span className="flex items-center gap-2 text-muted"><GitBranch className="h-3.5 w-3.5 text-faint" />Children</span>
                        <span className="font-mono text-[12px]">{selChildren.length}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="flex items-center gap-2 text-muted"><Calendar className="h-3.5 w-3.5 text-faint" />Created</span>
                        <span>{new Date(selDb.createdAt).toLocaleDateString("en-GB")}</span>
                      </div>
                    </div>
                  </Card>

                  {selChildren.length > 0 && (
                    <Card className="p-5">
                      <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-faint">
                        Branched from this · {selChildren.length}
                      </div>
                      <div className="space-y-1">
                        {selChildren.map((c: any) => (
                          <button
                            key={c.key}
                            onClick={() => navigate({ to: ".", search: { tab: "branches", b: c.key } })}
                            className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-surface2"
                          >
                            <GitBranch className="h-3.5 w-3.5 shrink-0 text-faint" />
                            <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{c.key}</span>
                            <StatusDot
                              status={c.status === "active" ? "ok" : c.status === "failed" ? "bad" : "unknown"}
                              live={c.status === "active"}
                            />
                          </button>
                        ))}
                      </div>
                    </Card>
                  )}

                  <Card className="p-5">
                    <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-faint">Connection</div>
                    <ConnString dbKey={sel.key} c={selDb} />
                  </Card>
                </>
              )}
            </div>
          </div>
        );
      })()}

      {tab === "roles" && (
        <div className="grid grid-cols-5 items-start gap-4">
          <div className="col-span-3">
            <DbUsersCard dbKey={key} database={database} canWrite={canWrite} onCreds={setCreds} />
          </div>
          <Card className="col-span-2 p-5">
            <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-faint">Access levels</div>
            <div className="space-y-3">
              {[
                { v: "read", label: "Read only", tone: "neutral", desc: "SELECT on all tables and views." },
                { v: "readwrite", label: "Read/write", tone: "ok", desc: "SELECT, INSERT, UPDATE, DELETE on all tables." },
                { v: "all", label: "Full access", tone: "warn", desc: "ALL PRIVILEGES, including DDL like CREATE and DROP." },
              ].map((l) => (
                <div key={l.v} className="flex items-start gap-2.5">
                  <Badge tone={l.tone as any}>{l.label}</Badge>
                  <span className="pt-px text-[12px] leading-snug text-muted">{l.desc}</span>
                </div>
              ))}
            </div>
            <div className="mt-4 border-t border-line pt-3 text-[12px] leading-snug text-faint">
              The owner user is managed by NagaDB and can't be deleted. Rotate its password from the connection card on Overview.
            </div>
          </Card>
        </div>
      )}

      {tab === "ops" && <OpsPanel serverId={database.serverId} fixedDatabase={database.database} />}

      {tab === "settings" && (
        <div className="grid grid-cols-5 items-start gap-4">
          <div className="col-span-2 space-y-4">
          <Card className="p-5">
            <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-faint">General</div>
            <div className="space-y-2 font-mono text-[12px]">
              <Row k="key" v={database.key} />
              <Row k="database" v={database.database} />
              <Row k="user" v={database.user} />
              <Row k="engine" v={database.engine ?? "postgres"} />
              <div className="flex justify-between">
                <span className="text-faint">server</span>
                <Link
                  to="/dashboard/servers/$id"
                  params={{ id: database.serverId }}
                  search={{ tab: "overview" }}
                  className="hover:text-accent"
                >
                  {database.serverName}
                </Link>
              </div>
              {database.parentKey && <Row k="branched from" v={database.parentKey} />}
              <Row k="created" v={new Date(database.createdAt).toLocaleDateString("en-GB")} />
            </div>
          </Card>

          <Card className="border-danger/25 p-5">
            <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-danger">Danger zone</div>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[13px] font-medium">Clear data</div>
                <div className="text-[12px] text-muted">
                  Deletes all rows in every schema. Tables, indexes, and users are kept.
                </div>
              </div>
              <Confirm
                title={`Clear all data in ${database.key}?`}
                desc="All rows are truncated (identity counters reset). Table structure is preserved."
                confirmLabel="Clear data"
                destructive
                requireText={database.key}
                onConfirm={() => clearDb.mutate("data")}
                trigger={<Button variant="outline" disabled={!canWrite || database.status !== "active"}>Clear data</Button>}
              />
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
              <div>
                <div className="text-[13px] font-medium">Wipe schema</div>
                <div className="text-[12px] text-muted">
                  Drops every schema and object, then recreates an empty <span className="font-mono">public</span> schema.
                </div>
              </div>
              <Confirm
                title={`Wipe ${database.key} completely?`}
                desc="All schemas, tables, and objects are dropped. The database and its users remain."
                confirmLabel="Wipe schema"
                destructive
                requireText={database.key}
                onConfirm={() => clearDb.mutate("all")}
                trigger={<Button variant="danger" disabled={!canWrite || database.status !== "active"}>Wipe schema</Button>}
              />
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
              <div>
                <div className="text-[13px] font-medium">Delete database</div>
                <div className="text-[12px] text-muted">
                  Permanently drops <span className="font-mono">{database.database}</span>, managed users, and snapshots from the server. Cannot be undone.
                </div>
              </div>
              <Confirm
                title={`Delete database ${database.key}?`}
                desc={`Permanently drops database ${database.database}, managed users, and snapshots. All data is lost.`}
                confirmLabel="Delete database"
                destructive
                requireText={database.key}
                onConfirm={() => remove.mutate()}
                trigger={
                  <Button
                    variant="danger"
                    disabled={!canWrite || remove.isPending || database.status !== "active" && database.status !== "failed" || caps?.dropDatabase === false}
                    title={caps?.dropDatabase === false ? "server admin role cannot drop databases" : !canWrite ? "requires databases:write" : undefined}
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete database
                  </Button>
                }
              />
            </div>
            {deprovError && (
              <div className="mt-3 flex items-center justify-between rounded-md border border-warn/30 bg-warn/10 p-3">
                <div className="text-[12px] text-warn">
                  <span className="font-medium">Delete failed:</span> {deprovError}
                </div>
                <Confirm
                  title={`Force forget ${database.key}?`}
                  desc="Skips dropping the physical database and roles, then removes the registry entry. Any leftovers stay on the server and appear in its Orphans tab."
                  confirmLabel="Force forget"
                  destructive
                  onConfirm={() => remove.mutate(true)}
                  trigger={
                    <Button variant="outline" disabled={remove.isPending}>
                      <OctagonX className="h-3.5 w-3.5" /> Force forget
                    </Button>
                  }
                />
              </div>
            )}
          </Card>
          </div>

          <div className="col-span-3 space-y-4">
          <Card className="p-5">
            <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-faint">Actions</div>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[13px] font-medium">Rename database</div>
                <div className="text-[12px] text-muted">
                  Changes the physical name. Connection strings change, and live connections are terminated.
                </div>
              </div>
              <Button
                variant="outline"
                onClick={() => { setRenameName(database.database); setRenameOpen(true); }}
                disabled={!canWrite || database.status !== "active" || caps?.renameDatabase === false}
                title={caps?.renameDatabase === false ? "server admin role cannot rename databases" : undefined}
              >
                <Pencil className="h-3.5 w-3.5" /> Rename
              </Button>
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
              <div>
                <div className="text-[13px] font-medium">Import data</div>
                <div className="text-[12px] text-muted">
                  {tables === undefined
                    ? "Checking if the database is empty…"
                    : tables.length === 0
                      ? "Copy an external Postgres database into this one. Database is empty."
                      : `Unavailable. Database has ${tables.length} existing object${tables.length === 1 ? "" : "s"}.`}
                </div>
              </div>
              <Button
                variant="outline"
                onClick={() => setImportOpen(true)}
                disabled={!canWrite || database.status !== "active" || (tables?.length ?? 1) > 0}
              >
                <Plus className="h-3.5 w-3.5" /> Import
              </Button>
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
              <div>
                <div className="text-[13px] font-medium">Export database</div>
                <div className="text-[12px] text-muted">
                  Download a pg_dump archive (custom format) of this database.
                </div>
              </div>
              <Button
                variant="outline"
                onClick={doExport}
                disabled={!canWrite || database.status !== "active" || exporting}
              >
                <ArrowDown className="h-3.5 w-3.5" /> {exporting ? "Exporting…" : "Export"}
              </Button>
            </div>
            {dbImports.length > 0 && (
              <div className="mt-3 space-y-1 border-t border-line pt-3">
                {dbImports.slice(0, 3).map((j: any) => (
                  <div key={j.id} className="flex items-center justify-between font-mono text-[11px] text-muted">
                    <span className="truncate">{j.sourceHost}</span>
                    <span className="flex items-center gap-2">
                      <Badge tone={j.status === "completed" ? "ok" : j.status === "failed" ? "bad" : "warn"}>{j.status}</Badge>
                      {j.status === "running" && (
                        <button
                          onClick={() => cancelImport.mutate(j.id)}
                          className="text-faint transition-colors hover:text-danger"
                        >
                          cancel
                        </button>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-5">
            <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-faint">Credentials</div>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[13px] font-medium">Rotate password</div>
                <div className="text-[12px] text-muted">
                  Generates a new password for <span className="font-mono">{database.user}</span>. Shown once.
                </div>
              </div>
              <Button
                variant="outline"
                onClick={() => rotate.mutate()}
                disabled={rotate.isPending || !canWrite || database.status !== "active" || caps?.manageRoles === false}
                title={caps?.manageRoles === false ? "server admin role cannot manage roles" : undefined}
              >
                <KeyRound className="h-3.5 w-3.5" /> {rotate.isPending ? "Rotating…" : "Rotate"}
              </Button>
            </div>
          </Card>
          </div>

          <Modal open={renameOpen} onClose={() => setRenameOpen(false)} title={`Rename ${database.database}`}>
            <div className="mb-3 flex gap-2.5 rounded-md border border-warn/30 bg-warn/10 p-3 text-[12px] text-warn">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                This renames the physical database. Every connection string, env var, and running client must be
                updated. All active connections to <span className="font-mono">{database.database}</span> will be
                terminated.
              </span>
            </div>
            <Field label="New database name">
              <Input
                autoFocus
                value={renameName}
                onChange={(e) => setRenameName(e.target.value)}
                className="font-mono"
              />
            </Field>
            <p className="mt-1.5 text-[11px] text-faint">Lowercase letters, numbers, and underscores. Key stays the same.</p>
            {renameError && <p className="mt-2 text-[12px] text-danger">{renameError}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setRenameOpen(false)}>Cancel</Button>
              <Button
                onClick={() => rename.mutate(renameName.trim())}
                disabled={!renameName.trim() || renameName.trim() === database.database || rename.isPending}
              >
                {rename.isPending ? "Renaming…" : "Rename"}
              </Button>
            </div>
          </Modal>
        </div>
      )}

      {tab === "backups" && <BackupsPanel db={database} canWrite={canWrite} />}

      {tab === "snapshots" && <SnapshotsPanel db={database} canWrite={canWrite} />}

      {tab === "insights" && <InsightsPanel db={database} />}

      {tab === "sql" && <SqlPanel serverId={database.serverId} fixedDatabase={database.database} databaseKey={key} />}

      <Modal open={importOpen} onClose={() => setImportOpen(false)} title={`Import into ${database.database}`}>
            <div className="mb-3 flex gap-1 rounded-lg border border-line bg-surface2 p-1">
              {(["url", "file"] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setImportMode(m)}
                  className={clsx(
                    "flex-1 rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors",
                    importMode === m ? "bg-surface text-text shadow-sm" : "text-faint hover:text-muted",
                  )}
                >
                  {m === "url" ? "Connection URL" : "Dump file"}
                </button>
              ))}
            </div>
            <div className="mb-3 flex gap-2.5 rounded-md border border-warn/30 bg-warn/10 p-3 text-[12px] text-warn">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {importMode === "url"
                  ? "The target database must be empty. The source URL is used once for the dump and never stored."
                  : "The target database must be empty. Upload a pg_dump custom-format file (.dump) or a plain .sql script."}
              </span>
            </div>
            {importMode === "url" ? (
              <Field label="Source connection URL">
                <Input
                  autoFocus
                  value={importUrl}
                  onChange={(e) => setImportUrl(e.target.value)}
                  placeholder="postgres://user:pass@host:5432/dbname"
                  className="font-mono"
                />
              </Field>
            ) : (
              <Field label="Dump or SQL file">
                <input
                  type="file"
                  accept=".dump,.backup,.sql,.pgsql,.pgc"
                  onChange={(e) => setImportFile(e.target.files?.[0])}
                  className="w-full text-[12px] text-muted file:mr-3 file:rounded-md file:border-0 file:bg-surface2 file:px-3 file:py-1.5 file:text-[12px] file:text-text hover:file:bg-surface3"
                />
                {importFile && (
                  <div className="mt-1.5 font-mono text-[11px] text-faint">{importFile.name} · {fmtBytes(importFile.size)}</div>
                )}
              </Field>
            )}
            {importError && <p className="mt-2 text-[12px] text-danger">{importError}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setImportOpen(false)}>Cancel</Button>
              {importMode === "url" ? (
                <Button onClick={() => startImport.mutate(importUrl.trim())} disabled={!importUrl.trim() || startImport.isPending}>
                  {startImport.isPending ? "Starting…" : "Start import"}
                </Button>
              ) : (
                <Button onClick={() => importFile && startFileImport.mutate(importFile)} disabled={!importFile || startFileImport.isPending}>
                  {startFileImport.isPending ? "Uploading…" : "Upload & import"}
                </Button>
              )}
            </div>
          </Modal>

      <Modal open={!!addCol} onClose={() => setAddCol(undefined)} title={`Add column to ${addCol?.table ?? ""}`}>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const type = colType === "custom" ? String(f.get("customType") ?? "").trim() : colType;
            addColumn.mutate({
              name: String(f.get("name") ?? "").trim(),
              type,
              nullable: f.get("nullable") === "on",
              default: String(f.get("default") ?? "").trim() || undefined,
            });
          }}
        >
          <Field label="Column name">
            <Input name="name" required autoFocus className="font-mono" placeholder="email" />
          </Field>
          <Field label="Type">
            <Select value={colType} onChange={(e) => setColType(e.target.value)}>
              {COL_TYPES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
              <option value="custom">custom…</option>
            </Select>
          </Field>
          {colType === "custom" && (
            <Field label="Custom type">
              <Input name="customType" required className="font-mono" placeholder="numeric(10,2)" />
            </Field>
          )}
          <label className="flex items-center gap-2 text-[13px] text-muted">
            <input type="checkbox" name="nullable" defaultChecked className="accent-[#3ddc84]" /> Nullable
          </label>
          <Field label="Default expression (optional)">
            <Input name="default" className="font-mono" placeholder="now()" />
          </Field>
          {colErr && <p className="text-[12px] text-danger">{colErr}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" type="button" onClick={() => setAddCol(undefined)}>
              Cancel
            </Button>
            <Button disabled={addColumn.isPending}>{addColumn.isPending ? "Adding…" : "Add column"}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={!!editCol} onClose={() => setEditCol(undefined)} title={`Alter column ${editCol?.col.name ?? ""}`}>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const type = editColType === "custom" ? String(f.get("customType") ?? "").trim() : editColType;
            const def = String(f.get("default") ?? "").trim();
            alterColumn.mutate({
              ...(type && type !== editCol!.col.type ? { type } : {}),
              nullable: f.get("nullable") === "on",
              ...(editColClearDef ? { default: null } : def ? { default: def } : {}),
            });
          }}
        >
          <Field label="Type">
            <Select value={editColType} onChange={(e) => setEditColType(e.target.value)}>
              {COL_TYPES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
              <option value="custom">custom…</option>
            </Select>
          </Field>
          {editColType === "custom" && (
            <Field label="Custom type">
              <Input
                name="customType"
                required
                className="font-mono"
                defaultValue={editCol && !COL_TYPES.includes(editCol.col.type) ? editCol.col.type : ""}
                placeholder="numeric(10,2)"
              />
            </Field>
          )}
          <label className="flex items-center gap-2 text-[13px] text-muted">
            <input
              type="checkbox"
              name="nullable"
              defaultChecked={editCol?.col.nullable ?? true}
              className="accent-[#3ddc84]"
            />{" "}
            Nullable
          </label>
          <Field label="Default expression (empty = keep current)">
            <Input
              name="default"
              className="font-mono"
              placeholder={editCol?.col.default ?? "now()"}
              disabled={editColClearDef}
            />
          </Field>
          <label className="flex items-center gap-2 text-[13px] text-muted">
            <input
              type="checkbox"
              checked={editColClearDef}
              onChange={(e) => setEditColClearDef(e.target.checked)}
              className="accent-[#3ddc84]"
            />{" "}
            Clear default (DROP DEFAULT)
          </label>
          {editColErr && <p className="text-[12px] text-danger">{editColErr}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" type="button" onClick={() => setEditCol(undefined)}>
              Cancel
            </Button>
            <Button disabled={alterColumn.isPending}>{alterColumn.isPending ? "Saving…" : "Save"}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={ddlOpen} onClose={() => setDdlOpen(false)} title={`DDL · ${selTable ?? ""}`}>
        {ddl.isPending ? (
          <SkeletonRows n={3} />
        ) : ddl.isError ? (
          <div className="rounded-md border border-danger/25 bg-danger/10 px-3 py-2 text-[12px] text-danger">
            {(ddl.error as any).message}
          </div>
        ) : (
          <pre className="max-h-[60vh] overflow-auto whitespace-pre rounded-md border border-line bg-surface2 p-3 font-mono text-[11.5px] leading-relaxed text-muted">
            {ddl.data?.result}
          </pre>
        )}
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDdlOpen(false)}>Close</Button>
          <Button
            variant="outline"
            disabled={!ddl.data?.result}
            onClick={() => {
              navigator.clipboard.writeText(ddl.data.result);
              toast.success("DDL copied");
            }}
          >
            <Copy className="h-3.5 w-3.5" /> Copy
          </Button>
        </div>
      </Modal>

      <Modal open={branching} onClose={() => setBranching(false)} title="New branch">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            setBranchError(undefined);
            createBranch.mutate({
              key: new FormData(e.currentTarget).get("key") as string,
              mode: caps?.cloneDatabase === false ? "empty" : branchMode,
            });
          }}
        >
          <Field label="Branch key">
            <Input name="key" required placeholder={`${key}-dev`} />
          </Field>
          <Field label="Parent">
            <Select value={branchFrom ?? familyRootKey ?? key} onChange={(e) => setBranchFrom(e.target.value)}>
              {(family ?? [database]).map((b: any) => (
                <option key={b.key} value={b.key}>
                  {b.key}
                  {!b.parentId ? " (main)" : ""}
                </option>
              ))}
            </Select>
          </Field>
          <div>
            <div className="mb-1.5 text-[12px] font-medium text-muted">Copy mode</div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { v: "full", label: "Full clone", desc: "schema + data" },
                  { v: "schema", label: "Schema only", desc: "no rows copied" },
                  { v: "empty", label: "Blank", desc: "empty database" },
                ] as const
              ).map((m) => (
                <button
                  key={m.v}
                  type="button"
                  onClick={() => setBranchMode(m.v)}
                  disabled={m.v !== "empty" && caps?.cloneDatabase === false}
                  title={m.v !== "empty" && caps?.cloneDatabase === false ? "server does not support cloning" : undefined}
                  className={clsx(
                    "rounded-lg border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                    branchMode === m.v
                      ? "border-accent/50 bg-accent/10"
                      : "border-line bg-surface2 hover:border-accent/30",
                  )}
                >
                  <div className={clsx("text-[12px] font-medium", branchMode === m.v ? "text-accent" : "text-text")}>
                    {m.label}
                  </div>
                  <div className="mt-0.5 text-[10.5px] text-faint">{m.desc}</div>
                </button>
              ))}
            </div>
          </div>
          <p className="text-[12px] text-muted">
            Branches from <span className="font-mono">{branchFrom ?? key}</span>. Active connections to it are
            terminated while cloning.
          </p>
          {branchError && (
            <div className="rounded-md border border-danger/25 bg-danger/10 px-3 py-2 text-[12px] text-danger">{branchError}</div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" type="button" onClick={() => setBranching(false)}>
              Cancel
            </Button>
            <Button disabled={createBranch.isPending}>{createBranch.isPending ? "Creating…" : "Create branch"}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={!!creds} onClose={() => setCreds(undefined)} title="New credentials">
        <p className="mb-3 text-[12px] text-muted">
          {creds?._branch ? "Branch created. Shown once. Store it now." : "Password rotated. Shown once. Store it now."}
        </p>
        <Card className="break-all p-4 font-mono text-[12px]">
          {creds &&
            ["host", "port", "database", "user", "password"].map(
              (k) => creds[k] !== undefined && <div key={k}>{k}: {String(creds[k])}</div>,
            )}
        </Card>
        {creds && (
          <div className="mt-3 flex items-center gap-2 rounded-md border border-line bg-surface2 px-3 py-2">
            <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted">
              postgres://{creds.user}:{creds.password}@{creds.host}:{creds.port}/{creds.database}?sslmode={creds.ssl}
            </code>
            <button
              onClick={() =>
                navigator.clipboard.writeText(
                  `postgres://${creds.user}:${creds.password}@${creds.host}:${creds.port}/${creds.database}?sslmode=${creds.ssl}`,
                )
              }
              title="Copy connection string"
              className="shrink-0 text-muted transition-colors hover:text-accent"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        <div className="mt-3 flex justify-end">
          <Button onClick={() => setCreds(undefined)}>Done</Button>
        </div>
      </Modal>
    </div>
  );
}


function useDbSecret(dbKey: string, userId?: string) {
  return useQuery({
    queryKey: ["db-secret", dbKey, userId ?? "owner"],
    queryFn: () =>
      userId ? post(`/v1/databases/${dbKey}/users/${userId}/reveal`) : post(`/v1/databases/${dbKey}/reveal`),
    enabled: false,
    staleTime: Infinity,
  });
}

function SecretToggle({ dbKey, userId, className }: { dbKey: string; userId?: string; className?: string }) {
  const secret = useDbSecret(dbKey, userId);
  const qc = useQueryClient();
  return (
    <button
      onClick={() =>
        secret.data ? qc.removeQueries({ queryKey: ["db-secret", dbKey, userId ?? "owner"] }) : secret.refetch()
      }
      disabled={secret.isFetching}
      title={secret.data ? "Hide password" : "Reveal password"}
      className={clsx("shrink-0 text-muted transition-colors hover:text-accent", className)}
    >
      {secret.data ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
    </button>
  );
}

function PasswordValue({ dbKey }: { dbKey: string }) {
  const secret = useDbSecret(dbKey);
  return (
    <span className="flex items-center gap-1.5 font-mono text-[12px]">
      <span>{secret.data ? secret.data.password : "••••••••"}</span>
      <SecretToggle dbKey={dbKey} />
    </span>
  );
}

export function ConnString({
  dbKey,
  c,
  userId,
}: {
  dbKey: string;
  c: { user: string; host: string; port: number; database: string; ssl: string };
  userId?: string;
}) {
  const secret = useDbSecret(dbKey, userId);
  const [copied, setCopied] = useState(false);
  const str = `postgres://${c.user}:${secret.data?.password ?? "<password>"}@${c.host}:${c.port}/${c.database}?sslmode=${c.ssl}`;
  return (
    <div className="flex min-w-0 items-center gap-2 overflow-hidden rounded-md border border-line bg-surface2 px-3 py-2">
      <code className="flex min-w-0 flex-1 items-center truncate overflow-hidden font-mono text-[11px] text-muted" title={str}>
        postgres://{c.user}:
        {secret.data ? (
          secret.data.password
        ) : (
          <span className="mx-1 rounded bg-surface3 px-1.5 py-px text-[9px] font-medium uppercase tracking-wider text-faint">
            hidden
          </span>
        )}
        @{c.host}:{c.port}/{c.database}?sslmode={c.ssl}
      </code>
      <SecretToggle dbKey={dbKey} userId={userId} />
      <button
        onClick={async () => {
          const r =
            secret.data ??
            (await post(
              userId ? `/v1/databases/${dbKey}/users/${userId}/reveal` : `/v1/databases/${dbKey}/reveal`,
            ));
          if (!r) return;
          navigator.clipboard.writeText(
            `postgres://${c.user}:${r.password}@${c.host}:${c.port}/${c.database}?sslmode=${c.ssl}`,
          );
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        className="shrink-0 text-muted transition-colors hover:text-accent"
        title="Copy"
      >
        {copied ? <span className="text-[10px] text-accent">copied</span> : <Copy className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
}

const COL_TYPES = ["text", "integer", "bigint", "boolean", "timestamptz", "jsonb", "uuid", "numeric", "date"];

const colSig = (c: { type: string; nullable: boolean; default: string | null }) =>
  `${c.type}${c.nullable ? "" : " not null"}${c.default ? ` default ${c.default}` : ""}`;

function DiffResult({ diff }: { diff: any }) {
  if (!diff.addedTables.length && !diff.droppedTables.length && !diff.changedTables.length)
    return <div className="text-[13px] text-muted">No schema differences.</div>;
  return (
    <div className="max-h-[60vh] space-y-3 overflow-y-auto font-mono text-[12px]">
      {!!diff.addedTables.length && (
        <div>
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-faint">Added tables</div>
          <div className="flex flex-wrap gap-1.5">
            {diff.addedTables.map((t: any) => (
              <Badge key={`${t.schema}.${t.table}`} tone="ok">+ {t.schema}.{t.table}</Badge>
            ))}
          </div>
        </div>
      )}
      {!!diff.droppedTables.length && (
        <div>
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-faint">Dropped tables</div>
          <div className="flex flex-wrap gap-1.5">
            {diff.droppedTables.map((t: any) => (
              <Badge key={`${t.schema}.${t.table}`} tone="bad">- {t.schema}.{t.table}</Badge>
            ))}
          </div>
        </div>
      )}
      {!!diff.changedTables.length && (
        <div>
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-faint">Changed tables</div>
          <div className="space-y-2">
            {diff.changedTables.map((t: any) => (
              <div key={`${t.schema}.${t.table}`} className="rounded-md border border-line bg-surface2 px-3 py-2">
                <div className="mb-1 font-medium">{t.schema}.{t.table}</div>
                {t.addedColumns.map((n: string) => (
                  <div key={`a-${n}`} className="text-accent">+ {n}</div>
                ))}
                {t.droppedColumns.map((n: string) => (
                  <div key={`d-${n}`} className="text-danger">- {n}</div>
                ))}
                {t.changedColumns.map((c: any) => (
                  <div key={`c-${c.name}`}>
                    <span className="text-warn">~ {c.name}</span>{" "}
                    <span className="text-faint">{colSig(c.from)} → {colSig(c.to)}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const ROW_OPS = [
  { v: "eq", label: "=" },
  { v: "neq", label: "≠" },
  { v: "gt", label: ">" },
  { v: "gte", label: "≥" },
  { v: "lt", label: "<" },
  { v: "lte", label: "≤" },
  { v: "like", label: "like" },
  { v: "ilike", label: "ilike" },
  { v: "isnull", label: "is null" },
  { v: "notnull", label: "not null" },
] as const;

type RowFilter = { col: string; op: string; value?: string };

function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

const csvEsc = (v: unknown) => {
  if (v === null || v === undefined) return "";
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const sqlIdent = (s: string) => `"${s.replace(/"/g, '""')}"`;

const sqlLit = (v: unknown) => {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number" || typeof v === "bigint") return String(v);
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  return `'${s.replace(/'/g, "''")}'`;
};

const rowsToCsv = (cols: string[], rows: any[]) =>
  [cols.map(csvEsc).join(","), ...rows.map((row) => cols.map((c) => csvEsc(row[c])).join(","))].join("\n");

const rowsToSql = (table: string, cols: string[], rows: any[]) => {
  const tbl = table.split(".").map(sqlIdent).join(".");
  return (
    rows
      .map((row) => `INSERT INTO ${tbl} (${cols.map(sqlIdent).join(", ")}) VALUES (${cols.map((c) => sqlLit(row[c])).join(", ")});`)
      .join("\n") + "\n"
  );
};

function TableDataView({
  serverId,
  database,
  table,
  columns,
  pks,
  fks,
  canWrite,
  readOnly,
}: {
  serverId: string;
  database: string;
  table: string;
  columns: string[];
  pks: string[];
  fks: { col: string; refSchema: string; refTable: string; refCol: string }[];
  canWrite: boolean;
  readOnly: boolean;
}) {
  const qc = useQueryClient();
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [sort, setSort] = useState<{ col: string; dir: "asc" | "desc" }>();
  const [filters, setFilters] = useState<RowFilter[]>([]);
  const [filterOpen, setFilterOpen] = useState(false);
  const [edits, setEdits] = useState<Map<string, { row: any; col: string; value: any }>>(new Map());
  const [editing, setEditing] = useState<{ r: number; c: string; x: number; y: number } | null>(null);
  const [selected, setSelected] = useState<{ r: number; c: string; x: number; y: number } | null>(null);
  const [selRange, setSelRange] = useState<{ r1: number; c1: number; r2: number; c2: number } | null>(null);
  const dragging = useRef(false);
  const [menu, setMenu] = useState<{ x: number; y: number; r: number; c: string } | null>(null);
  const [delRows, setDelRows] = useState<number[] | null>(null);
  const [saveError, setSaveError] = useState<string>();
  const editable = canWrite && !readOnly;
  const fkOf = (c: string) => fks.find((f) => f.col === c);
  const inRange = (r: number, ci: number) =>
    !!selRange &&
    r >= Math.min(selRange.r1, selRange.r2) &&
    r <= Math.max(selRange.r1, selRange.r2) &&
    ci >= Math.min(selRange.c1, selRange.c2) &&
    ci <= Math.max(selRange.c1, selRange.c2);

  useEffect(() => {
    setPage(0);
    setEdits(new Map());
    setEditing(null);
    setSelected(null);
    setSelRange(null);
  }, [table, filters, sort, pageSize]);

  useEffect(() => {
    const up = () => (dragging.current = false);
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  }, []);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (editing || !selected || !editable) return;
      if (e.key === "Enter") setEditing(selected);
      else if (e.key === "Escape") {
        setSelected(null);
        setSelRange(null);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [selected, editing, editable]);

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ["rows", serverId, database, table, page, pageSize, sort, filters],
    queryFn: () => {
      const p = new URLSearchParams({ limit: String(pageSize), offset: String(page * pageSize) });
      if (sort) p.set("sort", sort.col), p.set("dir", sort.dir);
      if (filters.length) p.set("filters", JSON.stringify(filters));
      return get(
        `/v1/servers/${serverId}/databases/${database}/tables/${encodeURIComponent(table)}/rows?${p}`,
      );
    },
    placeholderData: (prev) => prev,
  });

  const pages = data ? Math.max(1, Math.ceil(data.total / pageSize)) : 1;
  const setFilter = (i: number, patch: Partial<RowFilter>) =>
    setFilters((f) => f.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const commitEdit = (r: number, c: string, value: any) => {
    const row = data?.rows[r];
    if (!row) return;
    const k = `${r}:${c}`;
    const orig = row[c];
    const next = new Map(edits);
    if ((orig === null && value === null) || (orig !== null && value !== null && cellText(orig) === cellText(value)))
      next.delete(k);
    else next.set(k, { row, col: c, value });
    setEdits(next);
  };

  const saveEdits = useMutation({
    mutationFn: () =>
      patch(`/v1/servers/${serverId}/databases/${database}/tables/${encodeURIComponent(table)}/rows`, {
        edits: [...edits.values()].map((e) => ({
          where: pks.length ? Object.fromEntries(pks.map((k) => [k, e.row[k]])) : e.row,
          set: { [e.col]: e.value },
        })),
      }),
    onSuccess: () => {
      setEdits(new Map());
      setEditing(null);
      setSaveError(undefined);
      qc.invalidateQueries({ queryKey: ["rows", serverId, database, table] });
    },
    onError: (e: any) => setSaveError(e.message),
  });

  const rowWhere = (row: any) =>
    pks.length ? Object.fromEntries(pks.map((k) => [k, row[k]])) : row;

  const deleteRows = useMutation({
    mutationFn: (idxs: number[]) =>
      del(`/v1/servers/${serverId}/databases/${database}/tables/${encodeURIComponent(table)}/rows`, {
        wheres: idxs.map((i) => rowWhere(data?.rows[i] ?? {})),
      }),
    onSuccess: () => {
      setDelRows(null);
      setSelected(null);
      setSelRange(null);
      qc.invalidateQueries({ queryKey: ["rows", serverId, database, table] });
    },
  });

  const duplicateRows = useMutation({
    mutationFn: (idxs: number[]) =>
      post(`/v1/servers/${serverId}/databases/${database}/tables/${encodeURIComponent(table)}/rows`, {
        rows: idxs.map((i) =>
          Object.fromEntries(Object.entries(data?.rows[i] ?? {}).filter(([k]) => !pks.includes(k))),
        ),
      }),
    onSuccess: (r) => {
      toast.success(`Duplicated ${r.inserted} ${r.inserted === 1 ? "row" : "rows"}`);
      qc.invalidateQueries({ queryKey: ["rows", serverId, database, table] });
    },
    onError: (e: any) => toast.error("Duplicate failed", { description: e.message }),
  });

  const selRows = () => {
    if (!selRange) return menu ? [menu.r] : [];
    const lo = Math.min(selRange.r1, selRange.r2);
    const hi = Math.max(selRange.r1, selRange.r2);
    return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  };

  const [exporting, setExporting] = useState<string>();
  const [exportOpen, setExportOpen] = useState(false);
  const exportRows = async (format: "csv" | "json" | "sql") => {
    setExporting(format);
    try {
      const cols: string[] = data?.columns ?? columns;
      const p = new URLSearchParams({ limit: String(Math.min(data?.total ?? pageSize, 10000)), offset: "0" });
      if (sort) p.set("sort", sort.col), p.set("dir", sort.dir);
      if (filters.length) p.set("filters", JSON.stringify(filters));
      const r = await get(
        `/v1/servers/${serverId}/databases/${database}/tables/${encodeURIComponent(table)}/rows?${p}`,
      );
      const rows: any[] = r.rows ?? [];
      let blob: Blob;
      if (format === "csv") {
        blob = new Blob([rowsToCsv(cols, rows)], { type: "text/csv" });
      } else if (format === "json") {
        blob = new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" });
      } else {
        blob = new Blob([rowsToSql(table, cols, rows)], { type: "text/sql" });
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${table}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      if (r.total > rows.length) toast(`Exported first ${rows.length.toLocaleString()} of ${r.total.toLocaleString()} rows`);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setExporting(undefined);
    }
  };

  const copyRows = (format: "csv" | "json" | "insert") => {
    const cols: string[] = data?.columns ?? columns;
    const rows = selRows()
      .map((i) => data?.rows[i])
      .filter(Boolean);
    if (!rows.length) return;
    const text =
      format === "csv"
        ? rowsToCsv(cols, rows)
        : format === "json"
          ? JSON.stringify(rows, null, 2)
          : rowsToSql(table, cols, rows);
    navigator.clipboard.writeText(text);
    toast.success("Copied");
    setMenu(null);
  };

  const [csvImportOpen, setCsvImportOpen] = useState(false);
  const [csvFile, setCsvFile] = useState<{ data: string; rows: number; cols: string[] }>();
  const [csvError, setCsvError] = useState<string>();
  const readCsvFile = (f: File) => {
    if (f.size > 5 * 1024 * 1024) {
      setCsvFile(undefined);
      setCsvError("File exceeds the 5MB limit.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const data = String(reader.result ?? "");
      const lines = data.split(/\r?\n/).filter((l) => l.length > 0);
      setCsvFile({
        data,
        rows: Math.max(0, lines.length - 1),
        cols: (lines[0] ?? "").split(",").map((s) => s.trim()),
      });
      setCsvError(undefined);
    };
    reader.onerror = () => setCsvError("Failed to read file.");
    reader.readAsText(f);
  };
  const importCsv = useMutation({
    mutationFn: (data: string) =>
      post(`/v1/servers/${serverId}/databases/${database}/tables/${encodeURIComponent(table)}/import`, { data }),
    onSuccess: (r: any) => {
      toast.success(`${r.inserted} rows imported`);
      setCsvImportOpen(false);
      setCsvFile(undefined);
      setCsvError(undefined);
      qc.invalidateQueries({ queryKey: ["rows", serverId, database, table] });
    },
    onError: (e: any) => setCsvError(`${e.message}${e.code ? ` (${e.code})` : ""}`),
  });

  return (
    <div className="space-y-2">
      {edits.size > 0 && (
        <div className="flex items-center gap-3 rounded-lg border border-accent/30 bg-accent/5 px-3 py-2">
          <span className="text-[12px] font-medium text-accent">
            {edits.size} unsaved {edits.size === 1 ? "change" : "changes"}
          </span>
          {saveError && <span className="text-[11px] text-danger">{saveError}</span>}
          <div className="ml-auto flex gap-1.5">
            <Button variant="ghost" onClick={() => { setEdits(new Map()); setSaveError(undefined); }}>
              Discard
            </Button>
            <Button onClick={() => saveEdits.mutate()} disabled={saveEdits.isPending}>
              <Check className="h-3.5 w-3.5" /> {saveEdits.isPending ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </div>
      )}
      <div className="flex items-center gap-2">
        <Button
          variant={filterOpen || filters.length ? "outline" : "ghost"}
          onClick={() => setFilterOpen((o) => !o)}
        >
          <ListFilter className="h-3.5 w-3.5" />
          Filters{filters.length > 0 && ` · ${filters.length}`}
        </Button>
        {sort && (
          <button
            onClick={() => setSort(undefined)}
            className="flex items-center gap-1 rounded-md bg-surface2 px-2 py-1 font-mono text-[11px] text-muted transition-colors hover:text-text"
          >
            {sort.col} {sort.dir === "asc" ? "↑" : "↓"} <X className="h-3 w-3" />
          </button>
        )}
        <div className="relative">
          <Button
            variant="ghost"
            onClick={() => setExportOpen((o) => !o)}
            disabled={!!exporting || !data?.rows?.length}
            title="Export filtered rows"
          >
            <Download className="h-3.5 w-3.5" /> {exporting ? "Exporting…" : "Export"} <ChevronDown className="h-3 w-3" />
          </Button>
          {exportOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setExportOpen(false)} />
              <div className="absolute right-0 z-50 mt-1 w-28 rounded-lg border border-line bg-panel p-1 shadow-xl shadow-black/30 animate-in fade-in-0 zoom-in-95 duration-100 motion-reduce:animate-none">
                {(["csv", "json", "sql"] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => {
                      setExportOpen(false);
                      exportRows(f);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-mono text-[11.5px] text-muted transition-colors hover:bg-surface2 hover:text-text"
                  >
                    .{f}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <Button
          variant="ghost"
          onClick={() => {
            setCsvFile(undefined);
            setCsvError(undefined);
            setCsvImportOpen(true);
          }}
          disabled={!canWrite || readOnly}
          title="Import CSV"
        >
          <Upload className="h-3.5 w-3.5" />
        </Button>
        <span className="ml-auto font-mono text-[11px] text-faint">
          {isFetching ? "loading…" : data ? `${data.total.toLocaleString()} rows` : ""}
        </span>
      </div>

      {filterOpen && (
        <Card className="space-y-2 p-3">
          {filters.map((f, i) => (
            <div key={i} className="flex items-center gap-2">
              <MiniSelect
                className="w-44"
                value={f.col}
                options={columns.map((c) => ({ v: c, label: c }))}
                onChange={(v) => setFilter(i, { col: v })}
              />
              <MiniSelect
                className="w-24"
                value={f.op}
                options={ROW_OPS.map((o) => ({ v: o.v, label: o.label }))}
                onChange={(v) => setFilter(i, { op: v })}
              />
              {f.op !== "isnull" && f.op !== "notnull" && (
                <Input
                  value={f.value ?? ""}
                  onChange={(e) => setFilter(i, { value: e.target.value })}
                  placeholder="value"
                  className="flex-1"
                />
              )}
              <button
                onClick={() => setFilters((fs) => fs.filter((_, j) => j !== i))}
                className="text-faint transition-colors hover:text-danger"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
          <button
            onClick={() => setFilters((f) => [...f, { col: columns[0] ?? "", op: "eq", value: "" }])}
            className="flex items-center gap-1.5 text-[12px] text-muted transition-colors hover:text-accent"
          >
            <Plus className="h-3.5 w-3.5" /> Add filter
          </button>
        </Card>
      )}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-line bg-surface2">
                <th className="w-10 border-r border-line/50 px-2 py-2 text-right font-mono text-[10px] font-normal text-faint select-none">
                  #
                </th>
                {(data?.columns ?? columns).map((c: string) => (
                  <th
                    key={c}
                    onClick={() =>
                      setSort((s) =>
                        s?.col !== c ? { col: c, dir: "asc" } : s.dir === "asc" ? { col: c, dir: "desc" } : undefined,
                      )
                    }
                    className="cursor-pointer select-none whitespace-nowrap px-3 py-2 font-mono text-[11px] font-medium text-muted transition-colors hover:text-text"
                  >
                    <span className="inline-flex items-center gap-1">
                      {c}
                      {sort?.col === c ? (
                        sort.dir === "asc" ? <ArrowUp className="h-3 w-3 text-accent" /> : <ArrowDown className="h-3 w-3 text-accent" />
                      ) : (
                        <ArrowUpDown className="h-3 w-3 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
                      )}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={columns.length + 1} className="px-3 py-8 text-center text-[12px] text-muted">
                    Loading…
                  </td>
                </tr>
              ) : !data?.rows.length ? (
                <tr>
                  <td colSpan={columns.length + 1} className="px-3 py-8 text-center text-[12px] text-muted">
                    No rows{filters.length ? " match these filters" : ""}.
                  </td>
                </tr>
              ) : (
                data.rows.map((r: any, i: number) => (
                  <tr key={i} className="border-b border-line/50 transition-colors last:border-0 hover:bg-surface2/50">
                    <td className="border-r border-line/50 px-2 py-1.5 text-right font-mono text-[10px] text-faint select-none">
                      {page * pageSize + i + 1}
                    </td>
                    {(data?.columns ?? columns).map((c: string, ci: number) => {
                      const k = `${i}:${c}`;
                      const pending = edits.get(k);
                      const isEditing = editing?.r === i && editing.c === c;
                      const isAnchor = selected?.r === i && selected.c === c;
                      const inSel = inRange(i, ci);
                      return (
                        <td
                          key={c}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                            setSelected({ r: i, c, x: rect.left, y: rect.bottom + 4 });
                            setSelRange({ r1: i, c1: ci, r2: i, c2: ci });
                            dragging.current = true;
                          }}
                          onMouseEnter={() => {
                            if (dragging.current && selRange)
                              setSelRange({ ...selRange, r2: i, c2: ci });
                          }}
                          onDoubleClick={(e) => {
                            if (!editable) return;
                            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                            setEditing({ r: i, c, x: rect.left, y: rect.bottom + 4 });
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            if (!inSel) {
                              const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                              setSelected({ r: i, c, x: rect.left, y: rect.bottom + 4 });
                              setSelRange({ r1: i, c1: ci, r2: i, c2: ci });
                            }
                            setMenu({ x: e.clientX, y: e.clientY, r: i, c });
                          }}
                          className={clsx(
                            "max-w-64 select-none truncate px-3 py-1.5 font-mono text-[11.5px]",
                            editable && !isEditing && "cursor-cell",
                            pending && "bg-accent/10",
                            inSel && !isEditing && "bg-accent/[0.08]",
                            isAnchor && !isEditing && "ring-1 ring-inset ring-accent/60",
                            isEditing && "ring-1 ring-inset ring-accent/50",
                          )}
                          title={pending ? `edited: ${pending.value === null || pending.value === undefined ? "NULL" : cellText(pending.value)}` : cellText(r[c])}
                        >
                          {pending ? (
                            <span className="flex items-center gap-1.5">
                              <span className="h-1 w-1 shrink-0 rounded-full bg-accent" />
                              {pending.value === null || pending.value === undefined ? (
                                <span className="italic text-faint">null</span>
                              ) : (
                                <span className="truncate">{cellText(pending.value)}</span>
                              )}
                            </span>
                          ) : r[c] === null ? (
                            <span className="italic text-faint">null</span>
                          ) : (
                            cellText(r[c])
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between border-t border-line px-3 py-2">
          <MiniSelect
            value={String(pageSize)}
            options={[25, 50, 100, 200].map((n) => ({ v: String(n), label: `${n} / page` }))}
            onChange={(v) => setPageSize(parseInt(v, 10))}
          />
          <div className="flex items-center gap-2">
            <Button variant="ghost" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
              Prev
            </Button>
            <span className="font-mono text-[11px] text-muted">
              {page + 1} / {pages}
            </span>
            <Button variant="ghost" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>
              Next
            </Button>
          </div>
        </div>
      </Card>

      {menu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null); }} />
          <div
            className="fixed z-50 max-h-[calc(100dvh-1rem)] w-44 overflow-y-auto overscroll-contain rounded-lg border border-line bg-panel p-1 shadow-xl shadow-black/30"
            style={{
              left: Math.max(8, Math.min(menu.x, window.innerWidth - 184)),
              top: Math.max(8, Math.min(menu.y, window.innerHeight - 280)),
            }}
          >
            <button
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] text-muted transition-colors hover:bg-surface2 hover:text-text"
              onClick={() => {
                navigator.clipboard.writeText(cellText(data?.rows[menu.r]?.[menu.c]));
                setMenu(null);
              }}
            >
              <Copy className="h-3.5 w-3.5" /> Copy value
            </button>
            <button
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] text-muted transition-colors hover:bg-surface2 hover:text-text"
              onClick={() => {
                setSelRange({ r1: menu.r, c1: 0, r2: menu.r, c2: (data?.columns ?? columns).length - 1 });
                setMenu(null);
              }}
            >
              <Check className="h-3.5 w-3.5" /> Select row
            </button>
            <div className="my-1 border-t border-line" />
            {(
              [
                { f: "csv", label: "Copy as CSV" },
                { f: "json", label: "Copy as JSON" },
                { f: "insert", label: "Copy as INSERT" },
              ] as const
            ).map((o) => (
              <button
                key={o.f}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] text-muted transition-colors hover:bg-surface2 hover:text-text"
                onClick={() => copyRows(o.f)}
              >
                <Copy className="h-3.5 w-3.5" /> {o.label}
              </button>
            ))}
            {editable && (
              <>
                <div className="my-1 border-t border-line" />
                <button
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] text-muted transition-colors hover:bg-surface2 hover:text-text"
                  onClick={() => {
                    const rect = { x: menu.x, y: menu.y };
                    setEditing({ r: menu.r, c: menu.c, ...rect });
                    setMenu(null);
                  }}
                >
                  <Eye className="h-3.5 w-3.5" /> Edit cell
                </button>
                <button
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] text-muted transition-colors hover:bg-surface2 hover:text-text"
                  onClick={() => {
                    duplicateRows.mutate(selRows());
                    setMenu(null);
                  }}
                >
                  <CopyPlus className="h-3.5 w-3.5" /> Duplicate {selRows().length > 1 ? `${selRows().length} rows` : "row"}
                </button>
                <button
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] text-danger transition-colors hover:bg-danger/10"
                  onClick={() => {
                    setDelRows(selRows());
                    setMenu(null);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete {selRows().length > 1 ? `${selRows().length} rows` : "row"}
                </button>
              </>
            )}
          </div>
        </>
      )}

      <Modal
        open={delRows !== null}
        onClose={() => setDelRows(null)}
        title={`Delete ${delRows?.length === 1 ? "row" : `${delRows?.length} rows`}?`}
      >
        <p className="text-[12px] text-muted">
          Permanently deletes {delRows?.length === 1 ? "this row" : `these ${delRows?.length} rows`} from{" "}
          <span className="font-mono">{table}</span>. This cannot be undone.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDelRows(null)}>Cancel</Button>
          <Button variant="danger" onClick={() => deleteRows.mutate(delRows!)} disabled={deleteRows.isPending}>
            {deleteRows.isPending ? "Deleting…" : "Delete"}
          </Button>
        </div>
      </Modal>

      {editing && (
        <CellEditor
          x={editing.x}
          y={editing.y}
          json={(() => {
            const v = data?.rows[editing.r]?.[editing.c];
            return v !== null && v !== undefined && typeof v === "object";
          })()}
          initial={(() => {
            const p = edits.get(`${editing.r}:${editing.c}`);
            if (p) return p.value === null || p.value === undefined ? null : typeof p.value === "object" ? JSON.stringify(p.value, null, 2) : String(p.value);
            const v = data?.rows[editing.r]?.[editing.c];
            return v === null || v === undefined ? null : typeof v === "object" ? JSON.stringify(v, null, 2) : String(v);
          })()}
          fk={fkOf(editing.c)}
          fkRows={async () => {
            const f = fkOf(editing.c)!;
            const p = new URLSearchParams({ limit: "100" });
            const r = await get(
              `/v1/servers/${serverId}/databases/${database}/tables/${encodeURIComponent(`${f.refSchema}.${f.refTable}`)}/rows?${p}`,
            );
            return [...new Set((r.rows ?? []).map((row: any) => row[f.refCol]).filter((v: any) => v !== null))].slice(0, 100);
          }}
          onCommit={(v) => {
            commitEdit(editing.r, editing.c, v);
            setEditing(null);
          }}
          onClose={() => setEditing(null)}
        />
      )}

      <Modal open={csvImportOpen} onClose={() => setCsvImportOpen(false)} title={`Import CSV into ${table}`}>
        <Field label="CSV file" hint="First line is the header row. Max 5MB.">
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) readCsvFile(f);
            }}
            className="w-full rounded-md border border-line bg-surface2 px-2.5 py-1.5 font-mono text-[12px] text-muted file:mr-3 file:rounded file:border-0 file:bg-surface3 file:px-2.5 file:py-1 file:text-[11px] file:text-text"
          />
        </Field>
        {csvFile && (
          <p className="mt-2 font-mono text-[11px] text-muted">
            {csvFile.rows} rows, columns: {csvFile.cols.join(", ")}
          </p>
        )}
        {csvError && <p className="mt-2 text-[12px] text-danger">{csvError}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setCsvImportOpen(false)}>Cancel</Button>
          <Button onClick={() => importCsv.mutate(csvFile!.data)} disabled={!csvFile || importCsv.isPending}>
            {importCsv.isPending ? "Importing…" : "Import"}
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function CellEditor({
  x,
  y,
  initial,
  json,
  fk,
  fkRows,
  onCommit,
  onClose,
}: {
  x: number;
  y: number;
  initial: string | null;
  json?: boolean;
  fk?: { col: string; refSchema: string; refTable: string; refCol: string };
  fkRows: () => Promise<unknown[]>;
  onCommit: (v: any) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(initial ?? "");
  const [jsonError, setJsonError] = useState<string>();
  const [options, setOptions] = useState<unknown[]>();
  const popupWidth = Math.max(0, Math.min(json ? 384 : 288, window.innerWidth - 16));
  const popupHeight = json ? 480 : fk ? 320 : 190;
  const popupLeft = Math.max(8, Math.min(x, window.innerWidth - popupWidth - 8));
  const popupTop = Math.max(8, Math.min(y, window.innerHeight - popupHeight - 8));
  useEffect(() => {
    if (fk) fkRows().then(setOptions).catch(() => setOptions([]));
  }, []);

  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);

  const commit = (v: string | null) => {
    if (!json || v === null) return onCommit(v);
    try {
      onCommit(JSON.parse(v));
    } catch (e: any) {
      setJsonError(`Invalid JSON: ${e.message}`);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div
        className="fixed z-50 max-h-[calc(100dvh-1rem)] max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-lg border border-line bg-panel p-2 shadow-xl shadow-black/30"
        style={{ left: popupLeft, top: popupTop, width: popupWidth }}
      >
        <div className="mb-1.5 px-1 font-mono text-[10px] uppercase tracking-wide text-faint">
          {fk ? `${fk.col} → ${fk.refTable}.${fk.refCol}` : json ? "edit json" : "edit value"}
        </div>
        {json ? (
          <textarea
            autoFocus
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setJsonError(undefined);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) commit(draft);
              e.stopPropagation();
            }}
            placeholder={initial === null ? "NULL" : "{ }"}
            spellCheck={false}
            rows={Math.min(14, Math.max(5, draft.split("\n").length + 1))}
            className="mb-2 w-full resize-y rounded-md border border-line bg-surface2 px-2.5 py-1.5 font-mono text-[12px] text-text outline-none focus:border-accent/50"
          />
        ) : (
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit(draft);
              e.stopPropagation();
            }}
            placeholder={initial === null ? "NULL" : "value"}
            className="mb-2 w-full rounded-md border border-line bg-surface2 px-2.5 py-1.5 font-mono text-[12px] text-text outline-none focus:border-accent/50"
          />
        )}
        {jsonError && <div className="mb-2 px-1 text-[11px] text-danger">{jsonError}</div>}
        {fk && (
          <div className="mb-2 max-h-40 overflow-y-auto rounded-md border border-line bg-surface2">
            {options === undefined ? (
              <div className="px-2.5 py-2 text-[11px] text-faint">loading…</div>
            ) : options.length === 0 ? (
              <div className="px-2.5 py-2 text-[11px] text-faint">no values in {fk.refTable}</div>
            ) : (
              options
                .filter((o) => cellText(o).toLowerCase().includes(draft.toLowerCase()))
                .map((o, i) => (
                  <button
                    key={i}
                    onClick={() => commit(cellText(o))}
                    className={clsx(
                      "block w-full truncate px-2.5 py-1.5 text-left font-mono text-[11.5px] transition-colors hover:bg-accent/10 hover:text-accent",
                      cellText(o) === draft && "text-accent",
                    )}
                  >
                    {cellText(o)}
                  </button>
                ))
            )}
          </div>
        )}
        <div className="flex items-center gap-1.5">
          <Button variant="ghost" onClick={() => commit(null)} title="Set NULL" className="text-warn">
            set null
          </Button>
          {!json && (
            <Button variant="ghost" onClick={() => commit("")} title="Empty string">
              blank
            </Button>
          )}
          {json && <span className="px-1 font-mono text-[10px] text-faint">⌘/Ctrl+Enter to set</span>}
          <div className="ml-auto flex gap-1.5">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={() => commit(draft)}>Set</Button>
          </div>
        </div>
      </div>
    </>
  );
}

function Kv({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wide text-faint">{k}</div>
      <div className={clsx("truncate text-[12.5px]", mono && "font-mono text-[12px]")}>{v}</div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-faint">{k}</span>
      <span className="text-text">{v}</span>
    </div>
  );
}

function DbUsersCard({
  dbKey,
  database,
  canWrite,
  onCreds,
}: {
  dbKey: string;
  database: any;
  canWrite: boolean;
  onCreds: (c: any) => void;
}) {
  const qc = useQueryClient();
  const caps = database.serverCaps as Record<string, boolean> | undefined;
  const canManageRoles = caps?.manageRoles !== false;
  const [open, setOpen] = useState(false);
  const [grantsFor, setGrantsFor] = useState<string>();
  const [level, setLevel] = useState<"read" | "readwrite" | "all">("readwrite");
  const [createErr, setCreateErr] = useState<string>();
  const { data: users } = useQuery({
    queryKey: ["dbusers", dbKey],
    queryFn: () => get(`/v1/databases/${dbKey}/users`),
  });
  const invalidate = () => qc.invalidateQueries({ queryKey: ["dbusers", dbKey] });

  const createUser = useMutation({
    mutationFn: (b: { name: string; level: string }) => post(`/v1/databases/${dbKey}/users`, b),
    onSuccess: (r) => {
      setOpen(false);
      setCreateErr(undefined);
      invalidate();
      onCreds(r);
    },
    onError: (e: any) => setCreateErr(e.message),
  });
  const rotateUser = useMutation({
    mutationFn: (id: string) => post(`/v1/databases/${dbKey}/users/${id}/rotate`),
    onSuccess: (r) => {
      invalidate();
      onCreds(r);
    },
  });
  const deleteUser = useMutation({
    mutationFn: (id: string) => del(`/v1/databases/${dbKey}/users/${id}`),
    onSettled: invalidate,
  });
  const setUserLevel = useMutation({
    mutationFn: ({ id, level }: { id: string; level: string }) =>
      patch(`/v1/databases/${dbKey}/users/${id}`, { level }),
    onSettled: invalidate,
    onError: (e: any) => toast.error("Failed to update access", { description: e.message }),
  });

  const levelLabel: Record<string, string> = { read: "read only", readwrite: "read/write", all: "full access" };
  const levelTone: Record<string, string> = { read: "neutral", readwrite: "ok", all: "warn" };

  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">
          Database users · {(users?.length ?? 0) + 1}
        </span>
        {canWrite && database.status === "active" && canManageRoles && (
          <Button variant="outline" onClick={() => setOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> Add user
          </Button>
        )}
      </div>
      <div className="divide-y divide-line/60">
        <div className="flex items-center gap-3 rounded-md px-2 py-2.5 transition-colors hover:bg-surface2/50">
          <span className="-ml-1 w-[22px] shrink-0" />
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-accent/30 bg-accent/10">
            <CircleUserRound className="h-3.5 w-3.5 text-accent" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-mono text-[12px]">{database.user}</span>
            <span className="block text-[10px] text-faint">created with database</span>
          </span>
          <Badge tone="ok">owner</Badge>
        </div>
        {(users ?? []).map((u: any) => (
          <div key={u.id}>
          <div className="group flex items-center gap-3 rounded-md px-2 py-2.5 transition-colors hover:bg-surface2/50">
            <button
              onClick={() => setGrantsFor((g) => (g === u.id ? undefined : u.id))}
              className="-ml-1 shrink-0 rounded p-0.5 text-faint transition-colors hover:text-text"
              title="Table grants"
            >
              <ChevronDown
                className={clsx("h-3.5 w-3.5 transition-transform", grantsFor !== u.id && "-rotate-90")}
              />
            </button>
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-surface2">
              <CircleUserRound className="h-3.5 w-3.5 text-muted" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-mono text-[12px]">{u.name}</span>
              <span className="block text-[10px] text-faint">created {new Date(u.createdAt).toLocaleDateString("en-GB")}</span>
            </span>
            {canWrite ? (
              <MiniSelect
                className="w-32 shrink-0"
                value={u.level}
                options={[
                  { v: "read", label: "read only" },
                  { v: "readwrite", label: "read/write" },
                  { v: "all", label: "full access" },
                ]}
                onChange={(v) => v !== u.level && setUserLevel.mutate({ id: u.id, level: v })}
              />
            ) : (
              <Badge tone={(levelTone[u.level] ?? "neutral") as any}>{levelLabel[u.level] ?? u.level}</Badge>
            )}
            {canWrite && (
              <span className="flex items-center gap-0.5">
                <Confirm
                  title={`Rotate password for ${u.name}?`}
                  desc="A new password is generated and shown once. Existing connections keep working until they reconnect."
                  confirmLabel="Rotate"
                  onConfirm={() => rotateUser.mutate(u.id)}
                  trigger={
                    <button
                      title={!canManageRoles ? "server admin role cannot manage roles" : "Rotate password"}
                      disabled={rotateUser.isPending || !canManageRoles}
                      className="rounded p-1.5 text-faint transition-colors hover:bg-surface3 hover:text-text disabled:opacity-40"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                    </button>
                  }
                />
                <Confirm
                  title={`Delete ${u.name}?`}
                  desc="The role is dropped from the database server. It cannot be undone."
                  confirmLabel="Delete"
                  destructive
                  onConfirm={() => deleteUser.mutate(u.id)}
                  trigger={
                    <button
                      title={!canManageRoles ? "server admin role cannot manage roles" : "Delete user"}
                      disabled={!canManageRoles}
                      className="rounded p-1.5 text-faint transition-colors hover:bg-surface3 hover:text-danger disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  }
                />
              </span>
            )}
          </div>
          {grantsFor === u.id && <UserGrants dbKey={dbKey} uid={u.id} canWrite={canWrite} />}
          </div>
        ))}
        {users && users.length === 0 && (
          <div className="px-2 py-3 text-[12px] text-faint">No additional users. Add one for least-privilege access.</div>
        )}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Add database user">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            createUser.mutate({ name: new FormData(e.currentTarget).get("name") as string, level });
          }}
        >
          <Field label="User name">
            <Input name="name" required placeholder="analytics" pattern="[a-z][a-z0-9_-]{1,30}" />
          </Field>
          <Field label="Access level">
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { v: "read", label: "Read only", hint: "SELECT" },
                  { v: "readwrite", label: "Read/write", hint: "SELECT, INSERT, UPDATE, DELETE" },
                  { v: "all", label: "Full access", hint: "ALL PRIVILEGES" },
                ] as const
              ).map((o) => (
                <button
                  key={o.v}
                  type="button"
                  onClick={() => setLevel(o.v)}
                  className={clsx(
                    "rounded-md border px-2.5 py-2 text-left transition-colors",
                    level === o.v
                      ? "border-accent/50 bg-accent/10"
                      : "border-line bg-surface hover:border-accent/30",
                  )}
                >
                  <div className={clsx("text-[12px] font-medium", level === o.v ? "text-accent" : "text-text")}>
                    {o.label}
                  </div>
                  <div className="mt-0.5 font-mono text-[9.5px] text-faint">{o.hint}</div>
                </button>
              ))}
            </div>
          </Field>
          {createErr && <div className="text-[12px] text-danger">{createErr}</div>}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" type="button" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={createUser.isPending}>{createUser.isPending ? "Creating…" : "Create user"}</Button>
          </div>
        </form>
      </Modal>
    </Card>
  );
}

const GRANT_PRIVS = [
  { v: "SELECT", label: "sel" },
  { v: "INSERT", label: "ins" },
  { v: "UPDATE", label: "upd" },
  { v: "DELETE", label: "del" },
] as const;

function UserGrants({ dbKey, uid, canWrite }: { dbKey: string; uid: string; canWrite: boolean }) {
  const qc = useQueryClient();
  const key = ["dbuser-grants", dbKey, uid];
  const { data: grants } = useQuery({
    queryKey: key,
    queryFn: () => get(`/v1/databases/${dbKey}/users/${uid}/grants`),
  });
  const setGrants = useMutation({
    mutationFn: (b: { schema: string; table: string; privileges: string[] }) =>
      patch(`/v1/databases/${dbKey}/users/${uid}/grants`, b),
    onMutate: async (b) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData(key);
      qc.setQueryData(key, (old: any) => ({
        ...old,
        tables: (old?.tables ?? []).map((t: any) =>
          t.schema === b.schema && t.table === b.table ? { ...t, privileges: b.privileges } : t,
        ),
      }));
      return { prev };
    },
    onError: (e: any, _b, ctx) => {
      if (ctx?.prev) qc.setQueryData(key, ctx.prev);
      toast.error("Failed to update grants", { description: e.message });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
  if (!grants) return <div className="px-9 pb-2 text-[11px] text-faint">loading…</div>;
  const tables: any[] = grants.tables ?? [];
  if (!tables.length) return <div className="px-9 pb-2 text-[11px] text-faint">no tables</div>;
  return (
    <div className="space-y-0.5 px-9 pb-2.5 pt-0.5">
      {tables.map((t: any) => {
        const privs = new Set<string>((t.privileges ?? []).map((p: string) => p.toUpperCase()));
        return (
          <div key={`${t.schema}.${t.table}`} className="flex items-center gap-3">
            <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted">
              {t.schema !== "public" && <span className="text-faint">{t.schema}.</span>}
              {t.table}
            </span>
            <span className="flex shrink-0 items-center gap-2.5">
              {GRANT_PRIVS.map((p) => (
                <label
                  key={p.v}
                  className={clsx(
                    "flex items-center gap-1 font-mono text-[10px]",
                    privs.has(p.v) ? "text-accent" : "text-faint",
                    canWrite && "cursor-pointer",
                  )}
                  title={`${p.v} on ${t.schema}.${t.table}`}
                >
                  <input
                    type="checkbox"
                    className="accent-[#3ddc84]"
                    disabled={!canWrite}
                    checked={privs.has(p.v)}
                    onChange={(e) =>
                      setGrants.mutate({
                        schema: t.schema,
                        table: t.table,
                        privileges: GRANT_PRIVS.map((x) => x.v).filter((x) =>
                          x === p.v ? e.target.checked : privs.has(x),
                        ),
                      })
                    }
                  />
                  {p.label}
                </label>
              ))}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function DbObjects({ serverId, database }: { serverId: string; database: string }) {
  const { data: objects } = useQuery({
    queryKey: ["objects", serverId, database],
    queryFn: () => get(`/v1/servers/${serverId}/databases/${database}/objects`),
  });
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const objName = (o: any) =>
    typeof o === "string" ? o : `${o.schema && o.schema !== "public" ? `${o.schema}.` : ""}${o.name ?? ""}`;
  const groups: { key: string; label: string; items: { id: string; label: string; sub?: string }[] }[] = [
    {
      key: "views",
      label: "Views",
      items: [
        ...(objects?.views ?? []).map((v: any) => ({ id: `v-${objName(v)}`, label: objName(v), sub: undefined as string | undefined })),
        ...(objects?.matviews ?? []).map((v: any) => ({ id: `m-${objName(v)}`, label: objName(v), sub: "matview" })),
      ],
    },
    {
      key: "functions",
      label: "Functions",
      items: (objects?.functions ?? []).map((f: any) => ({
        id: `f-${f.schema}.${f.name}.${f.signature ?? ""}`,
        label: `${f.schema !== "public" ? `${f.schema}.` : ""}${f.name}`,
        sub: f.signature,
      })),
    },
    {
      key: "triggers",
      label: "Triggers",
      items: (objects?.triggers ?? []).map((t: any) => ({
        id: `t-${t.schema}.${t.table}.${t.name}`,
        label: t.name,
        sub: `on ${t.schema !== "public" ? `${t.schema}.` : ""}${t.table}`,
      })),
    },
    {
      key: "sequences",
      label: "Sequences",
      items: (objects?.sequences ?? []).map((s: any) => ({ id: `s-${objName(s)}`, label: objName(s), sub: undefined as string | undefined })),
    },
  ];
  return (
    <Card className="mt-4 p-4">
      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-faint">Objects</div>
      {!objects ? (
        <SkeletonRows n={2} />
      ) : (
        groups.map((g) => (
          <div key={g.key}>
            <button
              onClick={() => setOpen((o) => ({ ...o, [g.key]: !o[g.key] }))}
              className="flex w-full items-center gap-1.5 rounded px-1 py-1.5 text-left text-[12px] text-muted transition-colors hover:text-text"
            >
              <ChevronDown
                className={clsx("h-3.5 w-3.5 text-faint transition-transform", !open[g.key] && "-rotate-90")}
              />
              {g.label} <span className="text-faint">({g.items.length})</span>
            </button>
            {open[g.key] && (
              <div className="space-y-0.5 pb-1.5 pl-6">
                {g.items.length === 0 ? (
                  <div className="font-mono text-[11px] text-faint">none</div>
                ) : (
                  g.items.map((it) => (
                    <div key={it.id} className="truncate font-mono text-[11.5px] text-muted">
                      {it.label}
                      {it.sub && <span className="text-faint"> {it.sub}</span>}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        ))
      )}
    </Card>
  );
}

const BACKUP_TONE: Record<string, "ok" | "warn" | "bad" | "neutral"> = {
  done: "ok",
  running: "warn",
  failed: "bad",
};

const backupIntervalLabel = (minutes: number) => {
  if (minutes % 1440 === 0) {
    const days = minutes / 1440;
    return days === 1 ? "Daily" : `Every ${days} days`;
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return hours === 1 ? "Hourly" : `Every ${hours} hours`;
  }
  return `Every ${minutes} minutes`;
};

const backupDateLabel = (value?: string | number | Date | null) =>
  value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—";

function BackupsPanel({ db, canWrite }: { db: any; canWrite: boolean }) {
  const qc = useQueryClient();
  const caps = db.serverCaps as Record<string, boolean> | undefined;
  const canRevert = !(caps?.createDatabase === false || caps?.renameDatabase === false);
  const canRestoreNew = !(caps?.createDatabase === false || caps?.manageRoles === false);
  const backupsQuery = useQuery({
    queryKey: ["backups", db.key],
    queryFn: () => get(`/v1/databases/${db.key}/backups`),
    refetchInterval: 4000,
  });
  const backups = (backupsQuery.data ?? []) as any[];
  const jobsQuery = useQuery({
    queryKey: ["dbjobs", db.key],
    queryFn: () => get(`/v1/databases/${db.key}/jobs`),
  });
  const jobs = jobsQuery.data as any[] | undefined;
  const backupJob = (jobs ?? []).find((j: any) => j.kind === "backup");
  const completedBackups = (backups ?? []).filter((backup: any) => backup.status === "done");
  const latestBackup = completedBackups[0];
  const totalBackupBytes = completedBackups.reduce((total: number, backup: any) => total + (Number(backup.sizeBytes) || 0), 0);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleError, setScheduleError] = useState<string>();
  const [downloadingFile, setDownloadingFile] = useState<string>();
  const enableDaily = useMutation({
    mutationFn: () => post(`/v1/databases/${db.key}/jobs`, { kind: "backup", intervalMin: 1440, keepLast: 7, retentionDays: 7 }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["dbjobs", db.key] });
      toast.success("Daily backups enabled");
    },
    onError: (e: any) => toast.error("Could not enable backups", { description: e.message }),
  });
  const updateSchedule = useMutation({
    mutationFn: ({ jobId, body }: { jobId: string; body: Record<string, unknown> }) =>
      patch(`/v1/databases/${db.key}/jobs/${jobId}`, body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["dbjobs", db.key] });
      setScheduleOpen(false);
      setScheduleError(undefined);
      toast.success("Backup schedule updated");
    },
    onError: (error: Error) => {
      setScheduleError(error.message);
      toast.error("Could not update backup schedule", { description: error.message });
    },
  });
  const revert = useMutation({
    mutationFn: (id: string) => post(`/v1/databases/${db.key}/backups/${id}/revert`, {}),
    onSuccess: (r: any) => {
      r.warning ? toast.warning(r.warning) : toast.success("Database reverted. Previous state kept as a snapshot.");
      qc.invalidateQueries({ queryKey: ["snapshots", db.key] });
      qc.invalidateQueries({ queryKey: ["database", db.key] });
    },
    onError: (e: any) => toast.error("Revert failed", { description: e.message }),
  });
  const backupNow = useMutation({
    mutationFn: () => post(`/v1/databases/${db.key}/backup`),
    onSuccess: (r: any) =>
      r.offloadError
        ? toast.warning("Backup saved locally, but the offload command failed", { description: r.offloadError })
        : toast.success(`Backup ${r.file} complete`),
    onError: (e: any) => toast.error("Backup failed", { description: e.message }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["backups", db.key] }),
  });
  const [restoring, setRestoring] = useState<any>();
  const [restoreKey, setRestoreKey] = useState("");
  const [restoreErr, setRestoreErr] = useState<string>();
  const [restored, setRestored] = useState<{ key: string }>();
  const restore = useMutation({
    mutationFn: ({ id, key }: { id: string; key: string }) =>
      post(`/v1/servers/${db.serverId}/databases/${encodeURIComponent(db.database)}/backups/${id}/restore`, { key }),
    onSuccess: (r: any) => {
      setRestored({ key: r.key });
      qc.invalidateQueries({ queryKey: ["databases"] });
    },
    onError: (e: any) => setRestoreErr(`${e.message}${e.code ? ` (${e.code})` : ""}`),
  });
  const download = async (file: string) => {
    setDownloadingFile(file);
    try {
      const res = await fetch(`/v1/databases/${db.key}/backups/${encodeURIComponent(file)}`, {
        headers: { authorization: `Bearer ${getToken()}` },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? "download failed");
      }
      const picker = (window as any).showSaveFilePicker as
        | ((opts: { suggestedName: string }) => Promise<{ createWritable: () => Promise<WritableStream> }>)
        | undefined;
      if (picker && res.body) {
        const handle = await picker({ suggestedName: file });
        await res.body.pipeTo(await handle.createWritable());
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = file;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      if (e?.name !== "AbortError") toast.error(e.message);
    } finally {
      setDownloadingFile(undefined);
    }
  };

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-[14px] font-semibold">
            <Archive className="h-4 w-4 text-accent" /> Backup history
          </h2>
          <p className="mt-1 text-[11px] text-muted">Create recovery points or restore a dump from this database.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => void backupsQuery.refetch()} disabled={backupsQuery.isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${backupsQuery.isFetching ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">Refresh</span>
          </Button>
          <Button
            disabled={!canWrite || db.status !== "active" || backupNow.isPending}
            title={!canWrite ? "Requires databases:write" : db.status !== "active" ? "Database must be active" : undefined}
            onClick={() => backupNow.mutate()}
          >
            <Plus className="h-3.5 w-3.5" /> {backupNow.isPending ? "Creating backup…" : "Backup now"}
          </Button>
        </div>
      </div>

      {backupNow.isPending && (
        <div className="flex items-center gap-2 border-b border-accent/20 bg-accent/5 px-5 py-3 text-[12px] text-accent" role="status" aria-live="polite">
          <RefreshCw className="h-3.5 w-3.5 animate-spin" />
          Creating a database dump. Large databases may take a few minutes.
        </div>
      )}

      <div className="border-b border-line px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line bg-surface2">
              <Calendar className="h-4 w-4 text-accent" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[12px] font-semibold">Automatic backups</h3>
                {backupJob && <Badge tone={backupJob.enabled ? "ok" : "neutral"}>{backupJob.enabled ? "Active" : "Paused"}</Badge>}
              </div>
              {jobsQuery.isPending ? (
                <p className="mt-1 text-[11px] text-faint">Loading schedule…</p>
              ) : jobsQuery.isError ? (
                <p className="mt-1 text-[11px] text-danger">Couldn’t load backup schedule.</p>
              ) : backupJob ? (
                <>
                  <p className="mt-1 text-[11px] text-muted">
                    {backupIntervalLabel(backupJob.intervalMin)} · keep {backupJob.keepLast} copies · delete after {backupJob.retentionDays} days
                  </p>
                  <p className="mt-1 text-[10px] text-faint">
                    Last run {backupDateLabel(backupJob.lastRunAt)}
                    {backupJob.lastStatus && <> · <span className={backupJob.lastStatus === "failed" ? "text-danger" : "text-accent"}>{backupJob.lastStatus === "ok" ? "succeeded" : backupJob.lastStatus}</span></>}
                    {backupJob.lastError && <> · <span className="text-danger" title={backupJob.lastError}>{backupJob.lastError}</span></>}
                  </p>
                </>
              ) : (
                <p className="mt-1 max-w-2xl text-[11px] leading-5 text-muted">
                  No schedule yet. Enable daily backups to keep the latest 7 copies and remove backups older than 7 days.
                </p>
              )}
            </div>
          </div>

          {jobsQuery.isError ? (
            <Button variant="outline" onClick={() => void jobsQuery.refetch()}>Retry</Button>
          ) : backupJob ? (
            <div className="flex shrink-0 items-center gap-2">
              <Button
                variant="outline"
                disabled={!canWrite || updateSchedule.isPending}
                title={!canWrite ? "Requires databases:write" : undefined}
                onClick={() => updateSchedule.mutate({ jobId: backupJob.id, body: { enabled: !backupJob.enabled } })}
              >
                {backupJob.enabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {backupJob.enabled ? "Pause" : "Resume"}
              </Button>
              <Button
                variant="ghost"
                disabled={!canWrite || updateSchedule.isPending}
                title={!canWrite ? "Requires databases:write" : undefined}
                onClick={() => { setScheduleError(undefined); setScheduleOpen(true); }}
              >
                <Pencil className="h-3.5 w-3.5" /> Edit schedule
              </Button>
            </div>
          ) : !jobsQuery.isPending ? (
            <Button disabled={!canWrite || db.status !== "active" || enableDaily.isPending} onClick={() => enableDaily.mutate()}>
              <Calendar className="h-3.5 w-3.5" /> {enableDaily.isPending ? "Enabling…" : "Enable daily backups"}
            </Button>
          ) : null}
        </div>
      </div>

      {!backupsQuery.isPending && !backupsQuery.isError && (
        <div className="grid grid-cols-1 gap-px border-b border-line bg-line sm:grid-cols-3">
          <div className="bg-panel px-5 py-3">
            <div className="text-[10px] font-medium uppercase tracking-wider text-faint">Completed backups</div>
            <div className="mt-1 font-mono text-[16px] font-semibold tabular-nums">{completedBackups.length}</div>
          </div>
          <div className="bg-panel px-5 py-3">
            <div className="text-[10px] font-medium uppercase tracking-wider text-faint">Latest restore point</div>
            <div className="mt-1 text-[12px] font-medium">{latestBackup ? backupDateLabel(latestBackup.createdAt) : "No completed backups"}</div>
          </div>
          <div className="bg-panel px-5 py-3">
            <div className="text-[10px] font-medium uppercase tracking-wider text-faint">Total stored size</div>
            <div className="mt-1 font-mono text-[14px] font-medium tabular-nums">{fmtBytes(totalBackupBytes)}</div>
          </div>
        </div>
      )}

      <div className="px-5 py-4">
        {backupsQuery.isPending ? (
          <SkeletonRows n={3} />
        ) : backupsQuery.isError ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger/20 bg-danger/5 p-3 text-[12px]">
            <span className="text-danger">Couldn’t load backup history: {(backupsQuery.error as Error).message}</span>
            <Button variant="outline" onClick={() => void backupsQuery.refetch()}>Try again</Button>
          </div>
        ) : backups.length === 0 ? (
          <Empty
            icon={<Archive className="h-5 w-5" />}
            title="No backups yet"
            hint="Create a manual backup or enable the schedule above. Your first backup will appear here."
          />
        ) : (
          <div>
            <div className="mb-1 hidden grid-cols-[minmax(0,1.5fr)_minmax(130px,1fr)_75px_90px_minmax(0,auto)] gap-4 px-3 py-2 text-[9px] font-semibold uppercase tracking-wider text-faint md:grid">
              <span>Backup file</span><span>Created</span><span>Size</span><span>Status</span><span className="text-right">Actions</span>
            </div>
            <div className="divide-y divide-line/70">
              {backups.map((b: any) => {
                const isComplete = b.status === "done";
                const statusLabel = isComplete ? "Complete" : b.status === "running" ? "Running" : b.status === "failed" ? "Failed" : b.status;
                return (
                  <div key={b.id ?? b.file} className="grid grid-cols-1 gap-3 py-3 md:grid-cols-[minmax(0,1.5fr)_minmax(130px,1fr)_75px_90px_minmax(0,auto)] md:items-center md:gap-4 md:px-3">
                    <div className="min-w-0">
                      <div className="truncate font-mono text-[11px] text-text" title={b.file}>{b.file}</div>
                      {b.error && <p className="mt-1 break-words text-[11px] leading-4 text-danger">{b.error}</p>}
                    </div>
                    <time className="text-[11px] text-muted" dateTime={new Date(b.createdAt).toISOString()}>{backupDateLabel(b.createdAt)}</time>
                    <span className="font-mono text-[11px] text-muted">{b.sizeBytes != null ? fmtBytes(b.sizeBytes) : "—"}</span>
                    <span><Badge tone={BACKUP_TONE[b.status] ?? "neutral"}>{statusLabel}</Badge></span>
                    <div className="flex flex-wrap items-center gap-1 md:justify-end">
                      <Button
                        variant="ghost"
                        disabled={!isComplete || downloadingFile === b.file}
                        title={!isComplete ? "Only completed backups can be downloaded" : "Download backup file"}
                        aria-label={`Download backup ${b.file}`}
                        onClick={() => void download(b.file)}
                      >
                        {downloadingFile === b.file ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                        <span>Download</span>
                      </Button>
                      {isComplete && b.id && (
                        <>
                          <Confirm
                            trigger={
                              <Button
                                variant="ghost"
                                disabled={!canWrite || db.status !== "active" || !canRevert || revert.isPending}
                                title={!canRevert ? "Server permissions do not allow database replacement" : !canWrite ? "Requires databases:write" : "Replace the live database with this backup"}
                                aria-label={`Revert ${db.database} to ${b.file}`}
                              >
                                <Undo2 className="h-3.5 w-3.5" /> <span>Revert</span>
                              </Button>
                            }
                            title={`Revert ${db.database} to this backup?`}
                            desc="The dump will replace the live database. Active connections will be closed, and the current state will be saved as a snapshot first."
                            confirmLabel="Revert database"
                            destructive
                            onConfirm={() => revert.mutate(b.id)}
                          />
                          <Button
                            variant="ghost"
                            disabled={!canWrite || db.status !== "active" || !canRestoreNew}
                            title={!canRestoreNew ? "Server permissions do not allow creating a database and role" : !canWrite ? "Requires databases:write" : "Restore this backup as a separate database"}
                            aria-label={`Restore ${b.file} into a new database`}
                            onClick={() => {
                              setRestoring(b);
                              setRestoreKey(`${db.key}-r${Date.now().toString(36)}`);
                              setRestoreErr(undefined);
                              setRestored(undefined);
                            }}
                          >
                            <RotateCcw className="h-3.5 w-3.5" /> <span>Restore copy</span>
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <Modal open={scheduleOpen && !!backupJob} onClose={() => setScheduleOpen(false)} title={`Edit backup schedule · ${db.key}`}>
        {backupJob && (
          <form
            key={backupJob.id}
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              updateSchedule.mutate({
                jobId: backupJob.id,
                body: {
                  intervalMin: Number(form.get("intervalMin")),
                  keepLast: Number(form.get("keepLast")),
                  retentionDays: Number(form.get("retentionDays")),
                  enabled: form.get("enabled") === "on",
                },
              });
            }}
          >
            <p className="text-[12px] leading-5 text-muted">Choose how often backups run and how long they’re kept. These settings apply to automatic and manual backups.</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label="Run every (minutes)">
                <Input name="intervalMin" type="number" min={1} max={10080} required defaultValue={backupJob.intervalMin} />
              </Field>
              <Field label="Keep last copies">
                <Input name="keepLast" type="number" min={1} max={200} required defaultValue={backupJob.keepLast} />
              </Field>
              <Field label="Retention (days)">
                <Input name="retentionDays" type="number" min={1} max={3650} required defaultValue={backupJob.retentionDays} />
              </Field>
            </div>
            <p className="text-[10px] text-faint">Frequency: 1–10,080 minutes · Copies: 1–200 · Retention: 1–3,650 days.</p>
            <label className="flex items-center gap-2 rounded-md border border-line px-3 py-2 text-[12px] text-muted">
              <input name="enabled" type="checkbox" defaultChecked={backupJob.enabled} className="accent-[#3ddc84]" />
              Keep this schedule active
            </label>
            {scheduleError && <p className="text-[12px] text-danger" role="alert">{scheduleError}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" type="button" onClick={() => setScheduleOpen(false)}>Cancel</Button>
              <Button disabled={updateSchedule.isPending}>{updateSchedule.isPending ? "Saving…" : "Save schedule"}</Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={!!restoring} onClose={() => setRestoring(undefined)} title={`Restore ${restoring?.file ?? ""}`}>
        {restored ? (
          <div>
            <div className="mb-3 flex gap-2.5 rounded-md border border-accent/30 bg-accent/10 p-3 text-[12px] text-accent">
              <Check className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Backup restored into a new database.{" "}
                <Link
                  to="/dashboard/databases/$key"
                  params={{ key: restored.key }}
                  search={{ tab: "overview" }}
                  className="font-mono underline"
                >
                  Open {restored.key}
                </Link>
              </span>
            </div>
            <div className="mt-4 flex justify-end">
              <Button variant="ghost" onClick={() => setRestoring(undefined)}>Close</Button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              restore.mutate({ id: restoring.id, key: restoreKey.trim() });
            }}
          >
            <div className="mb-3 flex gap-2.5 rounded-md border border-warn/30 bg-warn/10 p-3 text-[12px] text-warn">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                The dump is restored into a new, empty database on the same server. The source database is not
                modified.
              </span>
            </div>
            <Field label="New database key">
              <Input
                autoFocus
                value={restoreKey}
                onChange={(e) => setRestoreKey(e.target.value)}
                className="font-mono"
              />
            </Field>
            <p className="mt-1.5 text-[11px] text-faint">Lowercase letters, numbers, hyphens, and underscores.</p>
            {restoreErr && <p className="mt-2 text-[12px] text-danger">{restoreErr}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="ghost" type="button" onClick={() => setRestoring(undefined)}>Cancel</Button>
              <Button disabled={!restoreKey.trim() || restore.isPending}>
                {restore.isPending ? "Restoring…" : "Restore"}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </Card>
  );
}





function SnapshotsPanel({ db, canWrite }: { db: any; canWrite: boolean }) {
  const qc = useQueryClient();
  const caps = db.serverCaps as Record<string, boolean> | undefined;
  const { data: snaps } = useQuery({
    queryKey: ["snapshots", db.key],
    queryFn: () => get(`/v1/databases/${db.key}/snapshots`),
  });
  const [label, setLabel] = useState("");
  const create = useMutation({
    mutationFn: () => post(`/v1/databases/${db.key}/snapshots`, { label: label.trim() || undefined }),
    onSuccess: () => {
      setLabel("");
      toast.success("Snapshot created");
    },
    onError: (e: any) => toast.error("Snapshot failed", { description: e.message }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["snapshots", db.key] }),
  });
  const revert = useMutation({
    mutationFn: (id: string) => post(`/v1/databases/${db.key}/snapshots/${id}/restore`, {}),
    onSuccess: (r: any) => {
      r.warning
        ? toast.warning(r.warning)
        : toast.success("Database reverted. Previous state kept as a snapshot.");
      qc.invalidateQueries({ queryKey: ["snapshots", db.key] });
      qc.invalidateQueries({ queryKey: ["database", db.key] });
    },
    onError: (e: any) => toast.error("Revert failed", { description: e.message }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => del(`/v1/databases/${db.key}/snapshots/${id}`),
    onSuccess: () => {
      toast.success("Snapshot deleted");
      qc.invalidateQueries({ queryKey: ["snapshots", db.key] });
    },
    onError: (e: any) => toast.error("Delete failed", { description: e.message }),
  });

  return (
    <Card className="p-5">
      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
        <Camera className="h-3.5 w-3.5 text-accent/70" /> Snapshots
      </div>
      <p className="mb-4 text-[12px] text-muted">
        Instant point-in-time copies of this database on the same server. Reverting swaps the snapshot into the
        live database and keeps the current state as a snapshot. Active connections are closed during the copy.
      </p>
      {caps?.cloneDatabase === false && (
        <p className="mb-4 rounded-md border border-warn/25 bg-warn/10 px-3 py-2 text-[12px] text-warn">
          This server's admin role cannot clone databases, so snapshots are unavailable. Managed Postgres
          providers (Neon and similar) often block this.
        </p>
      )}
      <div className="mb-4 flex items-end gap-2">
        <div className="flex-1">
          <Field label="Label">
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="before migration" maxLength={80} />
          </Field>
        </div>
        <Button
          variant="outline"
          disabled={!canWrite || db.status !== "active" || create.isPending || caps?.cloneDatabase === false}
          title={caps?.cloneDatabase === false ? "server admin role cannot clone databases" : canWrite ? undefined : "requires databases:write"}
          onClick={() => create.mutate()}
        >
          <Plus className="h-3.5 w-3.5" /> {create.isPending ? "Creating…" : "Create snapshot"}
        </Button>
      </div>
      {snaps === undefined ? (
        <div className="font-mono text-[11px] text-faint">loading…</div>
      ) : snaps.length === 0 ? (
        <Empty icon={<Camera className="h-5 w-5" />} title="No snapshots" hint="Create a snapshot to capture the current state for an instant revert." />
      ) : (
        <div className="divide-y divide-line/60">
          {snaps.map((s: any) => (
            <div key={s.id} className="flex items-center gap-3 py-2 font-mono text-[11px]">
              <span className="min-w-0 flex-1 truncate text-muted" title={s.label}>{s.label}</span>
              <span className="text-faint">{new Date(s.createdAt).toLocaleString()}</span>
              <span className="text-faint">{s.sizeBytes != null ? fmtBytes(s.sizeBytes) : "-"}</span>
              {s.missing === true && <Badge tone="bad">missing</Badge>}
              {s.missing === undefined && <Badge tone="neutral">server offline</Badge>}
              <span className="flex items-center gap-1">
                <Confirm
                  trigger={
                    <button
                      className="rounded-md p-1 text-faint transition-colors hover:bg-surface2 hover:text-warn disabled:opacity-40"
                      title={
                        caps?.renameDatabase === false
                          ? "server admin role cannot rename databases"
                          : canWrite
                            ? "Revert database to this snapshot"
                            : "requires databases:write"
                      }
                      disabled={!canWrite || db.status !== "active" || s.missing === true || revert.isPending || caps?.renameDatabase === false}
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                    </button>
                  }
                  title={`Revert ${db.database} to "${s.label}"?`}
                  desc="The snapshot replaces the live database immediately. Active connections are closed and the current state is kept as a new snapshot."
                  confirmLabel="Revert"
                  destructive
                  onConfirm={() => revert.mutate(s.id)}
                />
                <Confirm
                  trigger={
                    <button
                      className="rounded-md p-1 text-faint transition-colors hover:bg-surface2 hover:text-danger disabled:opacity-40"
                      title={
                        caps?.dropDatabase === false
                          ? "server admin role cannot drop databases"
                          : canWrite
                            ? "Delete snapshot"
                            : "requires databases:write"
                      }
                      disabled={!canWrite || remove.isPending || caps?.dropDatabase === false}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  }
                  title={`Delete snapshot "${s.label}"?`}
                  desc="The snapshot copy on the server is dropped. This cannot be undone."
                  confirmLabel="Delete"
                  destructive
                  onConfirm={() => remove.mutate(s.id)}
                />
              </span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function InsightsPanel({ db }: { db: any }) {
  const { data: insights, error } = useQuery({
    queryKey: ["insights", db.key],
    queryFn: () => get(`/v1/databases/${db.key}/insights`),
    retry: false,
  });
  if (error)
    return (
      <Card className="p-5">
        <Empty icon={<Gauge className="h-5 w-5" />} title="Insights unavailable" hint={(error as any)?.message ?? "could not load query stats"} />
      </Card>
    );
  if (!insights)
    return (
      <Card className="p-5">
        <SkeletonRows n={4} />
      </Card>
    );
  const stats = insights.stats;
  return (
    <div className="space-y-4">
      {stats && (
        <div className="grid gap-3 sm:grid-cols-4">
          <Stat label="Cache hit" value={stats.cacheHitPct != null ? `${stats.cacheHitPct}%` : "-"} icon={<Gauge className="h-4 w-4" />} />
          <Stat label="Commits" value={stats.commits.toLocaleString()} icon={<Check className="h-4 w-4" />} />
          <Stat label="Rollbacks" value={stats.rollbacks.toLocaleString()} icon={<Undo2 className="h-4 w-4" />} />
          <Stat label="Deadlocks" value={stats.deadlocks.toLocaleString()} icon={<AlertTriangle className="h-4 w-4" />} />
        </div>
      )}
      <Card className="p-5">
        <div className="mb-3 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">
          <Gauge className="h-3.5 w-3.5 text-accent/70" /> Top statements by total time
        </div>
        {!insights.installed ? (
          <Empty
            icon={<Puzzle className="h-5 w-5" />}
            title="pg_stat_statements not installed"
            hint="Enable the pg_stat_statements extension on this database from the Extensions tab to collect per-query timing."
          />
        ) : insights.loaded === false ? (
          <Empty
            icon={<Puzzle className="h-5 w-5" />}
            title="pg_stat_statements not loaded"
            hint="The extension is installed but the library isn't in shared_preload_libraries. Enable it in your provider's settings, or ask the server admin to preload it."
          />
        ) : insights.queries.length === 0 ? (
          <Empty icon={<Gauge className="h-5 w-5" />} title="No statement stats yet" hint="pg_stat_statements has not recorded any queries for this database." />
        ) : (
          <Table head={["Query", "Calls", "Mean", "Max", "Total", "Rows"]}>
            {insights.queries.map((q: any) => (
              <tr key={q.queryId}>
                <td className="max-w-xl px-4 py-2.5">
                  <span className="block truncate font-mono text-[11px] text-muted" title={q.query}>{q.query}</span>
                </td>
                <td className="px-4 py-2.5 font-mono text-[11px] text-text">{q.calls.toLocaleString()}</td>
                <td className="px-4 py-2.5 font-mono text-[11px] text-text">{q.meanMs.toLocaleString()} ms</td>
                <td className="px-4 py-2.5 font-mono text-[11px] text-text">{q.maxMs.toLocaleString()} ms</td>
                <td className="px-4 py-2.5 font-mono text-[11px] text-text">{q.totalMs.toLocaleString()} ms</td>
                <td className="px-4 py-2.5 font-mono text-[11px] text-faint">{q.rows.toLocaleString()}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
