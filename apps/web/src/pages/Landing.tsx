import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Activity,
  ArrowRight,
  Boxes,
  Database,
  FileStack,
  GitBranch,
  KeyRound,
  ListChecks,
  Lock,
  Server,
  ShieldCheck,
  Terminal,
  Users,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { getToken, isCommunity } from "../api";
import { ThemeToggle, useTheme } from "../theme";
import { Particles } from "@/components/ui/particles";
import { MagicCard } from "@/components/ui/magic-card";
import { ShimmerButton } from "@/components/ui/shimmer-button";

import {
  siPostgresql,
  siMysql,
  siMariadb,
  siMongodb,
  siRedis,
  type SimpleIcon,
} from "simple-icons";

/* ---------- scroll reveal ---------- */

function Reveal({ children, className, delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      ([e]) => e.isIntersecting && (setShown(true), obs.disconnect()),
      { threshold: 0.15 },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      className={className}
      style={{
        opacity: shown ? 1 : 0,
        transform: shown ? "none" : "translateY(14px)",
        transition: `opacity .5s ease ${delay}ms, transform .5s ease ${delay}ms`,
      }}
    >
      {children}
    </div>
  );
}

/* ---------- data ---------- */

const ENGINES: { name: string; si: SimpleIcon }[] = [
  { name: "PostgreSQL", si: siPostgresql },
  { name: "MySQL", si: siMysql },
  { name: "MariaDB", si: siMariadb },
  { name: "MongoDB", si: siMongodb },
  { name: "Redis", si: siRedis },
];

function EngineMark({ e }: { e: (typeof ENGINES)[number] }) {
  return (
    <svg viewBox="0 0 24 24" role="img" aria-label={e.name} className="h-4 w-4" style={{ fill: `#${e.si.hex}` }}>
      <path d={e.si.path} />
    </svg>
  );
}

function Spark({ points, className }: { points: number[]; className?: string }) {
  const max = Math.max(...points);
  const w = 56;
  const h = 16;
  const step = w / (points.length - 1);
  const d = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${(i * step).toFixed(1)},${(h - (p / max) * (h - 3) - 1.5).toFixed(1)}`)
    .join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} aria-hidden="true" className={`h-4 w-14 ${className ?? ""}`}>
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="spark-path" />
    </svg>
  );
}

function DashboardMock() {
  const nav = [
    { label: "Servers", icon: Server, count: 3, active: false },
    { label: "Databases", icon: Database, count: 12, active: true },
    { label: "Imports", icon: FileStack, count: 1, active: false },
    { label: "Members", icon: Users, active: false },
    { label: "API Keys", icon: KeyRound, active: false },
    { label: "Audit Log", icon: ListChecks, active: false },
  ];
  const rows = [
    { key: "prod-api", db: "ndb_prod_api_db", si: siPostgresql, size: "412 MB", status: "active", spark: [3, 5, 4, 7, 6, 9, 8, 11, 10, 12, 11, 14] },
    { key: "cache-main", db: "Redis logical DB 0", si: siRedis, size: "1,204 keys", status: "active", spark: [9, 8, 10, 9, 11, 12, 10, 13, 12, 14, 13, 15] },
    { key: "reports", db: "ndb_reports_db", si: siPostgresql, size: "—", status: "importing", spark: [2, 2, 3, 3, 5, 4, 7, 9, 11, 12, 13, 14] },
  ];
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-bg text-[12px] shadow-[0_24px_60px_-20px_rgba(0,0,0,0.5)]">
      <div className="flex items-center gap-1.5 border-b border-border bg-surface px-4 py-2.5">
        <span className="h-2.5 w-2.5 rounded-full bg-surface3" />
        <span className="h-2.5 w-2.5 rounded-full bg-surface3" />
        <span className="h-2.5 w-2.5 rounded-full bg-surface3" />
        <span className="ml-3 font-mono text-[11px] text-faint">nagadb / dashboard</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-[150px_1fr]">
        <div className="hidden flex-col border-r border-border bg-surface/60 sm:flex">
          <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2.5">
            <img src="/logo.png" alt="" className="h-4 w-4 object-contain" />
            <span className="text-[11px] font-semibold">NagaDB</span>
          </div>
          <div className="flex-1 space-y-0.5 p-2">
            {nav.map((n) => (
              <div
                key={n.label}
                className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-[11px] ${
                  n.active ? "bg-surface2 font-medium text-text" : "text-faint"
                }`}
              >
                <n.icon className={`h-3.5 w-3.5 ${n.active ? "text-accent" : ""}`} />
                {n.label}
                {n.count !== undefined && (
                  <span className="ml-auto rounded bg-surface3 px-1 font-mono text-[9px] text-faint">{n.count}</span>
                )}
              </div>
            ))}
          </div>
          <div className="border-t border-border/60 p-2">
            <div className="flex items-center gap-1.5 rounded px-1.5 py-1 text-[10px] text-faint">
              <span className="status-dot ok live" /> fleet healthy
            </div>
          </div>
        </div>
        <div className="p-3.5">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-[13px] font-semibold tracking-tight text-text">Databases</span>
            <span className="rounded-md bg-accent px-2 py-1 text-[10px] font-semibold text-accent-foreground">+ New</span>
          </div>
          <div className="space-y-1.5">
            {rows.map((r) => (
              <div
                key={r.key}
                className="group rounded-lg border border-border bg-surface px-3 py-2.5 transition-colors hover:border-border2"
              >
                <div className="flex items-center gap-2.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-surface2 [&_svg]:h-3.5 [&_svg]:w-3.5">
                    <svg viewBox="0 0 24 24" role="img" aria-label={r.key} className="h-3.5 w-3.5" style={{ fill: `#${r.si.hex}` }}>
                      <path d={r.si.path} />
                    </svg>
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium leading-tight">{r.key}</span>
                    <span className="block truncate font-mono text-[10px] leading-tight text-faint">{r.db}</span>
                  </span>
                  <Spark points={r.spark} className="ml-auto hidden text-faint sm:block" />
                  <span className="font-mono text-[10px] text-faint">{r.size}</span>
                  <span
                    className={`flex shrink-0 items-center gap-1 rounded px-1.5 py-px font-mono text-[9.5px] uppercase tracking-wide ${
                      r.status === "active" ? "bg-accent/10 text-accent" : "bg-warn/10 text-warn"
                    }`}
                  >
                    <span className={`status-dot ${r.status === "active" ? "ok live" : "unknown"}`} />
                    {r.status}
                  </span>
                </div>
                {r.status === "importing" && (
                  <div className="ml-9 mt-2">
                    <div className="mb-1 flex justify-between font-mono text-[9.5px] text-faint">
                      <span>restore · imp_71c…</span>
                      <span className="demo-import-label">running</span>
                    </div>
                    <div className="h-1 overflow-hidden rounded-full bg-surface3">
                      <div className="demo-import-bar h-full rounded-full bg-accent" />
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

const BENTO: {
  icon: LucideIcon;
  title: string;
  desc: string;
  span: string;
}[] = [
  {
    icon: Database,
    title: "Engine-aware database lifecycle",
    desc: "Provision or adopt SQL and MongoDB databases. Register Redis logical indexes without creating or deleting Redis databases.",
    span: "sm:col-span-2",
  },
  {
    icon: GitBranch,
    title: "Branches where supported",
    desc: "PostgreSQL and MySQL/MariaDB support engine-specific SQL branches. MongoDB makes full logical copies of ordinary collections. PostgreSQL also has physical snapshots.",
    span: "",
  },
  {
    icon: Terminal,
    title: "SQL workbench",
    desc: "For PostgreSQL, MySQL, and MariaDB: query tabs, schema-aware autocomplete, formatting, saved queries, EXPLAIN plans, and result export.",
    span: "",
  },
  {
    icon: Users,
    title: "Roles & grants",
    desc: "Manage SQL database users and grants where supported, including per-table privileges. MongoDB has database-scoped users.",
    span: "",
  },
  {
    icon: Activity,
    title: "Engine-specific fleet health",
    desc: "View connection, capacity, and health information exposed by each engine, with sampled history. No database agent to install.",
    span: "",
  },
  {
    icon: FileStack,
    title: "PostgreSQL imports with live logs",
    desc: "Import from a PostgreSQL source URL or restore a supported dump/SQL file into an empty target. Follow logs and cancel a running import.",
    span: "",
  },
  {
    icon: Boxes,
    title: "SSH PostgreSQL provisioning",
    desc: "Connect to a Linux host over SSH, then install or reuse Docker to run a PostgreSQL container. Host metrics are read over SSH.",
    span: "sm:col-span-2",
  },
];

const STATS = [
  { k: "5", v: "supported database engines" },
  { k: "3", v: "native data models" },
  { k: "2", v: "deployment editions" },
  { k: "REST", v: "API alongside the web UI" },
];

const PLANS = [
  {
    name: "Free",
    price: "$0",
    tagline: "Try it on one box",
    items: ["1 server", "10 databases", "2 seats", "1 API key", "5 imports/mo", "7d audit retention"],
  },
  {
    name: "Team",
    price: "$49/mo",
    tagline: "Small fleets",
    items: ["5 servers", "200 databases", "10 seats", "10 API keys", "100 imports/mo", "90d audit retention"],
  },
  {
    name: "Business",
    price: "$199/mo",
    tagline: "Production fleets",
    featured: true,
    items: [
      "25 servers",
      "2,000 databases",
      "50 seats",
      "Unlimited API keys & imports",
      "365d audit retention",
    ],
  },
  {
    name: "Enterprise",
    price: "Custom",
    tagline: "For custom deployments",
    items: ["Custom resource limits", "Custom pricing"],
  },
];

/* ---------- page ---------- */

export function LandingPage() {
  const authed = !!getToken();
  const cta = { to: authed ? ("/dashboard" as const) : ("/login" as const) };
  const ctaLabel = authed ? "Open dashboard" : "Get started";
  const { theme } = useTheme();
  const accentHex = theme === "dark" ? "#3ddc84" : "#17a35b";
  const navigate = useNavigate();
  useEffect(() => {
    if ("Notification" in window && Notification.permission === "default")
      void Notification.requestPermission();
  }, []);

  return (
    <div className="relative h-full scroll-smooth overflow-y-auto motion-reduce:scroll-auto">
      <div className="dot-grid pointer-events-none absolute inset-x-0 top-0 z-0 h-[720px]" />
      <Particles className="absolute inset-x-0 top-0 z-0 h-[720px]" quantity={50} color={accentHex} staticity={60} ease={70} />
      <header className="sticky top-3 z-20 px-4">
        <div className="mx-auto flex max-w-4xl items-center justify-between rounded-full border border-border bg-bg/80 py-2 pl-4 pr-2 shadow-lg backdrop-blur-md">
          <Link to="/" className="flex items-center gap-2.5">
            <img src="/logo.png" alt="NagaDB" className="h-6 w-6 object-contain" />
            <span className="text-[13.5px] font-semibold tracking-tight">NagaDB</span>
          </Link>
          <nav className="hidden items-center gap-1 text-[12.5px] text-muted md:flex">
            <a href="#features" className="rounded-full px-3 py-1.5 transition-colors hover:bg-surface2 hover:text-text">Features</a>
            <a href="#api" className="rounded-full px-3 py-1.5 transition-colors hover:bg-surface2 hover:text-text">How it works</a>
            {!isCommunity() && (
              <a href="#pricing" className="rounded-full px-3 py-1.5 transition-colors hover:bg-surface2 hover:text-text">Pricing</a>
            )}
          </nav>
          <div className="flex items-center gap-1.5">
            <ThemeToggle iconOnly />
            <Link
              {...cta}
              className="rounded-full bg-accent px-4 py-1.5 text-[12.5px] font-medium text-accent-foreground transition-opacity hover:opacity-90"
            >
              {ctaLabel}
            </Link>
          </div>
        </div>
      </header>

      {/* hero — asymmetric: copy left, terminal right */}
      <section className="relative">
        <div className="relative mx-auto grid max-w-6xl gap-12 px-6 pb-44 pt-20 md:grid-cols-[1.05fr_1fr] md:items-center md:pt-32">
        <div>
          <div className="mb-4 font-mono text-[11px] uppercase tracking-[0.2em] text-accent">
            Database control plane
          </div>
          <h1 className="text-[42px] font-semibold leading-[1.04] tracking-tight md:text-[60px]">
            Five engines. <span className="text-accent">One control plane.</span>
          </h1>
          <p className="mt-5 max-w-md text-[15px] leading-relaxed text-muted">
            Connect PostgreSQL, MySQL, MariaDB, MongoDB, or Redis. Use the database workflows each engine actually supports, with organization-scoped access.
          </p>
          <div className="mt-8 flex items-center gap-3">
            <ShimmerButton
              onClick={() => navigate(cta)}
              shimmerColor="#ffffff"
              background={accentHex}
              borderRadius="10px"
              className="gap-1.5 px-5 py-2.5 text-[14px] font-medium text-accent-foreground"
            >
              {ctaLabel} <ArrowRight className="h-4 w-4" />
            </ShimmerButton>
            <a
              href="#api"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-5 py-2.5 text-[14px] text-muted transition-colors hover:text-text"
            >
              <Terminal className="h-4 w-4" /> How it works
            </a>
          </div>
          <div className="mt-10 flex items-center gap-6 border-t border-border pt-5 font-mono text-[11px] text-faint">
            <span>docker compose up</span>
            <span>·</span>
            <span>cloud or self-hosted</span>
            <span>·</span>
            <span>self-hosted</span>
          </div>
        </div>

        <Reveal delay={100}>
          <div className="relative">
            <div className="absolute -inset-6 -z-10 rounded-3xl bg-accent/5 blur-2xl" />
            <DashboardMock />
          </div>
        </Reveal>
        </div>
      </section>

      {/* engine marquee */}
      <section className="border-y border-border bg-surface/30 py-10">
        <div className="mx-auto max-w-6xl px-6">
          <div className="mb-6 text-center font-mono text-[11px] uppercase tracking-[0.2em] text-faint">
            Supported engines today
          </div>
          <div className="marquee-mask overflow-hidden">
            <div className="marquee flex w-max items-center">
              {[...ENGINES, ...ENGINES].map((e, i) => (
                <div key={`${e.name}-${i}`} className="group flex shrink-0 items-center gap-2.5 px-7">
                  <span className="opacity-60 grayscale transition-all duration-300 group-hover:opacity-100 group-hover:grayscale-0 [&_svg]:h-5 [&_svg]:w-5">
                    <EngineMark e={e} />
                  </span>
                  <span className="text-[14px] font-medium text-muted transition-colors duration-300 group-hover:text-text">
                    {e.name}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* stats strip */}
      <section className="mx-auto max-w-6xl px-6 py-14">
        <div className="grid grid-cols-2 gap-8 md:grid-cols-4">
          {STATS.map((s, i) => (
            <Reveal key={s.v} delay={i * 80}>
              <div className="font-mono text-3xl font-medium tracking-tight text-accent">{s.k}</div>
              <div className="mt-1 text-[12.5px] text-muted">{s.v}</div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* features — bento */}
      <section id="features" className="mx-auto max-w-6xl scroll-mt-16 px-6 pb-20 pt-6">
        <div className="mb-10 max-w-lg">
          <div className="mb-2 font-mono text-[11px] uppercase tracking-[0.15em] text-accent">Features</div>
          <h2 className="text-2xl font-semibold tracking-tight md:text-3xl">One console, three data models.</h2>
          <p className="mt-2 text-[13.5px] text-muted">Relational SQL, MongoDB documents, and Redis keyspaces, with capabilities kept specific to each engine.</p>
          <p className="mt-2 text-[12px] leading-relaxed text-faint">Dump imports and backups are PostgreSQL-only. MySQL/MariaDB dump workflows, MongoDB dump imports, and Redis ACL management are not available yet.</p>
        </div>
        <div className="grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
          {BENTO.map((f, i) => (
            <Reveal key={f.title} delay={i * 60} className={f.span}>
              <div className="group h-full bg-bg p-5 transition-colors hover:bg-surface">
                <div className="flex items-center justify-between">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface">
                    <f.icon className="h-4 w-4 text-accent" />
                  </div>
                </div>
                <div className="mt-4 text-[14px] font-medium">{f.title}</div>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">{f.desc}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* workbench split */}
      <section className="border-t border-border">
        <div className="mx-auto grid max-w-6xl gap-10 px-6 py-16 md:grid-cols-2 md:items-center">
          <Reveal delay={150} className="order-2 md:order-1">
            <div className="overflow-hidden rounded-xl border border-border bg-bg font-mono text-[11.5px] shadow-[0_24px_60px_-20px_rgba(0,0,0,0.5)]">
              <div className="flex items-center gap-1 border-b border-border bg-surface px-3 py-2">
                <span className="rounded bg-accent/10 px-2 py-0.5 text-[10px] text-accent">query.sql</span>
                <span className="rounded px-2 py-0.5 text-[10px] text-faint">report.sql</span>
                <span className="rounded px-2 py-0.5 text-[10px] text-faint">+</span>
                <span className="ml-auto text-[10px] text-faint">PostgreSQL · EXPLAIN ANALYZE</span>
              </div>
              <div className="space-y-1 p-4 leading-relaxed">
                <div><span className="text-faint">1  </span><span className="text-accent">SELECT</span> date_trunc(<span className="text-warn">'day'</span>, created_at) <span className="text-accent">AS</span> day,</div>
                <div><span className="text-faint">2  </span>       count(*) <span className="text-accent">AS</span> signups</div>
                <div><span className="text-faint">3  </span><span className="text-accent">FROM</span> users <span className="text-accent">GROUP BY</span> <span className="text-warn">1</span>;</div>
              </div>
              <div className="border-t border-border px-4 py-3">
                <div className="mb-2 flex items-center justify-between text-[10px] text-faint">
                  <span>3 rows · 14 ms</span>
                  <span className="flex gap-2"><span>csv</span><span>json</span><span className="text-accent">insert</span></span>
                </div>
                <div className="space-y-1">
                  {[["day", "signups"], ["2026-08-01", "412"], ["2026-08-02", "389"]].map((r, i) => (
                    <div key={r[0]} className={`grid grid-cols-2 gap-4 rounded px-2 py-1 ${i === 0 ? "bg-surface text-faint" : "bg-surface/50"}`}>
                      <span>{r[0]}</span><span className="text-right">{r[1]}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="border-t border-border bg-surface/50 px-4 py-2 text-[10px] text-faint">
                Seq Scan on users · cost 0.00..1834.10 · rows 801 · loops 1
              </div>
            </div>
          </Reveal>
          <div className="order-1 md:order-2">
            <div className="mb-2 font-mono text-[11px] uppercase tracking-[0.15em] text-accent">Workbench</div>
            <h2 className="text-2xl font-semibold tracking-tight md:text-3xl">
              SQL workbench for relational engines.
            </h2>
            <ul className="mt-5 space-y-3 text-[13.5px] text-muted">
              {[
                "Query tabs per database, autosaved to your browser",
                "Schema-aware autocomplete from live table metadata",
                "EXPLAIN plans rendered as a collapsible tree",
                "Saved queries and history, one click to re-run",
                "Results export to CSV, JSON, or INSERT statements",
              ].map((t) => (
                <li key={t} className="flex items-start gap-2.5">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                  {t}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* security split */}
      <section className="border-y border-border bg-surface/50">
        <div className="mx-auto grid max-w-6xl gap-10 px-6 py-16 md:grid-cols-2 md:items-center">
          <div>
            <div className="mb-2 font-mono text-[11px] uppercase tracking-[0.15em] text-accent">Security</div>
            <h2 className="text-2xl font-semibold tracking-tight md:text-3xl">
              Credentials are a liability. We treat them like one.
            </h2>
            <ul className="mt-5 space-y-3 text-[13.5px] text-muted">
              {[
                "AES-256-GCM encryption for stored database and SSH credentials",
                "Credential reveal is permission-gated and audited",
                "API keys are hashed and can be scoped to resources",
                "Organization, server, and database permissions",
              ].map((t) => (
                <li key={t} className="flex items-start gap-2.5">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                  {t}
                </li>
              ))}
            </ul>
          </div>
          <Reveal delay={150}>
            <div className="rounded-xl border border-border bg-bg p-5 font-mono text-[12px] shadow-[0_24px_60px_-20px_rgba(0,0,0,0.5)]">
              <div className="mb-3 flex items-center gap-2 text-faint">
                <Lock className="h-3.5 w-3.5" /> audit trail
              </div>
              <div className="space-y-2">
                {[
                  ["database.provision", "prod-api", "user:8f1…"],
                  ["dbuser.rotate", "reporting_ro", "client:2ab…"],
                  ["import.completed", "ndb_acme_prod_db", "system"],
                  ["auth.failed", "/v1/servers", "anon"],
                ].map(([a, t, u]) => (
                  <div key={a + t} className="flex items-center justify-between rounded-md bg-surface px-3 py-2">
                    <span className="text-accent">{a}</span>
                    <span className="text-muted">{t}</span>
                    <span className="text-faint">{u}</span>
                  </div>
                ))}
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* pipeline */}
      <section id="api" className="mx-auto max-w-6xl scroll-mt-16 px-6 py-20">
        <div className="mb-12 max-w-lg">
          <div className="mb-2 font-mono text-[11px] uppercase tracking-[0.15em] text-accent">How it works</div>
          <h2 className="text-2xl font-semibold tracking-tight md:text-3xl">
            One place to manage what each engine exposes.
          </h2>
          <p className="mt-2 text-[13.5px] text-muted">
            Script supported operations through the same authenticated REST API.
          </p>
        </div>
        <div className="relative">
          <div className="absolute bottom-6 left-[22px] top-6 w-px bg-gradient-to-b from-accent/60 via-border2 to-transparent md:left-0 md:right-0 md:top-[22px] md:h-px md:w-auto md:bg-gradient-to-r" />
          <div className="grid gap-8 md:grid-cols-4 md:gap-6">
            {[
              {
                n: "01",
                icon: Server,
                t: "Connect a server",
                d: "Enter connection details. NagaDB tests connectivity and probes capabilities where the engine supports it.",
              },
              {
                n: "02",
                icon: GitBranch,
                t: "Provision or register resources",
                d: "Create managed SQL or MongoDB resources, adopt existing databases, or map a Redis logical DB index.",
              },
              {
                n: "03",
                icon: FileStack,
                t: "Import PostgreSQL data",
                d: "Import from a PostgreSQL source URL or restore a supported dump/SQL file into an empty target. Other engine import adapters are not available.",
              },
              {
                n: "04",
                icon: ListChecks,
                t: "Use native operations",
                d: "Browse SQL tables, MongoDB documents, or Redis keys with the controls available for that engine.",
              },
            ].map((s, i) => (
              <Reveal key={s.n} delay={i * 120}>
                <div className="relative pl-14 md:pl-0 md:pt-14">
                  <div className="absolute left-0 top-0 flex h-11 w-11 items-center justify-center rounded-xl border border-accent/30 bg-surface md:left-0 md:top-0">
                    <s.icon className="h-[18px] w-[18px] text-accent" />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-faint">{s.n}</span>
                    <span className="text-[14px] font-semibold tracking-tight">{s.t}</span>
                  </div>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">{s.d}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* capability checklist */}
      <section className="mx-auto max-w-6xl px-6 pb-20">
        <div className="mb-8 max-w-lg">
          <div className="mb-2 font-mono text-[11px] uppercase tracking-[0.15em] text-accent">Full surface</div>
          <h2 className="text-2xl font-semibold tracking-tight md:text-3xl">And the rest of the checklist.</h2>
        </div>
        <div className="grid grid-cols-2 gap-x-8 gap-y-3 sm:grid-cols-3 lg:grid-cols-4">
          {[
            "SQL table browsing and row editing",
            "MongoDB document CRUD and indexes",
            "Redis key scan and string editing",
            "SQL branches where adapter-supported",
            "MongoDB logical-copy branches",
            "PostgreSQL snapshots and revert",
            "PostgreSQL backups and imports",
            "Scheduled SQL maintenance where supported",
            "PostgreSQL extension manager",
            "SQL branch schema diff where supported",
            "Read-only server mode",
            "Environment tags",
            "Database user and grant management",
            "Credential rotation and permission-gated reveal",
            "HMAC-signed organization webhooks",
            "In-app and browser notifications",
            "Scoped API keys and resource permissions",
            "Multi-organization accounts",
            "Audit history with retention",
            "Light & dark themes",
          ].map((t) => (
            <div key={t} className="flex items-start gap-2 text-[12.5px] text-muted">
              <Zap className="mt-0.5 h-3 w-3 shrink-0 text-accent" />
              {t}
            </div>
          ))}
        </div>
      </section>

      {/* pricing */}
      {!isCommunity() && (
      <section id="pricing" className="scroll-mt-16 border-t border-border bg-surface/30">
        <div className="mx-auto max-w-6xl px-6 py-20">
          <div className="mb-10 max-w-lg">
            <div className="mb-2 font-mono text-[11px] uppercase tracking-[0.15em] text-accent">Pricing</div>
            <h2 className="text-2xl font-semibold tracking-tight md:text-3xl">Start free. Scale when the fleet does.</h2>
            <p className="mt-2 text-[13.5px] text-muted">14-day Business trial on every new org. No card required.</p>
          </div>
          <div className="mb-8 rounded-xl border border-border bg-bg px-5 py-4">
            <div className="mb-3 font-mono text-[10px] uppercase tracking-[0.15em] text-faint">
              Included in all plans
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3 lg:grid-cols-4">
              {[
                "PostgreSQL backups, insights, and snapshots",
                "SQL workbench for PostgreSQL, MySQL, and MariaDB",
                "MongoDB document and user workflows",
                "Redis key browser and command console",
                "Table browser and CSV tools where supported",
                "Database roles and grants where supported",
                "Engine-specific server health and metrics",
                "Audit history and notifications",
                "Light & dark themes",
              ].map((t) => (
                <div key={t} className="flex items-start gap-2 text-[12px] text-muted">
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                  {t}
                </div>
              ))}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {PLANS.map((p, i) => (
              <Reveal key={p.name} delay={i * 80}>
                <MagicCard
                  gradientFrom={accentHex}
                  gradientTo="#5a9e7a"
                  gradientColor={accentHex + "1f"}
                  gradientOpacity={p.featured ? 0.5 : 0.25}
                  className={p.featured ? "h-full bg-accent-dim" : "h-full"}
                >
                <div className="h-full p-5">
                  <div className="flex items-center justify-between">
                    <div className="text-[12px] font-medium uppercase tracking-wider text-muted">{p.name}</div>
                    {p.featured && (
                      <span className="rounded bg-accent px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider text-accent-foreground">
                        Trial
                      </span>
                    )}
                  </div>
                  <div className="mt-2 text-2xl font-semibold tracking-tight">{p.price}</div>
                  <div className="mt-0.5 text-[11.5px] text-faint">{p.tagline}</div>
                  <ul className="mt-4 space-y-2 text-[12.5px] text-muted">
                    {p.items.map((it) => (
                      <li key={it} className="flex items-start gap-2">
                        <Zap className="mt-0.5 h-3 w-3 shrink-0 text-accent" />
                        {it}
                      </li>
                    ))}
                  </ul>
                  {p.name === "Enterprise" ? (
                    <div className="mt-5 rounded-md border border-border2 py-1.5 text-center text-[12px] text-muted">
                      Custom plan
                    </div>
                  ) : (
                    <Link
                      {...cta}
                      className={
                        "mt-5 block rounded-md py-1.5 text-center text-[12px] font-medium transition-colors " +
                        (p.featured
                          ? "bg-accent text-accent-foreground hover:opacity-90"
                          : "border border-border2 text-muted hover:border-faint hover:text-text")
                      }
                    >
                      Get started
                    </Link>
                  )}
                </div>
                </MagicCard>
              </Reveal>
            ))}
          </div>
        </div>
      </section>
      )}

      {/* final CTA */}
      <section className="border-t border-border">
        <div className="relative mx-auto max-w-6xl px-6 py-24">
          <Reveal>
            <MagicCard
              gradientFrom={accentHex}
              gradientTo="#5a9e7a"
              gradientColor={accentHex + "33"}
              gradientOpacity={0.6}
              className="relative overflow-hidden rounded-2xl bg-surface/40"
            >
            <div className="relative px-6 py-16 text-center md:py-20">
              <div className="dot-grid pointer-events-none absolute inset-0" />
              <div className="pointer-events-none absolute -top-20 left-1/2 h-72 w-[42rem] -translate-x-1/2 rounded-full bg-accent/20 blur-3xl" />
              <div className="pointer-events-none absolute -bottom-28 left-1/4 h-56 w-72 rounded-full bg-accent/10 blur-3xl" />
              <div className="pointer-events-none absolute -bottom-28 right-1/4 h-56 w-72 rounded-full bg-accent/10 blur-3xl" />
              <div className="relative">
                <div className="mx-auto mb-6 flex h-14 w-14 items-center justify-center rounded-2xl border border-border bg-bg shadow-lg">
                  <img src="/logo.png" alt="" className="h-8 w-8 object-contain" />
                </div>
                <div className="mb-3 font-mono text-[11px] uppercase tracking-[0.2em] text-accent">
                  Ready when you are
                </div>
                <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">
                  Your databases stay yours. Their workflows get one home.
                </h2>
                <p className="mx-auto mt-3 max-w-md text-[14px] leading-relaxed text-muted">
                  Connect one of five supported engines and use its database workflows from one place.
                </p>
                <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                  <ShimmerButton
                    onClick={() => navigate(cta)}
                    shimmerColor="#ffffff"
                    background={accentHex}
                    borderRadius="10px"
                    className="gap-1.5 px-6 py-3 text-[14px] font-medium text-accent-foreground"
                  >
                    {ctaLabel} <ArrowRight className="h-4 w-4" />
                  </ShimmerButton>
                  <a
                    href="#features"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-bg px-5 py-3 text-[14px] text-muted transition-colors hover:border-border2 hover:text-text"
                  >
                    Explore features
                  </a>
                </div>
                <div className="mt-8 flex items-center justify-center gap-5 font-mono text-[10.5px] text-faint">
                  <span>{isCommunity() ? "community edition" : "no card required"}</span>
                  <span className="h-px w-4 bg-border2" />
                  <span>self-hosted</span>
                  {!isCommunity() && (
                    <>
                      <span className="h-px w-4 bg-border2" />
                      <span>14-day trial</span>
                    </>
                  )}
                </div>
              </div>
            </div>
            </MagicCard>
          </Reveal>
        </div>
      </section>

      {/* about */}
      <section className="border-t border-border">
        <div className="mx-auto max-w-6xl px-6 py-14">
          <Reveal>
            <div className="flex flex-col items-center gap-4 text-center">
              <div className="font-mono text-[10px] uppercase tracking-[0.25em] text-faint">
                Crafted & maintained by
              </div>
              <span className="text-[17px] font-semibold tracking-tight">Rimora Studio</span>
              <p className="max-w-md text-[12.5px] leading-relaxed text-muted">
                An independent studio building developer tools that respect your time. NagaDB is our take on
                database infrastructure: powerful, self-hosted, and free of terminal ceremonies.
              </p>
            </div>
          </Reveal>
        </div>
      </section>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-6">
          <div className="flex items-center gap-2">
            <img src="/logo.png" alt="" className="h-4 w-4 object-contain" />
            <span className="text-[12px] font-medium">NagaDB</span>
            <span className="font-mono text-[11px] text-faint">PostgreSQL · MySQL · MariaDB · MongoDB · Redis</span>
            <span className="font-mono text-[11px] text-faint">by Rimora Studio</span>
          </div>
          <nav className="flex items-center gap-5 text-[12px] text-muted">
            <a href="#features" className="transition-colors hover:text-text">Features</a>
            <a href="#api" className="transition-colors hover:text-text">How it works</a>
            {!isCommunity() && <a href="#pricing" className="transition-colors hover:text-text">Pricing</a>}
            <Link to="/login" className="transition-colors hover:text-text">Sign in</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
