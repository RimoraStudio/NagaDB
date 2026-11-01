import { Copy, X } from "lucide-react";
import { Badge, Button, Card } from "../../components/ui";
import type { MongoConnection } from "./types";
import { copyText, mongoConnectionUri } from "./utils";

export function MongoConnectionValue({ label, value }: { label: string; value?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] uppercase tracking-wide text-faint">{label}</div>
      <div className="mt-0.5 truncate font-mono text-[12px] text-text" title={value}>{value || "—"}</div>
    </div>
  );
}

export function MongoConnectionUri({ connection }: { connection: MongoConnection }) {
  const uri = mongoConnectionUri(connection);
  return (
    <div className="mt-4 flex min-w-0 items-center gap-2 rounded-md border border-line bg-surface2 px-3 py-2">
      <code className="min-w-0 flex-1 break-all font-mono text-[10px] text-muted">{uri}</code>
      <Button variant="outline" onClick={() => void copyText(uri, "MongoDB connection URI copied")} title="Copy MongoDB connection URI">
        <Copy className="h-3.5 w-3.5" /> Copy
      </Button>
    </div>
  );
}

export function MongoConnectionCard({ connection, onClose }: { connection: MongoConnection; onClose: () => void }) {
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-faint">Connection</div>
          <p className="mt-0.5 text-[10px] text-muted">This user is authenticated against {connection.authSource ?? connection.database} and is scoped to this database.</p>
        </div>
        <Button variant="ghost" aria-label="Hide connection details" onClick={onClose}><X className="h-3.5 w-3.5" /></Button>
      </div>
      <MongoConnectionUri connection={connection} />
    </Card>
  );
}

export function MongoConnectionSummary({
  database,
  connection,
  onToggle,
  canReadSecrets,
  canWrite,
  pending,
}: {
  database: {
    host?: string;
    port?: number;
    database: string;
    user?: string;
    ssl?: string;
    status: string;
    readOnly?: boolean;
    mongoOptions?: { authSource?: string };
  };
  connection?: MongoConnection;
  onToggle: () => void;
  canReadSecrets: boolean;
  canWrite: boolean;
  pending: boolean;
}) {
  const endpoint = database.host
    ? `${database.host.includes(":") && !database.host.startsWith("[") ? `[${database.host}]` : database.host}${database.port ? `:${database.port}` : ""}`
    : "—";
  const details = [
    ["Endpoint", endpoint],
    ["Database", database.database],
    ["User", database.user || "Not configured"],
    ["Auth source", database.user ? database.mongoOptions?.authSource ?? database.database : "—"],
  ];

  return (
    <Card className="p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[13px] font-semibold">Connection</h2>
          <p className="mt-0.5 text-[10px] text-muted">Database-scoped credentials and transport settings.</p>
        </div>
        <Badge tone={database.status === "active" ? "ok" : database.status === "failed" ? "bad" : "warn"}>{database.status}</Badge>
      </div>
      <div className="divide-y divide-line rounded-md border border-line bg-surface2 px-3">
        {details.map(([label, value]) => (
          <div key={label} className="flex min-w-0 items-center justify-between gap-3 py-2.5">
            <span className="shrink-0 text-[10px] text-faint">{label}</span>
            <span className="truncate text-right font-mono text-[10px] text-text" title={value}>{value}</span>
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <div className="text-[10px] text-muted">TLS <span className="font-mono text-text">{database.ssl ?? "—"}</span>{database.readOnly && <span className="ml-2 text-warn">· read only</span>}</div>
        <Button
          variant="outline"
          onClick={onToggle}
          disabled={!canReadSecrets || (!database.user && (!canWrite || database.readOnly)) || pending}
          title={!canReadSecrets ? "Requires secrets:read" : !database.user && (!canWrite || database.readOnly) ? "Setting up a database-scoped user requires a writable database and databases:write" : undefined}
        >
          {pending ? "Loading…" : connection ? "Hide URI" : database.user ? "Show URI" : "Set up user"}
        </Button>
      </div>
      {connection && <MongoConnectionUri connection={connection} />}
    </Card>
  );
}
