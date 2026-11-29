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
MongoDB, or Redis servers (or let it provision PostgreSQL over SSH). NagaDB handles
SQL database lifecycle and operations, and provides native MongoDB document and Redis
keyspace workflows. Everything is multi-tenant: resources are scoped to an organization
with role-based access control; cloud organizations also have plan limits.

Run it as a self-hosted control plane or use the cloud edition. Your registered database servers remain yours to operate.

### Main capabilities

- **One control plane for teams:** multi-organization workspaces, roles, teams, resource-scoped permissions, and API keys.
- **Fleet operations:** register PostgreSQL, MySQL, MariaDB, MongoDB, and Redis servers; test connections; view engine-specific health and capacity.
- **Database lifecycle:** provision or adopt supported resources, manage SQL databases and users, and create engine-specific branches where available.
- **MongoDB documents:** provision or adopt databases, manage database-scoped users, browse/branch collections, and edit Extended JSON documents.
- **Redis keyspaces:** register logical DB indexes, browse keys and bounded values, edit strings while preserving TTL, and run scoped Redis commands.
- **Query and transfer tools:** SQL workbench, saved queries, explain plans, exports, PostgreSQL imports and backups, and supported scheduled maintenance.
- **Governance:** audit history, notifications, plan limits, and platform administration; cloud billing or self-hosted community mode.

MongoDB provisioning, database-scoped users, and full logical-copy branches are
supported; MongoDB dump imports and backups are not implemented. Redis resources map to logical DB indexes and do
not create or delete Redis databases; unregistering never flushes keys. See [Supported engines](#supported-engines).

Runs in two editions:

- **Cloud edition** — plans, limits, Business trials, and KHQR billing when configured.
- **Community** (`NAGADB_EDITION=community`) — self-hosted mode: same multi-org
  platform, billing/plan enforcement disabled, first registered user becomes the
  platform admin.

## Supported engines

| Engine | Implemented workflows | Branching | Backups and imports |
|---|---|---|---|
| PostgreSQL | SQL workbench, relational browsing/editing, managed users/grants, operations, extensions, insights | Full, schema-only, or empty branches; physical snapshots and revert | `pg_dump` / `pg_restore`; scheduled and on-demand backups |
| MySQL | SQL workbench, relational browsing/editing, managed users/grants, supported operations | Full or schema-only table copies, or empty database; not a physical snapshot | Not implemented |
| MariaDB | MySQL adapter surface, subject to MariaDB version and privileges | Full or schema-only table copies, or empty database; not a physical snapshot | Not implemented |
| MongoDB | Provision/adopt, database-scoped users, collections, indexes, paginated Extended JSON documents | Full logical copies of ordinary collections, documents, and indexes | Not implemented |
| Redis | Logical DB registration/adoption, key scan and bounded previews, string writes, scoped command console | Not applicable; a resource maps to a Redis logical DB index | Not implemented |

MySQL/MariaDB branch copies cover base-table structures and, for full copies, rows; they are not database snapshots. MongoDB branches copy ordinary collections, documents, and indexes, but reject views and special collection types.

MongoDB has a native document explorer with paginated reads, exact-match JSON filters,
and Extended JSON insert/edit/delete. Writes require database-level `databases:write`
scope and are blocked in server read-only mode; document `_id` values are immutable.
Provisioning creates a MongoDB database, initial collection, and managed database-scoped
user; adopted databases remain unchanged until an explicit user setup. MongoDB imports
remain gated. Redis has a
native logical-DB catalog, cursor-paginated two-column key/value browser with bounded
previews and inline string editing, and a command console. Logical DBs share the server and credentials; they are not security
boundaries, and unregistering them never flushes keys. Mutating commands require write
scope; server-wide commands require server scope; destructive commands require confirmation.
Redis logical DB registration does not create/delete server-side databases. There is no
separate key-browser flush workflow; `FLUSHDB` requires database write scope and
confirmation, while `FLUSHALL` requires server-write scope and confirmation. ACL management, backups, and imports
are not implemented.

Capabilities are declared per engine in `packages/shared/src/engines.ts`; the API
returns `FEATURE_GATED` for anything an adapter doesn't implement yet. Engine adapters
live in `apps/api/src/engine/`; each engine exposes only operations with native
semantics (MongoDB's document endpoints are separate from the SQL table/query UI).

## Features

### Servers
- Register reachable PostgreSQL, MySQL, MariaDB, MongoDB, or Redis servers using structured connection details and engine-appropriate TLS/connection options
- Test connectivity and view engine-specific health, version, uptime, and capacity data
- Sampled server and database metrics: 60-second server samples, 5-minute database samples, and up to 7 days of history; available fields vary by engine
- PostgreSQL activity, extensions, and system catalog workflows; SQL server activity and operations where implemented
- Read-only mode and environment tags (`dev`/`staging`/`prod`)
- Managed database users/roles per server, distinct from platform users

### SSH hosts & PostgreSQL provisioning
- Register SSH hosts (password or private-key auth, encrypted at rest)
- Connection test, host metrics (`/proc`-based CPU/memory, load average, and OS details)
- Docker-based PostgreSQL 16 provisioning on a reachable Linux host — detects/installs Docker, starts a container, waits on `pg_isready`, and registers the server
- Reuse mode: restart an existing `nagadb-pg` container, rotate its PostgreSQL password, and update the registered server credentials
- This flow provisions PostgreSQL only; it is not a general-purpose VPS or multi-engine provisioner

### Relational databases
- Provision and adopt PostgreSQL, MySQL, and MariaDB databases with managed users, subject to server privileges
- Branch support is engine-specific: PostgreSQL supports full/schema-only/empty branches; MySQL/MariaDB copy base-table structures and optionally rows; reset and schema diff are available for supported SQL branches
- PostgreSQL branches use native database cloning; snapshots and revert are PostgreSQL-only
- Table browser with server-side pagination, sorting, filtering
- Spreadsheet-style data editing with pending edits, null/blank handling, FK pickers
- Table designer: create/alter tables, add/drop columns
- Schema management (create, drop, owner) and objects browser
  (views, materialized views, functions, triggers, sequences, DDL viewer)
- Per-database activity and metrics where the engine exposes them
- Managed database users (read / read-write / all) with credential rotation
- Per-table grants for fine-grained access
- Data operations such as clear, wipe, rename, and deprovision are engine- and privilege-dependent; destructive UI actions require confirmation

### MongoDB document explorer
- Register a MongoDB server; provision a database with an initial collection and managed user, or adopt an existing database without changing data or users
- Browse collections and paginated documents in a MongoDB-native view, separate from the SQL table/query UI
- Filter with exact-match JSON (Mongo query operators are rejected)
- Insert, edit, and delete Extended JSON documents; `_id` is immutable
- Create, update, rotate, and remove database-scoped MongoDB users; branch ordinary collections/documents/indexes as a full logical copy
- Database write scopes and server read-only mode are enforced by the API as well as the UI
- MongoDB dump imports and backups are not available

### Redis keyspace operations
- Register an empty logical DB index or adopt a populated index; unregistering never removes keys
- Browse keys with cursor-based SCAN and bounded previews, create strings, edit strings while preserving TTL, and rename keys
- Run one Redis command per console submission; database mutations require database write scope, server-wide commands require server scope, and destructive commands require confirmation
- `FLUSHDB` requires database write scope and confirmation; `FLUSHALL` requires server-write scope and confirmation. There is no separate flush UI/workflow
- Redis ACL management, backups, and imports are not available

### SQL workbench
- Available for PostgreSQL, MySQL, and MariaDB; not part of MongoDB or Redis workspaces
- Query tabs with schema-aware autocomplete and formatting
- Saved queries and per-database history (deduplicated, persisted)
- EXPLAIN plan viewer (tree rendering)
- Result export: CSV, JSON, INSERT statements
- JSON cell editing with validation

### Imports & backups
- PostgreSQL-only `pg_dump`/`pg_restore` source-URL imports and custom-format dump restore
- PostgreSQL file imports support custom-format dumps and restricted plain SQL; CSV import is a separate table-level workflow
- Imports require an empty target and have live logs, cancellation, and secret scrubbing; concurrency is configured for the instance
- PostgreSQL-only on-demand and scheduled backups, with local retention and optional configured offload command
- Scheduled vacuum/analyze jobs where the SQL adapter supports them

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
- Enforced plan limits for servers, databases, seats, API keys, monthly imports, and audit retention
- Audit log with plan-aware retention and daily janitor for sessions/history
- Notifications (in-app bell + browser notifications), broadcast announcements
- HMAC-signed webhooks per org
- Scoped API keys, credential rotation, HMAC-signed outbound webhooks
- Dark/light themes, dense dev-tool UI, keyboard-friendly tables

### Billing (cloud edition)
- Plans: `free` / `team` / `business` / `enterprise` with per-plan limits
- 14-day Business trial for new orgs — effective plan computed live, no destructive downgrades
- Self-serve upgrades via **Bakong KHQR** checkout when configured (dynamic QR, optional
  auto-verification poller, manual check button, admin confirm fallback)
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
first boot; in community edition, the first registered user becomes admin if no admin exists.

**Maintenance mode** — when enabled, every non-admin request returns `503 MAINTENANCE`
and dashboard pages render a full maintenance screen. Public routes (`/v1/meta`,
login) stay up; admins keep full access.

## Architecture

```
┌─────────────┐      ┌──────────────────────────────────────┐      ┌────────────────┐
│   apps/web  │─────▶│               apps/api               │─────▶│ Managed        │
│ React 19    │ /v1  │  NestJS 11 · AuthGuard · Drizzle     │ SQL/ │ database       │
│ TanStack    │      │                                      │      │ servers        │
└─────────────┘      │  Registry (SQLite via libsql):       │      │ PostgreSQL      │
                     │  orgs, users, api_clients, servers,  │      │ MySQL · MariaDB │
                     │  databases, payments, audit_logs…    │      │ MongoDB · Redis │
                     │                                     │      └────────────────┘
                     └──────────────────────────────────────┘
```

- **Registry** — SQLite (libsql) via Drizzle ORM; startup currently applies bootstrap DDL
  from `registry/db.ts`. A Drizzle config and baseline exist, but a production migration
  rollout pipeline and PostgreSQL registry dialect are not shipped.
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
- **Plans** — `PlanService.assertCan()` enforces resource and monthly-import limits at
  mutation time. `planLimits()` merges admin overrides over shared defaults; not every
  feature flag in plan metadata corresponds to a shipped product workflow.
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
cp .env.example .env          # optionally set NAGADB_SECRET_KEY (64 hex chars)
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

If `NAGADB_ADMIN_KEY` is unset, first boot generates a bootstrap key and saves it
to `nagadb-admin.key` beside the registry database; the key is never printed to
logs. Retrieve it securely, then set `NAGADB_ADMIN_KEY` and remove the file.
Sign up at `/login` to create your first org.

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
| `NAGADB_SECRET_KEY` | Optional 64-char hex AES-256-GCM key; if unset, generated and saved as `nagadb.key` beside the registry database |
| `SESSION_SECRET` | Session signing secret |
| `SQLITE_PATH` | Registry DB path (default `./data/nagadb.db`) |
| `NAGADB_ADMIN_KEY` | Optional bootstrap admin API key |
| `NAGADB_ADMIN_EMAIL` / `NAGADB_ADMIN_PASSWORD` | Bootstrap a platform admin user on first boot |
| `NAGADB_EDITION` | `cloud` (default) or `community` |
| `IMPORT_CONCURRENCY` | Max parallel import jobs |
| `BACKUP_OFFLOAD_CMD` | Optional trusted host command run after a PostgreSQL backup; `{file}` is replaced with the dump path |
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
| Databases | `POST /databases`, `POST /:key/rotate`, `POST /:key/clear`, `POST /:key/branch`, `GET /:key/metrics` |
| Tables/data | `GET /servers/:id/databases/:db/tables`, `PATCH …/rows`, `POST /servers/:id/query`, `POST …/explain` |
| Objects | `GET /servers/:id/databases/:db/objects` (views/functions/triggers/sequences) |
| Imports | `POST /imports`, `GET /imports`, `POST /:id/cancel` |
| Backups/jobs (PostgreSQL) | `POST /databases/:key/backup`, `GET /databases/:key/backups`, `GET/POST /databases/:key/jobs`, `POST /databases/:key/backups/:backupId/revert` |
| Billing | `GET /billing`, `POST /billing/checkout`, `POST /billing/checkout/:id/check`, `POST /billing/change-plan` |
| Org | `GET /org`, `GET/POST /users`, `GET/POST /apiclients`, `GET /audit-logs` |
| Admin | `GET /admin/overview|orgs|users|servers|databases|billing|audit|system|plans`, `PATCH /admin/orgs/:id`, `POST /admin/orgs/:id/subscribe`, `POST /admin/broadcast`, `PATCH /admin/settings` |
| Ops | `GET /servers/:id/ops`, `POST /servers/:id/ops/:op` (safe = `databases:read`, dangerous = `databases:write`) |

### Quick example

```bash
# register a server
curl -X POST http://localhost:4100/v1/servers \
  -H "x-api-key: $NAGADB_KEY" -H "content-type: application/json" \
  -d '{"name":"prod-pg","engine":"postgres","host":"db.internal","port":5432,"adminUser":"admin","adminPassword":"<password>","ssl":"require"}'

# provision a PostgreSQL database + managed role
curl -X POST http://localhost:4100/v1/databases \
  -H "x-api-key: $NAGADB_KEY" -H "content-type: application/json" \
  -d '{"key":"billing","serverId":"<server-id>"}'
# → { "key": "billing", "database": "ndb_billing", "user": "ndb_billing", "password": "…" }

# create a full branch (supported branch modes vary by engine)
curl -X POST http://localhost:4100/v1/databases/billing/branch \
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

- [`NagaDB - Control Plane/spec.md`](./NagaDB%20-%20Control%20Plane/spec.md) and [`product.md`](./NagaDB%20-%20Control%20Plane/product.md) — historical planning documents; they do not describe the current product or license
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

- Stored server/database/SSH credentials are AES-256-GCM encrypted; account passwords
  use scrypt and API keys are stored as SHA-256 hashes. Secrets are omitted from routine
  listings and logs; credential values can be returned only by explicit provision,
  rotation, or permission-gated reveal responses.
- Credential reveal/rotate requires the dedicated `secrets:read` scope.
- SQL identifiers are validated and quoted; SQL values are parameterized. MongoDB filters reject operator keys, and Redis commands never run through a shell.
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

- ACLEDA / Wing merchant-gateway adapters for the billing pipeline (KHQR checkout is implemented)
- Managed offsite backup integration and restore-to-new-database
- Production rollout pipeline for Drizzle migrations + PostgreSQL registry dialect
- Outbound email and self-service password reset; OIDC/SAML sign-in and audit export
- MongoDB dump imports; Redis ACL management, backups, and imports
- Cassandra/ScyllaDB and ClickHouse engine research and adapter design
- Testcontainers-based integration runner or mandatory database-backed test run
## License

Source-available under the **Business Source License 1.1** (see `LICENSE`).

- **Free to self-host** — run `NAGADB_EDITION=community` for your own org's
  databases, modify it, contribute back.
- **Not allowed**: offering NagaDB to third parties as a hosted/managed
  service without a commercial license.
- Converts to **Apache 2.0** four years after each release.

The NagaDB name and logo are trademarks of Rimora Studio — the license
covers the code, not the brand.
