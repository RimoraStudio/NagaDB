import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { get } from "../api";
import { Button, Empty, PageHeader, SkeletonRows, Table } from "../components/ui";

const PAGE_SIZE = 25;

export function AuditPage() {
  const [page, setPage] = useState(0);
  const { data, isLoading } = useQuery({
    queryKey: ["audit", page],
    queryFn: () => get(`/v1/audit-logs?limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}`),
    placeholderData: keepPreviousData,
    refetchInterval: 10000,
  });
  const { data: users } = useQuery({ queryKey: ["users"], queryFn: () => get("/v1/users") });
  const actorLabel = (a: string) =>
    a?.startsWith("user:") ? (users?.find((u: any) => `user:${u.id}` === a)?.email ?? a) : a;

  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div>
      <PageHeader title="Audit Log" hint="Every mutating action and auth event." />
      {isLoading ? (
        <SkeletonRows n={8} />
      ) : !rows.length ? (
        <Empty title="No events yet" hint="Actions like server registration, provisioning, and logins appear here." />
      ) : (
        <>
          <Table head={["Time", "Actor", "Action", "Target"]}>
            {rows.map((l: any) => (
              <tr key={l.id}>
                <td className="px-3 py-2 whitespace-nowrap text-muted">{new Date(l.createdAt).toLocaleString()}</td>
                <td className="px-3 py-2 font-mono text-[12px] text-muted">{actorLabel(l.actor)}</td>
                <td className="px-3 py-2 font-mono text-[12px]">{l.action}</td>
                <td className="px-3 py-2 font-mono text-[12px] text-muted">{l.target}</td>
              </tr>
            ))}
          </Table>
          <div className="mt-3 flex items-center justify-between">
            <span className="font-mono text-[11px] text-faint">
              {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, total)} of {total}
            </span>
            <div className="flex items-center gap-1.5">
              <Button variant="ghost" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                <ChevronLeft className="h-3.5 w-3.5" /> Prev
              </Button>
              <span className="px-1 font-mono text-[11px] text-muted">
                {page + 1}/{pages}
              </span>
              <Button variant="ghost" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>
                Next <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
