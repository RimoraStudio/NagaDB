import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { get } from "../api";
import { Button, Card, Input, PageHeader, SkeletonRows } from "../components/ui";

const PAGE_SIZE = 50;

export function AdminAuditPage() {
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const { data } = useQuery({
    queryKey: ["admin-audit", page, term],
    queryFn: () => get(`/v1/admin/audit?limit=${PAGE_SIZE}&page=${page}${term ? `&q=${encodeURIComponent(term)}` : ""}`),
    placeholderData: keepPreviousData,
  });
  const rows: any[] = data?.rows ?? [];

  return (
    <div className="animate-in">
      <PageHeader title="Audit" hint="Platform-wide audit events.">
        <form
          className="relative"
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            setTerm(q.trim());
          }}
        >
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search action, target, actor…"
            className="w-64 pl-8"
          />
        </form>
      </PageHeader>
      <Card className="p-5">
        {!data ? (
          <SkeletonRows n={5} />
        ) : rows.length === 0 ? (
          <div className="py-8 text-center text-[13px] text-muted">
            {term ? "No events match that search." : "No audit events yet."}
          </div>
        ) : (
          <>
            <div className="space-y-1 font-mono text-[12px]">
              {rows.map((r: any) => (
                <div key={r.id} className="flex items-baseline gap-3 rounded px-2 py-1 hover:bg-surface2/60">
                  <span className="shrink-0 text-faint">{new Date(r.createdAt).toLocaleString()}</span>
                  <span className="shrink-0 text-muted">{r.actor}</span>
                  <span className="shrink-0 font-medium text-accent">{r.action}</span>
                  <span className="min-w-0 truncate text-text">{r.target}</span>
                  {r.detail != null && (
                    <span className="min-w-0 truncate text-faint">{JSON.stringify(r.detail)}</span>
                  )}
                </div>
              ))}
            </div>
            <div className="mt-4 flex items-center justify-between border-t border-border pt-3 text-[12px] text-faint">
              <span>
                {data.total.toLocaleString()} events · page {data.page} of {data.pages}
              </span>
              <div className="flex gap-1.5">
                <Button variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </Button>
                <Button variant="outline" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
