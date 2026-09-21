import { useQuery } from "@tanstack/react-query";
import { get } from "../api";
import { Badge, Card, EngineLogo, PageHeader, SkeletonRows, Table } from "../components/ui";

const ENV_TONE: Record<string, "ok" | "warn" | "bad" | "neutral"> = {
  prod: "bad",
  staging: "warn",
  dev: "ok",
};

export function AdminServersPage() {
  const { data: servers } = useQuery({ queryKey: ["admin-servers"], queryFn: () => get("/v1/admin/servers") });
  const fmtDate = (d: any) => (d ? new Date(d).toLocaleDateString() : "—");

  return (
    <div className="animate-in">
      <PageHeader title="Servers" hint="All registered servers across every organization." />
      <Card className="p-5">
        {!servers ? (
          <SkeletonRows n={3} />
        ) : (
          <Table head={["Name", "Org", "Engine", "Env", "Address", "Databases", "Created"]}>
            {servers.map((s: any) => (
              <tr key={s.id} className="border-t border-border/60">
                <td className="px-3 py-2 font-medium text-text">{s.name}</td>
                <td className="px-3 py-2 text-[12px] text-muted">{s.orgName}</td>
                <td className="px-3 py-2">
                  <span className="inline-flex items-center gap-1.5 text-[12px] text-muted">
                    <EngineLogo engine={s.engine} className="h-3.5 w-3.5" />
                    <span className="font-mono">{s.engine}</span>
                  </span>
                </td>
                <td className="px-3 py-2">{s.env ? <Badge tone={ENV_TONE[s.env] ?? "neutral"}>{s.env}</Badge> : <span className="text-faint">—</span>}</td>
                <td className="px-3 py-2 font-mono text-[12px] text-muted">
                  {s.host}:{s.port}
                </td>
                <td className="px-3 py-2 font-mono text-[12px]">{s.databases}</td>
                <td className="px-3 py-2 text-[12px] text-faint">{fmtDate(s.createdAt)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
