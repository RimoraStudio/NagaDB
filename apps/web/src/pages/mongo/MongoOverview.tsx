import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Boxes, FileStack, HardDrive, Layers, RefreshCw } from "lucide-react";
import { post, get } from "../../api";
import { Badge, Button, Card } from "../../components/ui";
import { toast } from "sonner";
import type { MongoCollection, MongoConnection, MongoDatabase, MongoDatabaseStats } from "./types";
import { MongoCollections } from "./MongoCollections";
import { MongoConnectionSummary } from "./MongoConnection";
import { formatBytes } from "./utils";

export function MongoOverview({
  database,
  collections,
  collectionsPending,
  collectionsError,
  canWrite,
  canReadSecrets,
  onCreateCollection,
  onRefreshCollections,
  onOpenDocuments,
}: {
  database: MongoDatabase;
  collections: MongoCollection[];
  collectionsPending: boolean;
  collectionsError?: Error;
  canWrite: boolean;
  canReadSecrets: boolean;
  onCreateCollection: () => void;
  onRefreshCollections: () => void;
  onOpenDocuments: (collection: string) => void;
}) {
  const queryClient = useQueryClient();
  const [connection, setConnection] = useState<MongoConnection>();
  const statsQuery = useQuery({
    queryKey: ["mongo-database-stats", database.key],
    queryFn: () => get<MongoDatabaseStats>(`/v1/databases/${encodeURIComponent(database.key)}/mongo/stats`),
    enabled: database.status === "active",
  });
  const revealConnection = useMutation({
    mutationFn: () => database.user
      ? post(`/v1/databases/${encodeURIComponent(database.key)}/reveal`)
      : post(`/v1/databases/${encodeURIComponent(database.key)}/rotate`),
    onSuccess: (result) => {
      setConnection(result);
      void queryClient.invalidateQueries({ queryKey: ["database", database.key] });
    },
    onError: (error: Error) => toast.error("Couldn't load the connection", { description: error.message }),
  });
  const toggleConnection = () => {
    if (connection) setConnection(undefined);
    else revealConnection.mutate();
  };
  const refresh = () => {
    onRefreshCollections();
    void statsQuery.refetch();
  };

  const regularCollections = collections.filter((collection) => collection.type !== "view").length;
  const viewCount = collections.length - regularCollections;
  const stats = statsQuery.data;
  const updatedAt = statsQuery.dataUpdatedAt
    ? new Date(statsQuery.dataUpdatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : undefined;

  return (
    <div className="space-y-4 animate-in">
      <section className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-lg border border-border bg-surface2 px-4 py-3.5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-accent/20 bg-accent/10 text-accent">
            <Activity className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[13px] font-semibold">Database overview</h2>
              <Badge tone={database.status === "active" ? "ok" : database.status === "failed" ? "bad" : "warn"}>{database.status}</Badge>
              {database.readOnly && <Badge tone="neutral">read only</Badge>}
              {stats && <Badge tone="ok">reachable</Badge>}
            </div>
            <p className="mt-0.5 truncate text-[11px] text-muted">
              <span className="font-mono text-text">{database.database}</span>
              <span className="mx-1.5 text-faint">·</span>
              {database.serverName ?? "MongoDB server"}
              {database.host && <><span className="mx-1.5 text-faint">·</span><span className="font-mono">{database.host}{database.port ? `:${database.port}` : ""}</span></>}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {updatedAt && <span className="hidden text-[10px] text-faint sm:inline">Stats updated {updatedAt}</span>}
          <Button variant="outline" onClick={refresh} disabled={collectionsPending || statsQuery.isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${collectionsPending || statsQuery.isFetching ? "animate-spin" : ""}`} /> Refresh
          </Button>
        </div>
      </section>

      <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-4">
        <OverviewMetric
          label="Collections"
          value={collectionsPending || collectionsError ? undefined : regularCollections.toLocaleString()}
          detail={viewCount ? `${viewCount} ${viewCount === 1 ? "view" : "views"}` : "regular collections"}
          icon={<Boxes className="h-4 w-4" />}
          loading={collectionsPending}
          highlight
        />
        <OverviewMetric
          label="Documents"
          value={stats ? stats.documents.toLocaleString() : undefined}
          detail={stats ? `avg. ${formatBytes(stats.averageDocumentSizeBytes)} each` : "across this database"}
          icon={<FileStack className="h-4 w-4" />}
          loading={statsQuery.isPending}
        />
        <OverviewMetric
          label="Data size"
          value={stats ? formatBytes(stats.dataSizeBytes) : undefined}
          detail={stats ? `${formatBytes(stats.storageSizeBytes)} allocated` : "logical · allocated"}
          icon={<HardDrive className="h-4 w-4" />}
          loading={statsQuery.isPending}
        />
        <OverviewMetric
          label="Indexes"
          value={stats ? stats.indexCount.toLocaleString() : undefined}
          detail={stats ? `${formatBytes(stats.indexSizeBytes)} footprint` : "index count · footprint"}
          icon={<Layers className="h-4 w-4" />}
          loading={statsQuery.isPending}
        />
      </div>

      {statsQuery.isError && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger/20 bg-danger/5 px-3 py-2.5 text-[11px] text-danger">
          <span>Database statistics couldn’t be loaded: {(statsQuery.error as Error).message}</span>
          <Button variant="outline" onClick={() => void statsQuery.refetch()}>Retry stats</Button>
        </div>
      )}

      <div className="grid items-start gap-4 xl:grid-cols-12">
        <section className="min-w-0 xl:col-span-8" aria-label="MongoDB collections">
          <MongoCollections
            database={database}
            collections={collections}
            isPending={collectionsPending}
            error={collectionsError}
            canWrite={canWrite && !database.readOnly}
            onCreateCollection={onCreateCollection}
            onRefresh={onRefreshCollections}
            onOpenDocuments={onOpenDocuments}
          />
        </section>
        <aside className="min-w-0 xl:col-span-4" aria-label="MongoDB database connection">
          <MongoConnectionSummary
            database={database}
            connection={connection}
            onToggle={toggleConnection}
            canReadSecrets={canReadSecrets}
            canWrite={canWrite}
            pending={revealConnection.isPending}
          />
          {revealConnection.isError && (
            <div className="mt-3 rounded-md border border-danger/20 bg-danger/5 p-3 text-[11px] text-danger">
              {(revealConnection.error as Error).message}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function OverviewMetric({
  label,
  value,
  detail,
  icon,
  loading,
  highlight = false,
}: {
  label: string;
  value?: string;
  detail: string;
  icon: ReactNode;
  loading: boolean;
  highlight?: boolean;
}) {
  return (
    <Card className={`relative overflow-hidden p-4 ${highlight ? "border-accent/30" : ""}`}>
      {highlight && <span className="absolute inset-y-0 left-0 w-0.5 bg-accent" />}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">{label}</span>
        <span className={highlight ? "text-accent" : "text-faint"}>{icon}</span>
      </div>
      {loading ? (
        <div className="mt-3 h-7 w-24 animate-pulse rounded bg-surface3" />
      ) : (
        <div className="mt-2 font-mono text-[23px] font-semibold leading-none tracking-tight tabular-nums text-text">{value ?? "—"}</div>
      )}
      <div className="mt-2 truncate text-[10px] text-muted">{detail}</div>
    </Card>
  );
}
