<p align="center">
  <img src="apps/web/public/logo.png" alt="NagaDB" width="120" />
</p>

<h1 align="center">NagaDB</h1>

<p align="center">
  A multi-tenant control plane for your databases. Register servers, provision isolated<br/>
  databases, branch, import, monitor, and operate — from one dashboard or one API.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/stack-NestJS%20%2B%20React-informational" />
  <img src="https://img.shields.io/badge/orm-Drizzle-blue" />
  <img src="https://img.shields.io/badge/engines-PostgreSQL%20%C2%B7%20MySQL%20%C2%B7%20MariaDB-336791" />
  <img src="https://img.shields.io/badge/license-proprietary-lightgrey" />
</p>

---

## What is NagaDB?

NagaDB is a database operations layer that sits in front of your database servers. It
does not host databases itself — you register existing PostgreSQL, MySQL, or MariaDB
servers, and NagaDB handles provisioning, access control, branching, imports,
monitoring, and lifecycle management on top of them. Everything is multi-tenant:
resources are scoped to an organization with role-based access control and per-plan
limits.

Think of it as a self-hostable Neon-style control plane, minus the hosting.

## Supported engines

| Engine | Status | Databases | Roles | Tables | Extensions | Activity | Imports |
|---|---|---|---|---|---|---|---|
| PostgreSQL | ✅ Supported | ✓ | ✓ | ✓ | ✓ | ✓ | `pg_dump` |
| MySQL | ✅ Supported | ✓ | ✓ | ✓ | — | ✓ | `mysqldump` |
| MariaDB | ✅ Supported | ✓ | ✓ | ✓ | — | ✓ | `mysqldump` |
| MongoDB | ⏳ Planned | ✓ | ✓ | ✓ | — | ✓ | `mongodump` |
| Redis / Valkey | ⏳ Planned | ✓ | ✓ | — | — | ✓ | — |
| Cassandra / ScyllaDB | ⏳ Planned | keyspaces | roles | ✓ | — | ✓ | `cqlsh COPY` |
| ClickHouse | ⏳ Planned | ✓ | ✓ | ✓ | — | ✓ | `clickhouse-client` |
| CockroachDB / Yugabyte | 🔌 Wire-compatible | Uses the PostgreSQL adapter over the PG wire protocol | | | | | |

Capabilities are declared per engine in `packages/shared/src/engines.ts`; the API
returns `FEATURE_GATED` for anything an adapter doesn't implement yet. New engines
land as a single file in `apps/api/src/engine/` implementing the adapter surface
(`serverInfo`, `serverStats`, `dbStats`, provision/roles/tables/ops).

## Features

### Servers
- Register any reachable PostgreSQL, MySQL, or MariaDB server (connection string or fields, SSL modes)
- Live fleet health: status probes, version, uptime, connection utilization
- Live charts — connections, commits/s, CPU, memory (agentless, via `pg_stat_*`)
- 7-day activity heatmap (day × hour) sampled every minute
- System catalog browsing: roles, orphaned roles, settings, extensions

### Databases
- One-click provisioning — dedicated physical database + role per managed database
- Physical branching: full copy (`CREATE DATABASE … TEMPLATE`), schema-only, or blank
- Reset a branch from its parent, hierarchical branch tree
- Table browser with server-side pagination, sorting, filtering
- Spreadsheet-style data editing with pending edits, null/blank handling, FK pickers
- Schema management (create, drop, owner)
- SQL editor with history, saved queries, and multi-statement support
- Per-database activity metrics — connections, commits/s, peak-hour histogram
- Managed database users (read / read-write / all) with credential rotation
- Data operations: clear data (truncate), wipe schema, rename, deprovision —
  all behind type-to-confirm gates

### Imports
- `pg_dump`/`pg_restore` and `mysqldump` pipelines against external sources, resumable job tracking
- File uploads (CSV/JSON/custom dump) into a target database
- Per-plan concurrency limits, target-emptiness checks, credential scrubbing

### Platform
- Organizations, members, and roles: `owner`, `admin`, `member`, `viewer`, `billing`
- API keys (`ndb_…`) with fine-grained scopes, including per-resource grants
  (`databases:read@db:mykey`, `servers:write@server:<id>`)
- Plan limits (servers, databases, seats, API keys, imports, audit retention)
- Audit log with plan-aware retention and daily janitor for sessions/history
- Admin console for fleet-wide operations
- Dark/light themes, dense dev-tool UI, keyboard-friendly tables

## Architecture

```
┌─────────────┐      ┌──────────────────────────────────────┐      ┌────────────────┐
│   apps/web  │─────▶│               apps/api               │─────▶│ Managed        │
│ React 19    │ /v1  │  NestJS 11 · AuthGuard · Drizzle     │  SQL │ database       │
│ TanStack    │      │                                      │      │ servers        │
└─────────────┘      │  Registry (SQLite via libsql):       │      │ PG · MySQL ·   │
                     │  orgs, users, api_clients, servers,  │      │ MariaDB        │
                     │  databases, db_metrics, audit_logs…  │      └────────────────┘
                     └──────────────────────────────────────┘
```

- **Registry** — SQLite (libsql) via Drizzle ORM; bootstrap DDL in `registry/db.ts`,
  drizzle-kit for real migrations. Swappable to Postgres via dialect change.
- **Engine** — `apps/api/src/engine/` holds one adapter per engine
  (`postgres.ts`, `mysql.ts` covering MySQL + MariaDB). `engineFor()` dispatches by
  `server.engine` and throws `FEATURE_GATED` for unimplemented engines. Engine
  metadata/capabilities live in `packages/shared/src/engines.ts`.
- **Auth** — global guard with two caller types: session bearer tokens (users) and
  API keys. `Caller = { orgId, scopes }`; `@RequireScope()` + `scopeAllows` enforce
  global and resource-scoped permissions. Secrets are AES-256-GCM encrypted at rest.
- **Metrics** — in-proc sampler (60s server stats, 5min per-db stats) writing to
  `server_metrics`/`db_metrics` with 7-day retention; powers live charts and heatmaps.
- **Plans** — `PlanService.assertCan()` throws `PLAN_LIMIT` (402) at mutation time.

## Getting started

### Prerequisites

- Node 20+, pnpm 10+
- A PostgreSQL or MySQL/MariaDB server to register (Docker dev profile provided)

### Development

```bash
cp .env.example .env          # set NAGADB_SECRET_KEY (64 hex chars)
pnpm install
pnpm --filter @nagadb/shared build
pnpm dev
```

- API → http://localhost:4100
- Web → http://localhost:4101 (proxies `/v1`)

Local Postgres for testing:

```bash
docker compose --profile dev up postgres
# or the bundled local instance helpers:
pnpm db:start   # uses $env:LOCALAPPDATA/pgdata-nagadb
```

On first boot an admin key is generated and printed once unless
`NAGADB_ADMIN_KEY` is set. Sign up at `/login` to create your first org.

### Production

```bash
docker compose up -d   # single image serving API + built web app
```

## Configuration

| Variable | Description |
|---|---|
| `PORT` | API port (default `4100`) |
| `NAGADB_SECRET_KEY` | **Required.** 64-char hex, AES-256-GCM key for stored credentials |
| `SESSION_SECRET` | Session signing secret |
| `SQLITE_PATH` | Registry DB path (default `./data/nagadb.db`) |
| `NAGADB_ADMIN_KEY` | Optional bootstrap admin API key |
| `IMPORT_CONCURRENCY` | Max parallel import jobs |
| `LOG_LEVEL` | `debug` \| `info` \| `warn` \| `error` |

## API

All routes are under `/v1`, authenticated by `Authorization: Bearer <session>` or
`x-api-key: ndb_…`. Errors are `{ error, code }` JSON.

| Group | Examples |
|---|---|
| Auth | `POST /auth/login`, `POST /auth/orgs`, `POST /auth/switch` |
| Servers | `GET/POST /servers`, `POST /:id/test`, `GET /:id/metrics`, `GET /:id/metrics/heatmap` |
| Databases | `POST /databases`, `POST /:key/rotate`, `POST /:key/clear`, `POST /:key/branches`, `GET /:key/metrics` |
| Tables/data | `GET /servers/:id/databases/:db/tables`, `PATCH …/rows`, `POST /servers/:id/query` |
| Imports | `POST /imports`, `GET /imports`, `POST /:id/cancel` |
| Org | `GET /org`, `GET/POST /users`, `GET/POST /apiclients`, `GET /audit-logs` |
| Ops | `GET /servers/:id/ops`, `POST /servers/:id/ops/:op` (safe = `databases:read`, dangerous = `databases:write`) |

### Quick example

```bash
# register a server
curl -X POST http://localhost:4100/v1/servers \
  -H "x-api-key: $NAGADB_KEY" -H "content-type: application/json" \
  -d '{"name":"prod-pg","engine":"postgres","connString":"postgres://admin:pw@db.internal:5432/postgres?sslmode=require"}'

# provision an isolated database + role
curl -X POST http://localhost:4100/v1/databases \
  -H "x-api-key: $NAGADB_KEY" -H "content-type: application/json" \
  -d '{"key":"billing","serverId":"<server-id>"}'
# → { "key": "billing", "database": "ndb_billing", "user": "ndb_billing", "password": "…" }

# branch it
curl -X POST http://localhost:4100/v1/databases/billing/branches \
  -H "x-api-key: $NAGADB_KEY" -H "content-type: application/json" \
  -d '{"key":"billing-dev","mode":"full"}'
```

## Tech stack

| Layer | Tech |
|---|---|
| API | NestJS 11, Drizzle ORM, libsql/SQLite registry, `pg`/`mysql2` drivers |
| Web | React 19, Vite, TanStack Router + Query, Tailwind v4, Radix/shadcn primitives, lucide |
| Shared | zod, scope checker, plan limits, engine metadata |
| Jobs | `pg_dump`/`pg_restore`/`mysqldump` subprocess runner, in-proc metrics sampler + janitor |
| Ops | Docker single-image deploy, docker-compose dev profile |

## Docs

- [`NagaDB - Control Plane/spec.md`](./NagaDB%20-%20Control%20Plane/spec.md) — product & API specification
- [`NagaDB - Control Plane/product.md`](./NagaDB%20-%20Control%20Plane/product.md) — product positioning
- [`FEATURES.md`](./FEATURES.md) — feature checklist
- [`AGENTS.md`](./AGENTS.md) — architecture invariants for contributors/agents

## Project layout

```
apps/
  api/            NestJS control-plane API + engine adapters + registry
  web/            React/Vite dashboard (TanStack Router/Query, Tailwind v4)
packages/
  shared/         zod schemas, scopes, PLAN_LIMITS, engine metadata, ApiError
```

## Security model

- Admin passwords, DB user passwords, and API keys are encrypted (AES-256-GCM) or hashed
  (scrypt for passwords, SHA-256 for API keys) — never returned or logged.
- Credential reveal/rotate requires the dedicated `secrets:read` scope.
- All identifiers are validated and quoted; all values are parameterized.
- Destructive actions require type-to-confirm in the UI and are audited.
- `pg_`/`nagadb_`-prefixed database keys are refused; servers can't be deleted while
  non-deprovisioned databases remain.

## Roadmap

- Stripe billing (checkout/portal/webhooks — orgs already carry `stripe_*` columns)
- Backups & scheduled jobs
- Drizzle migrations + Postgres registry dialect
- Email/invite flow, SSO (OIDC on business+), webhooks
- MongoDB, Redis/Valkey, Cassandra/ScyllaDB, ClickHouse adapters (single-file per engine)
- Vitest + Testcontainers suite

## License

Proprietary — closed source. © Rimora Studio.
