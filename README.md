<p align="center">
  <img src="apps/web/public/logo.png" alt="NagaDB" width="120" />
</p>

<h1 align="center">NagaDB</h1>

<p align="center">
  A multi-tenant control plane for PostgreSQL, MySQL, MariaDB, MongoDB, and Redis. Register servers,<br/>
  manage relational databases, explore documents and keyspaces, and operate from one dashboard or API.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/stack-NestJS%20%2B%20React-informational" />
  <img src="https://img.shields.io/badge/orm-Drizzle-blue" />
  <img src="https://img.shields.io/badge/supported%20engines-PostgreSQL%20%C2%B7%20MySQL%20%C2%B7%20MariaDB%20%C2%B7%20MongoDB%20%C2%B7%20Redis-336791" />
  <img src="https://img.shields.io/badge/editions-cloud%20%C2%B7%20community-3ddc84" />
  <img src="https://img.shields.io/badge/license-BSL%201.1-lightgrey" />
</p>

---

## What is NagaDB?

NagaDB is a database operations layer that sits in front of your database servers. It
does not host databases itself — you register existing PostgreSQL, MySQL, MariaDB,
MongoDB, or Redis servers (or let it provision a supported SQL server over SSH). NagaDB handles
SQL database lifecycle and operations, and provides native MongoDB document and Redis
keyspace workflows. Everything is multi-tenant: resources are scoped to an organization
with role-based access control and per-plan limits.

Think of it as a self-hostable Neon-style control plane, minus the hosting.

### Main capabilities

- **One control plane for teams:** multi-organization workspaces, roles, teams, resource-scoped permissions, and API keys.
- **Fleet operations:** register PostgreSQL, MySQL, MariaDB, and MongoDB servers; test connections; monitor supported server health and capacity.
- **Database lifecycle:** provision isolated SQL databases and managed users, clone/branch databases, edit SQL data and schemas, and safely deprovision.
- **MongoDB documents:** provision or adopt databases, manage database-scoped users, browse/branch collections, and edit Extended JSON documents.
- **Redis keyspaces:** register logical DB indexes, browse keys and bounded values, edit strings while preserving TTL, and run scoped Redis commands.
- **Query and transfer tools:** SQL workbench, saved queries, explain plans, exports, imports, backups, and scheduled maintenance.
- **Governance:** audit history, notifications, plan limits, and platform administration; cloud billing or self-hosted community mode.

MongoDB provisioning, database-scoped users, and full logical-copy branches are
supported; dump imports remain gated. Redis resources map to logical DB indexes and do
not create or delete Redis databases or flush keys. See [Supported engines](#supported-engines).

Runs in two editions:

- **Cloud** — full SaaS mode: plans, limits, KHQR billing, trials.
- **Community** (`NAGADB_EDITION=community`) — self-hosted mode: same multi-org
  platform, billing/plan enforcement disabled, first registered user becomes the
  platform admin.

## Supported engines

| Engine | Status | Databases | Roles | Tables / data | Extensions | Activity | Imports |
|---|---|---|---|---|---|---|---|
| PostgreSQL | ✅ Supported | ✓ | ✓ | Tables, schema, and SQL | ✓ | ✓ | `pg_dump` / `pg_restore` |
| MySQL | ✅ Supported | ✓ | ✓ | Tables and SQL | — | ✓ | Not wired |
| MariaDB | ✅ Supported | ✓ | ✓ | Tables and SQL | — | ✓ | Not wired |
| MongoDB | ✅ Document workflows | Provision + adopt | Database-scoped users | Collections, indexes, branches, Extended JSON CRUD | — | Server stats | Not available |
| Redis | ✅ Key-value workflows | Logical DB registration/adoption | — | Key scan, bounded preview, scoped command console | — | Server metrics | Not available |

MongoDB has a native document explorer with paginated reads, exact-match JSON filters,
and Extended JSON insert/edit/delete. Writes require database-level `databases:write`
scope and are blocked in server read-only mode; document `_id` values are immutable.
Provisioning creates a MongoDB database, initial collection, and managed database-scoped
user; adopted databases remain unchanged until an explicit user setup. MongoDB imports
remain gated. Redis has a
native logical-DB catalog, cursor-paginated two-column key/value browser with bounded
previews and inline string editing, and full command console. Logical DBs share the server and credentials; they are not security
boundaries, and unregistering them never flushes keys. Mutating commands require write
scope; server-wide commands require server scope; destructive commands require confirmation.
Redis logical DB registration does not create/delete server-side databases. ACL management,
backups, and imports are not implemented.

Capabilities are declared per engine in `packages/shared/src/engines.ts`; the API
returns `FEATURE_GATED` for anything an adapter doesn't implement yet. Engine adapters
live in `apps/api/src/engine/`; each engine exposes only operations with native
semantics (MongoDB's document endpoints are separate from the SQL table/query UI).

## Features

### Servers
- Register reachable PostgreSQL, MySQL, MariaDB, or MongoDB servers (connection string or fields, engine-appropriate TLS settings)
- Live fleet health: status probes, version, uptime, connection utilization
- Live charts — connections, commits/s, CPU, memory (agentless, via `pg_stat_*`)
- 7-day activity heatmap (day × hour) sampled every minute
- System catalog browsing: roles, orphaned roles, settings, extensions
- Read-only mode and environment tags (`dev`/`staging`/`prod`)
- Managed database users/roles per server, distinct from platform users

### SSH hosts & provisioning
- Register SSH hosts (password or private-key auth, encrypted at rest)
- Connection test, host metrics (`/proc`-based CPU/memory/disk)
- One-click Docker-based Postgres provisioning — detects/installs Docker, launches a
  container, waits on `pg_isready`, auto-registers the server in NagaDB
- Reuse mode: rotate credentials and re-register an existing server

### Databases
- One-click provisioning — dedicated physical database + role per managed database
- Physical branching: full copy (`CREATE DATABASE … TEMPLATE`), schema-only, or blank
- Reset a branch from its parent, hierarchical branch tree
- Table browser with server-side pagination, sorting, filtering
- Spreadsheet-style data editing with pending edits, null/blank handling, FK pickers
- Table designer: create/alter tables, add/drop columns
- Schema management (create, drop, owner) and objects browser
  (views, materialized views, functions, triggers, sequences, DDL viewer)
- Per-database activity metrics — connections, commits/s, peak-hour histogram
- Managed database users (read / read-write / all) with credential rotation
- Per-table grants for fine-grained access
- Data operations: clear data (truncate), wipe schema, rename, deprovision —
  all behind type-to-confirm gates

### MongoDB document explorer
- Register a MongoDB server; provision a database with an initial collection and managed user, or adopt an existing database without changing data or users
- Browse collections and paginated documents in a MongoDB-native view, separate from the SQL table/query UI
- Filter with exact-match JSON (Mongo query operators are rejected)
- Insert, edit, and delete Extended JSON documents; `_id` is immutable
- Create, update, rotate, and remove database-scoped MongoDB users; branch ordinary collections/documents/indexes as a full logical copy
- Database write scopes and server read-only mode are enforced by the API as well as the UI
- MongoDB dump imports are not available yet

### Redis keyspace operations
- Register an empty logical DB index or adopt a populated index; unregistering never removes keys
- Browse keys with cursor-based SCAN and bounded previews, create strings, edit strings while preserving TTL, and rename keys
- Run one Redis command per console submission; database mutations require database write scope, server-wide commands require server scope, and destructive commands require confirmation
- Redis ACL management, database flush/deletion workflows, backups, and imports are not available

### SQL workbench
- Query tabs with schema-aware autocomplete and formatting
- Saved queries and per-database history (deduplicated, persisted)
- EXPLAIN plan viewer (tree rendering)
- Result export: CSV, JSON, INSERT statements
- JSON cell editing with validation

### Imports & backups
- `pg_dump`/`pg_restore` and `mysqldump` pipelines against external sources, resumable job tracking
- File uploads (CSV/JSON/custom dump) into a target database
- Per-plan concurrency limits, target-emptiness checks, credential scrubbing
- On-demand backups with live job logs
- Scheduled maintenance jobs (vacuum/analyze) and backup schedules

### Platform
- Organizations, members, teams, and roles: `owner`, `admin`, `member`, `viewer`, `billing`; team scopes are additive across team membership

| Role | Access preset |
|---|---|
| `owner` | Full organization access, role administration, custom-scope delegation |
| `admin` | Workspace operations and member management; no billing writes or privileged scope delegation |
| `member` | Can register servers; receives no resource access unless granted |
| `viewer` | Read-only access to servers, databases, and imports |
| `billing` | Billing and audit access |

Server-level read grants cascade as read access to every database on that server. Server-level write grants include read/write access to those databases. Database-level grants apply only to the selected database. Role assignments and custom grants cannot exceed the grantor's effective permissions.

- API keys (`ndb_…`) with fine-grained scopes, including per-resource grants
  (`databases:read@db:mykey`, `servers:write@server:<id>`)
- Plan limits (servers, databases, seats, API keys, imports, audit retention)
- Audit log with plan-aware retention and daily janitor for sessions/history
- Notifications (in-app bell + browser notifications), broadcast announcements
- HMAC-signed webhooks per org
- Scoped API keys, credential rotation, HMAC-signed outbound webhooks
- Dark/light themes, dense dev-tool UI, keyboard-friendly tables

### Billing (cloud edition)
- Plans: `free` / `team` / `business` / `enterprise` with per-plan limits
- 14-day Business trial for new orgs — effective plan computed live, no destructive downgrades
- Self-serve upgrades via **Bakong KHQR** checkout (dynamic QR, bounded auto-verification
  poller, manual check button, admin confirm fallback)
- Downgrades and lateral plan changes without payment
- Manual payment ledger for operators (ABA/Wing/Bakong/cash/comp), USD + KHR
- Admin-editable plan limits (per-plan overrides stored in the registry)

### Platform admin (`/admin`)
Standalone section with its own sidebar — visible only to `is_admin` users:

- **Overview** — instance stats, quick links, status, recent audit feed, system health
- **Organizations** — list + detail page (members, servers, databases, usage, payments);
  rename, change plan, extend/clear trial, record payment, "sell a plan" (atomic
  plan + payment)
- **Users** — disable/enable (sessions die instantly), grant/revoke admin
  (self and last-admin guarded), reset password, revoke sessions
- **Servers / Databases** — fleet-wide lists across all orgs
- **Billing** — org table (plan, paid-until, trial), payment CRUD, plan distribution
- **Plans** — live plan-limits editor (per-plan overrides, reset to defaults)
- **Audit** — platform-wide log with search + pagination
- **System** — uptime, memory, registry size, version, table counts
- **Settings** — registration open/close, default plan, maintenance mode + message,
  broadcast announcements

Admin bootstrap: `NAGADB_ADMIN_EMAIL` + `NAGADB_ADMIN_PASSWORD` creates the admin on
first boot; in community edition the first registered user becomes admin.

**Maintenance mode** — when enabled, every non-admin request returns `503 MAINTENANCE`
and dashboard pages render a full maintenance screen. Public routes (`/v1/meta`,
login) stay up; admins keep full access.

## Architecture

```
┌─────────────┐      ┌──────────────────────────────────────┐      ┌────────────────┐
│   apps/web  │─────▶│               apps/api               │─────▶│ Managed        │
│ React 19    │ /v1  │  NestJS 11 · AuthGuard · Drizzle     │ SQL/ │ database       │
│ TanStack    │      │                                      │      │ servers        │
└─────────────┘      │  Registry (SQLite via libsql):       │      │ PG · MySQL ·   │
                     │  orgs, users, api_clients, servers,  │      │ MariaDB · Mongo│
                     │  databases, payments, audit_logs…    │      └────────────────┘
                     └──────────────────────────────────────┘
```

- **Registry** — SQLite (libsql) via Drizzle ORM; bootstrap DDL in `registry/db.ts`,
  drizzle-kit for real migrations. Swappable to Postgres via dialect change.
- **Engine** — `apps/api/src/engine/` holds adapters for PostgreSQL, MySQL/MariaDB,
  MongoDB, and Redis. `engineFor()` dispatches by `server.engine`; unsupported operations
  return `FEATURE_GATED`. Engine metadata/capabilities live in
  `packages/shared/src/engines.ts`.
- **Auth** — global guard with two caller types: session bearer tokens (users) and
  API keys. `Caller = { orgId, role, scopes, isAdmin }`; `@RequireScope()` +
  `scopeAllows` enforce global and resource-scoped permissions. Platform admin
  (`users.is_admin`) is a separate instance-level flag; API keys are never admin.
  Secrets are AES-256-GCM encrypted at rest.
- **Metrics** — in-proc sampler (60s server stats, 5min per-db stats) writing to
  `server_metrics`/`db_metrics` with 7-day retention; powers live charts and heatmaps.
- **Plans** — `PlanService.assertCan()` throws `PLAN_LIMIT` (402) at mutation time.
  `planLimits()` merges admin overrides over shared defaults.
- **Billing** — KHQR checkout via `bakong-khqr` (NBC SDK); payments table tracks
  pending/paid/expired; a 60s poller verifies pending QRs against the Bakong check
  API (quota-aware — skips ticks with >5 pending).
- **Maintenance gate** — `maintenance_mode` setting blocks non-admin callers with
  `503 MAINTENANCE` inside the global guard.

## Getting started

### Prerequisites

- Node 20+, pnpm 10+
- A PostgreSQL, MySQL/MariaDB, MongoDB, or Redis server to register (seeded Docker showcase/dev services provided)

### Development

```bash
cp .env.example .env          # set NAGADB_SECRET_KEY (64 hex chars)
pnpm install
pnpm --filter @nagadb/shared build
pnpm dev
```

- API → http://localhost:4100
- Web → http://localhost:4101 (proxies `/v1`)

The local development and Docker showcase flows share the same seeded PostgreSQL and
MongoDB containers. For local development, start those containers and register them
with the local API:

```powershell
.\showcase\start-dev.ps1
pnpm dev
.\showcase\register.ps1 -BaseUrl http://127.0.0.1:4100 -Network Host
```

If the API is already running when `start-dev.ps1` is called, it performs registration
automatically. For the full Docker showcase, use ` .\showcase\start.ps1`; both modes
use the same MongoDB seed and registration script. See
[`showcase/README.md`](./showcase/README.md). The standalone local Postgres helper is
also available with `pnpm db:start`.

On first boot an admin key is generated and printed once unless
`NAGADB_ADMIN_KEY` is set. Sign up at `/login` to create your first org.

### Self-hosted (community edition)

```bash
NAGADB_EDITION=community docker compose up -d
```

Sign up at `/login` — the first user becomes the platform admin and gets `/admin`.
Billing pages hide; plan limits are not enforced.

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
| `NAGADB_ADMIN_EMAIL` / `NAGADB_ADMIN_PASSWORD` | Bootstrap a platform admin user on first boot |
| `NAGADB_EDITION` | `cloud` (default) or `community` |
| `IMPORT_CONCURRENCY` | Max parallel import jobs |
| `BAKONG_ACCOUNT_ID` | Bakong receiving account (`name@bank`, e.g. `nagadb@abab`) — enables KHQR checkout |
| `BAKONG_MERCHANT_NAME` | Name shown on the KHQR (default `NAGADB`) |
| `BAKONG_ACCOUNT_TYPE` | `individual` (default) or `merchant` |
| `BAKONG_TOKEN` | Bakong developer API token — enables automatic payment verification |
| `LOG_LEVEL` | `debug` \| `info` \| `warn` \| `error` |

## API

All routes are under `/v1`, authenticated by `Authorization: Bearer <session>` or
`x-api-key: ndb_…`. Errors are `{ error, code }` JSON.

| Group | Examples |
|---|---|
| Auth | `POST /auth/login`, `POST /auth/orgs`, `POST /auth/switch`, `GET /auth/me` |
| Meta | `GET /meta` (edition, maintenance status) |
| Servers | `GET/POST /servers`, `POST /:id/test`, `GET /:id/metrics`, `GET /:id/metrics/heatmap` |
| SSH hosts | `GET/POST /hosts`, `POST /:id/test`, `GET /:id/metrics`, `POST /:id/provision` |
| Databases | `POST /databases`, `POST /:key/rotate`, `POST /:key/clear`, `POST /:key/branches`, `GET /:key/metrics` |
| Tables/data | `GET /servers/:id/databases/:db/tables`, `PATCH …/rows`, `POST /servers/:id/query`, `POST …/explain` |
| Objects | `GET /servers/:id/databases/:db/objects` (views/functions/triggers/sequences) |
| Imports | `POST /imports`, `GET /imports`, `POST /:id/cancel` |
| Backups/jobs | `POST /servers/:id/databases/:db/backups`, `GET/POST …/jobs` |
| Billing | `GET /billing`, `POST /billing/checkout`, `POST /billing/checkout/:id/check`, `POST /billing/change-plan` |
| Org | `GET /org`, `GET/POST /users`, `GET/POST /apiclients`, `GET /audit-logs` |
| Admin | `GET /admin/overview|orgs|users|servers|databases|billing|audit|system|plans`, `PATCH /admin/orgs/:id`, `POST /admin/orgs/:id/subscribe`, `POST /admin/broadcast`, `PATCH /admin/settings` |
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
| API | NestJS 11, Drizzle ORM, libsql/SQLite registry, `pg`/`mysql2`/`mongodb`/`redis` drivers, `bakong-khqr` |
| Web | React 19, Vite, TanStack Router + Query, Tailwind v4, Radix/shadcn primitives, lucide |
| Shared | zod, scope checker, plan limits, engine metadata |
| Jobs | PostgreSQL `pg_dump`/`pg_restore` subprocess runner, in-proc metrics sampler + janitor |
| Ops | Docker single-image deploy, docker-compose dev profile, SSH provisioning via `ssh2` |

## Docs

- [`NagaDB - Control Plane/spec.md`](./NagaDB%20-%20Control%20Plane/spec.md) — product & API specification
- [`NagaDB - Control Plane/product.md`](./NagaDB%20-%20Control%20Plane/product.md) — product positioning
- [`FEATURES.md`](./FEATURES.md) — feature checklist
- [`AGENTS.md`](./AGENTS.md) — architecture invariants for contributors/agents
- [`docs/adapters/README.md`](./docs/adapters/README.md) — adapter support matrix and engine-specific guides
- [`DESIGN.md`](./DESIGN.md) — UI design system and engine-native page conventions
- [`showcase/README.md`](./showcase/README.md) — shared local-development and showcase database flow

## Project layout

```
apps/
  api/            NestJS control-plane API + engine adapters + registry
  web/            React/Vite dashboard (TanStack Router/Query, Tailwind v4)
packages/
  shared/         zod schemas, scopes, PLAN_LIMITS, engine metadata, ApiError
```

## Security model

- Admin passwords, DB user passwords, SSH keys, and API keys are encrypted
  (AES-256-GCM) or hashed (scrypt for passwords, SHA-256 for API keys) — never
  returned or logged.
- Credential reveal/rotate requires the dedicated `secrets:read` scope.
- All identifiers are validated and quoted; all values are parameterized.
- Destructive actions require type-to-confirm in the UI and are audited.
- `pg_`/`nagadb_`-prefixed database keys are refused; servers can't be deleted while
  non-deprovisioned databases remain.
- Admin routes are guarded twice: route-level redirect + `requireAdmin` on every
  endpoint. API keys can never be admin.
- Disabled users are rejected at login and session resolution. Password resets revoke active sessions.
- Organization roles are permission presets. `owner` is full access; `admin` lacks billing writes and privileged role/scope delegation. Dedicated `users:roles`, `users:admin`, `users:scopes`, and `users:credentials` permissions guard sensitive member operations.
- Role and API-key grants are constrained to permissions held by the grantor. Resource-filtered scopes cannot grant global permissions, and wildcard grants must be exact.
- Owner removal or disable is rejected if it would leave the organization without an active owner.
- KHQR checkout is org-scoped and idempotent; the Bakong verifier never trusts a client-supplied "paid" claim.

## Roadmap

- ACLEDA / Wing merchant-gateway adapters for the billing pipeline (KHQR flow already built)
- Offsite backup offload + retention pruning and restore-to-new-database
- Drizzle migrations + Postgres registry dialect
- Email/invite flow, SSO (OIDC on business+), org webhooks GA
- MongoDB dump imports; Redis ACL management, backups, and imports
- Cassandra/ScyllaDB and ClickHouse engine research and adapter design
- Vitest + Testcontainers suite
## License

Source-available under the **Business Source License 1.1** (see `LICENSE`).

- **Free to self-host** — run `NAGADB_EDITION=community` for your own org's
  databases, modify it, contribute back.
- **Not allowed**: offering NagaDB to third parties as a hosted/managed
  service without a commercial license.
- Converts to **Apache 2.0** four years after each release.

The NagaDB name and logo are trademarks of Rimora Studio — the license
covers the code, not the brand.
