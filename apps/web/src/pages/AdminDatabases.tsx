import { useQuery } from "@tanstack/react-query";
import { get } from "../api";
import { Badge, Card, PageHeader, SkeletonRows, Table } from "../components/ui";

const STATUS_TONE: Record<string, "ok" | "warn" | "bad" | "neutral"> = {
  active: "ok",
  provisioning: "warn",
  deprovisioning: "warn",
  failed: "bad",
};

export function AdminDatabasesPage() {
  const { data: dbs } = useQuery({ queryKey: ["admin-databases"], queryFn: () => get("/v1/admin/databases") });
  const fmtDate = (d: any) => (d ? new Date(d).toLocaleDateString() : "—");

  return (
    <div className="animate-in">
      <PageHeader title="Databases" hint="All managed databases across every organization." />
      <Card className="p-5">
        {!dbs ? (
          <SkeletonRows n={3} />
        ) : (
          <Table head={["Key", "Database", "Org", "Server", "Status", "Created"]}>
            {dbs.map((d: any) => (
              <tr key={d.id} className="border-t border-border/60">
                <td className="px-3 py-2 font-mono text-[12px] font-medium text-text">{d.key}</td>
                <td className="px-3 py-2 font-mono text-[12px] text-muted">{d.database}</td>
                <td className="px-3 py-2 text-[12px] text-muted">{d.orgName}</td>
                <td className="px-3 py-2 text-[12px] text-muted">{d.serverName}</td>
                <td className="px-3 py-2">
                  <Badge tone={STATUS_TONE[d.status] ?? "neutral"}>{d.status}</Badge>
                </td>
                <td className="px-3 py-2 text-[12px] text-faint">{fmtDate(d.createdAt)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
