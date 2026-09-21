import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import { AlertTriangle, ArrowLeft, Building2, Cpu, CreditCard, Database, LayoutDashboard, ListChecks, LogOut, Server, Settings, SlidersHorizontal, Users } from "lucide-react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { get, getMaintenance, post, setToken } from "./api";
import { ThemeToggle } from "./theme";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import clsx from "clsx";

const ADMIN_NAV = [
  { to: "/admin", label: "Overview", icon: LayoutDashboard, exact: true },
  { to: "/admin/orgs", label: "Organizations", icon: Building2, exact: false },
  { to: "/admin/users", label: "Users", icon: Users, exact: false },
  { to: "/admin/servers", label: "Servers", icon: Server, exact: false },
  { to: "/admin/databases", label: "Databases", icon: Database, exact: false },
  { to: "/admin/billing", label: "Billing", icon: CreditCard, exact: false },
  { to: "/admin/plans", label: "Plans", icon: SlidersHorizontal, exact: false },
  { to: "/admin/audit", label: "Audit", icon: ListChecks, exact: false },
  { to: "/admin/system", label: "System", icon: Cpu, exact: false },
  { to: "/admin/settings", label: "Settings", icon: Settings, exact: false },
] as const;

export function AdminLayout() {
  const { location } = useRouterState();
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: () => get("/v1/auth/me") });
  const logout = useMutation({
    mutationFn: () => post("/v1/auth/logout"),
    onSettled: () => {
      setToken(null);
      location.href = "/login";
    },
  });

  const crumb = ADMIN_NAV.find((n) =>
    n.exact ? location.pathname === n.to : location.pathname.startsWith(n.to),
  );

  return (
    <div className="flex h-full">
      <aside className="flex w-52 flex-col border-r border-border bg-surface" aria-label="Admin">
        <Link to="/admin" className="flex items-center gap-2.5 px-4 pb-1 pt-5">
          <img src="/logo.png" alt="NagaDB" className="h-6 w-6 object-contain" />
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-[14px] font-semibold tracking-tight">NagaDB</span>
              <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-accent">
                Admin
              </span>
            </div>
            <div className="text-[10px] leading-none text-faint">platform admin</div>
          </div>
        </Link>

        <nav className="mt-4 flex-1 space-y-0.5 overflow-y-auto px-3">
          {ADMIN_NAV.map((n) => {
            const active = n.exact ? location.pathname === n.to : location.pathname.startsWith(n.to);
            return (
              <Link
                key={n.to}
                to={n.to}
                aria-current={active ? "page" : undefined}
                className={clsx(
                  "group relative flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition-all duration-150",
                  active ? "bg-surface2 font-medium text-text" : "text-muted hover:bg-surface2/60 hover:text-text",
                )}
              >
                {active && (
                  <span className="absolute left-0 top-1/2 h-3.5 w-0.5 -translate-y-1/2 rounded-full bg-accent" />
                )}
                <n.icon
                  className={clsx(
                    "h-4 w-4 transition-colors",
                    active ? "text-accent" : "text-faint group-hover:text-muted",
                  )}
                />
                {n.label}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-border p-3">
          <Link
            to="/dashboard"
            className="group flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] text-muted transition-colors hover:text-text"
          >
            <ArrowLeft className="h-4 w-4 text-faint transition-colors group-hover:text-muted" />
            Back to dashboard
          </Link>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        {getMaintenance().enabled && (
          <div className="flex shrink-0 items-center gap-2 border-b border-warn/30 bg-warn/10 px-5 py-2 text-[12.5px] text-warn">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {getMaintenance().message || "Maintenance mode is enabled."}
          </div>
        )}
        <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-3 border-b border-border bg-bg/80 px-5 backdrop-blur">
          <div className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-text">
            {crumb?.label ?? "Admin"}
          </div>
          <div className="flex items-center justify-end gap-1">
            <ThemeToggle iconOnly />
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label="Account"
                className="flex h-7 w-7 items-center justify-center rounded-full border border-border bg-surface2 text-[11px] font-semibold uppercase text-muted transition-colors hover:border-border2 hover:text-text"
              >
                {me?.caller?.email?.[0] ?? "?"}
              </DropdownMenuTrigger>
              <DropdownMenuContent side="bottom" align="end" sideOffset={6} className="w-56">
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="font-normal">
                    <div className="truncate text-[12.5px] text-text">{me?.caller?.email ?? "Signed in"}</div>
                    <div className="mt-0.5 text-[10px] uppercase tracking-wide text-faint">admin</div>
                  </DropdownMenuLabel>
                  <DropdownMenuItem onClick={() => logout.mutate()} className="gap-2 text-danger">
                    <LogOut className="h-3.5 w-3.5" /> Sign out
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <div className="px-8 py-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
