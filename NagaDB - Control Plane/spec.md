# NagaDB — Specification (Open Source)

> Historical planning draft. It describes an earlier PostgreSQL-only product and proposed AGPLv3 licensing; neither describes the current multi-engine product or its BSL 1.1 license. See the repository README and LICENSE for current information.

Open-source control plane for Postgres fleets. Register servers, create databases and roles, provision isolated per-database access, import data, and control who can do what — from one dashboard and API. Db-per-database provisioning is the flagship flow, but every primitive (databases, users, imports) works standalone for general database management.

NagaDB runs standalone (built-in dashboard) or headless (integration-only, driven by an external platform's API). Fully standalone: no org model, no multi-tenancy of the control plane itself. The commercial product is a separate private codebase (see `product.md`).

License: AGPLv3 — real open source, but anyone hosting a modified version must publish their changes. Deliberately blocks closed SaaS clones.

---

## 1. Goals

- One dashboard to manage a fleet of Postgres servers.
- DB-per-database provisioning: create a database + dedicated role with one API call.
- Super-admin credentials never leave NagaDB. Callers only ever receive per-database credentials.
- Idempotent, retry-safe provisioning with recoverable partial failures.
- Built-in permission system: API keys with scopes (incl. per-server scoping) + dashboard roles.
- Database import: seed a blank database from an existing database via source connection string.
- Engine: Postgres only (v1). MySQL/Redis are future engines.
- Registry: SQLite by default (zero-dependency deploy). Postgres registry as an option later.

## 2. Non-goals (v1)

- Provisioning VMs or managed cloud instances. NagaDB manages servers you give it, it does not create servers.
- Connection pooling / proxying (use PgBouncer).
- Backup scheduling, replication, HA failover.
- Query interface / SQL editor in the dashboard.
- SSO/SAML/SCIM, orgs/teams, audit export — live in the separate product codebase, not here.
- Full RBAC with custom roles/groups. OSS ships flat scopes + two fixed dashboard roles only.

## 3. Architecture

```
┌──────────────┐      ┌─────────────────────────────┐
│ Integrations │─────▶│          NagaDB             │
│ (apis,       │ API  │  ┌─────────┐ ┌────────────┐ │
│  scripts)    │      │  │ REST    │ │ Dashboard  │ │
└──────────────┘      │  │ API     │ │ (optional) │ │
┌──────────────┐      │  └────┬────┘ └──────┬─────┘ │
│ Dashboard    │─────▶│       └──────┬──────┘       │
│ users        │      │     ┌────────▼─────────┐    │
└──────────────┘      │     │ Registry (SQLite)│    │
                      │     └──────────────────┘    │
                      └──────┬───────────┬─────────┘
                             │           │
                    ┌────────▼──┐  ┌─────▼──────┐
                    │ Postgres  │  │ Postgres   │
                    │ server A  │  │ server B   │
                    └───────────┘  └────────────┘
```

- Registry stores: servers (admin creds encrypted), databases, api clients, dashboard users, import jobs, audit log.
- Admin connections to Postgres servers are short-lived per operation. No long-lived pool for v1 (provisioning is low-frequency); a small pool per server is acceptable for dashboard live views.

## 4. Data model (registry)

### `servers`

| Column | Notes |
|---|---|
| `id` | uuid |
| `name` | display name |
| `engine` | `postgres` (enum, future-proof) |
| `host`, `port` | |
| `admin_user` | super-admin login |
| `admin_password_enc` | AES-256-GCM encrypted, never returned by API |
| `ssl` | `disable` / `require` / `verify-full` |
| `is_default` | one row flagged default; used when database create omits `serverId` |
| `status` | `unknown` / `ok` / `unreachable`, set by test/health checks |
| `last_seen_at` | |
| `created_at`, `updated_at` | |

### `databases`

| Column | Notes |
|---|---|
| `id` | uuid |
| `key` | caller-supplied unique key, e.g. `acme`. UNIQUE |
| `name_key` | normalized form of `key` used for identifiers (see §7). UNIQUE — prevents `a-b`/`a_b` collisions |
| `server_id` | FK → servers |
| `database` | `database_<name_key>_db` |
| `db_user` | `database_<name_key>_user` |
| `db_password_enc` | encrypted. Returned ONLY at creation/rotation |
| `status` | `provisioning` / `active` / `deprovisioning` / `deprovisioned` / `failed` |
| `created_at` | |

### `api_clients`

| Column | Notes |
|---|---|
| `id`, `name` | e.g. `platform-api` |
| `key_hash` | SHA-256 of the API key (keys are high-entropy; no salt/stretching needed). Format `ndb_<random>` |
| `key_prefix` | first 8 chars of the key, for identification in UI/audit without storing plaintext |
| `scopes` | see §5 |
| `created_at`, `revoked_at`, `last_used_at` | `last_used_at` updated on successful auth |

### `users` (dashboard)

| Column | Notes |
|---|---|
| `id`, `email`, `password_hash` | local auth only in OSS; `email` UNIQUE |
| `role` | `admin` / `viewer` (fixed set, no custom roles) |
| `created_at`, `disabled_at` | |

### `import_jobs`

| Column | Notes |
|---|---|
| `id` | uuid |
| `server_id` | FK → servers (target) |
| `database` | target database name (must already exist, must be empty) |
| `source_host` | for display/audit only |
| `status` | `running` / `completed` / `failed` / `canceled` |
| `bytes`, `tables`, `error` | progress stats + failure reason |
| `created_at`, `finished_at` | |

Source connection string is used once and never stored — only `source_host` is persisted.

### `audit_logs`

`id, actor (api client id or user id), action, target, detail_json, created_at`

Logged actions: `server.create/update/delete/test`, `database.provision/deprovision/rotate`, `database.create/drop`, `dbuser.create/rotate`, `import.start/complete/fail/cancel`, `auth.failed`, `apiclient.create/revoke`, `user.login`.

Retention: last 10k rows or 90 days, whichever hits first (configurable via `AUDIT_RETENTION_DAYS`).

## 5. Authentication & permissions

Two caller types, same middleware:

- **API clients**: `x-api-key: ndb_...` header. Scope-checked per route.
- **Dashboard users**: session/JWT login with `admin` or `viewer` role.

### Scopes (API keys)

| Scope | Allows |
|---|---|
| `*` | everything (bootstrap admin key) |
| `servers:read` | list/detail/test servers, list databases/users |
| `servers:write` | register/update/delete servers |
| `databases:read` | list/detail databases |
| `databases:write` | provision, deprovision, rotate |
| `databases:write` | direct database/dbuser ops |
| `imports:write` | start/cancel imports |
| `imports:read` | list/poll import jobs |
| `clients:write` | create/list/revoke API clients |
| `users:write` | create/update dashboard users |
| `audit:read` | read audit logs |

`servers:read` also covers `/v1/metrics` and `/v1/servers/:id/orphans`. Read scopes never expose secrets — `databases:read` omits passwords by contract, not by scope.

Per-server restriction: a scope may carry a server filter, e.g. `databases:write@server:<id>` limits that key to one server. Applies to `servers:*`, `databases:*`, `databases:*`, `imports:*` scopes. No filter = all servers. `clients:write`, `users:write`, `audit:read` are global and can't be server-filtered.

Bootstrap: `NAGADB_ADMIN_KEY` env creates a `*` client for first-run setup. If unset, a bootstrap key is generated on first start and printed to stdout once — capture it or create a client through the dashboard admin.

### Dashboard roles

- `admin`: implicit `*` scope — everything the API allows, including client/user management.
- `viewer`: implicit read scopes (`servers:read`, `databases:read`, `imports:read`, `audit:read`) across all servers. Cannot provision, rotate, import, or manage clients/users.

Failed auth → `401 {error, code: "UNAUTHORIZED"}`, audit-logged. Missing scope → `403 FORBIDDEN`.

## 6. API contract

Base: `/v1`. All errors return `{error: "message", code: "CODE"}`.

### Health

```
GET /v1/health → {ok: true, version, uptime}
```

### Servers

Required scope in parens; `*` always passes. Dashboard `admin` = `*`, `viewer` = read scopes only.

```
POST /v1/servers                                      (servers:write)
  {name, host, port, adminUser, adminPassword, ssl?, isDefault?}
  → 201 {id, name, host, port, ssl, isDefault, status}
  (adminPassword write-only; connection tested before saving → 422 SERVER_UNREACHABLE / AUTH_FAILED / INSUFFICIENT_PRIVILEGE)

GET /v1/servers                                       (servers:read)
  → [{id, name, host, port, engine, ssl, isDefault, status, lastSeenAt, databaseCount}]

GET /v1/servers/:id                                   (servers:read)
PATCH /v1/servers/:id                                 (servers:write, re-tests if creds/host changed)
DELETE /v1/servers/:id                                (servers:write, refused if ANY
  non-deprovisioned databases exist → 409 SERVER_IN_USE)

POST /v1/servers/:id/test                             (servers:read)
  → {ok: true, version, latencyMs, databaseCount, userCount}
  → {ok: false, code: "SERVER_UNREACHABLE"|"AUTH_FAILED"|"INSUFFICIENT_PRIVILEGE"}

GET /v1/servers/:id/databases                         (servers:read)
  → [{name, owner, sizeBytes, databaseKey|null}]   (pg_database + registry join)

GET /v1/servers/:id/users                             (servers:read)
  → [{name, isSuperuser, canLogin, databaseKey|null}]   (pg_roles)

GET /v1/servers/:id/orphans                           (servers:read)
  → {databases: [...names on server not in registry], roles: [...]}
  (reconciliation view for resources NagaDB created but lost track of, or leftover from failed ops)
```

### databases (the provisioning unit)

```
POST /v1/databases                                      (databases:write)
  {key, serverId?}
  → 201 {key, host, port, database, user, password, ssl}
  → 200 same shape minus password if key already exists and active
  Idempotent: same key → returns existing row (no password; use rotate if lost).
  Re-provisioning a `deprovisioned` key reuses the row and returns a NEW password (201).

GET /v1/databases?serverId=&status=                     (databases:read)
  → [{key, serverId, serverName, database, user, status, createdAt}]

GET /v1/databases/:key                                  (databases:read)

DELETE /v1/databases/:key                               (databases:write)
  → terminates connections, drops DB, drops role, marks deprovisioned.
  Idempotent: unknown or deprovisioned key → 204. Retrying a half-finished
  delete resumes it.

POST /v1/databases/:key/rotate                          (databases:write)
  → 200 {key, user, password}  (old password stops working immediately)
```

### Direct database/user ops

All names validated against the identifier rules in §9. Privileges: `read` (SELECT) / `readwrite` (SELECT/INSERT/UPDATE/DELETE/TRUNCATE) / `all` (owner-level).

```
POST /v1/databases                                    (databases:write)
  {serverId, name, ownerUser?}
DELETE /v1/databases                                  (databases:write)
  {serverId, name}  — confirmation-guarded
POST /v1/dbusers                                      (databases:write)
  {serverId, name, password?, databases: [{name, privileges}]}
POST /v1/dbusers/rotate                               (databases:write)
  {serverId, name} → {password}
```

### Imports

```
POST /v1/imports                                      (imports:write)
  {serverId, database, sourceUrl}
  → 202 {jobId, status: "running"}
  sourceUrl: postgres://user:pass@host:port/dbname — used once, never stored.
  Target database must exist and be empty → 422 TARGET_NOT_EMPTY otherwise.

GET /v1/imports?serverId=                             (imports:read)
  → [{jobId, database, sourceHost, status, bytes, tables, error, createdAt, finishedAt}]

GET /v1/imports/:jobId                                (imports:read)
  → same shape, for polling

DELETE /v1/imports/:jobId                             (imports:write)
  → cancel a running job
```

### API clients & users

```
GET/POST /v1/apiclients                               (clients:write)
  POST returns plaintext key once — {id, name, key, scopes}
DELETE /v1/apiclients/:id                             (clients:write, revoke)
GET /v1/users, POST /v1/users                         (users:write)
PATCH /v1/users/:id                                   (users:write; role, disabled, password reset)
```

### Admin

```
GET /v1/audit-logs?action=&target=&actor=&limit=      (audit:read)
GET /v1/metrics                                       (servers:read)
  → per-server {serverId, databaseCount, totalSizeBytes, activeConnections, status}
  (each server queried with a 3s timeout; unreachable servers report status, never hang the endpoint)
```

## 7. Provisioning flow (core logic)

`POST /v1/databases {key}`:

1. Validate `key`: `^[a-z][a-z0-9_-]{1,30}$`. Compute `name_key` = lowercase, `-`/` `→`_`. `name_key` is unique — `a-b` and `a_b` cannot both exist.
2. Resolve server: `serverId` if given, else `is_default`, else 409 `NO_SERVER_CONFIGURED`. Caller scope must cover that server.
3. Insert database row with `status=provisioning` BEFORE touching Postgres. If `name_key` already exists and `active` → return it (200). If `provisioning`/`failed` → resume. If `deprovisioned` → reuse the row: set `provisioning`, generate a fresh password, and run the flow again (returns 201 with the new password). If a different `key` maps to the same `name_key` → 409 `database_EXISTS`.
4. Connect to server `postgres` DB using admin creds.
5. `CREATE DATABASE "database_<name_key>_db"` — cannot run inside a transaction. On `42P04` (already exists): if resuming, continue; if the DB exists but isn't ours, `DB_EXISTS`.
6. Generate password: `crypto.randomBytes(24).toString('base64url')`.
7. `CREATE ROLE "database_<name_key>_user" LOGIN PASSWORD '<pw>'` (literal, escape single quotes). Resume-safe: `ALTER ROLE ... PASSWORD` if the role already exists.
8. `GRANT ALL PRIVILEGES ON DATABASE ...` + `ALTER DATABASE ... OWNER TO "database_<name_key>_user"` (owner so the role can run DDL migrations).
9. Mark `active`, store password encrypted, audit log, return connection info.
10. On failure: mark `failed`, best-effort cleanup (`DROP DATABASE` if we created it), log. The `provisioning`/`failed` row makes the retry resumable instead of leaving silent orphans.

`DELETE /v1/databases/:key`:

1. Mark `deprovisioning` first — a crash mid-delete is retried to completion.
2. Connect with admin creds.
3. `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`.
4. `DROP DATABASE IF EXISTS ...` → `DROP ROLE IF EXISTS ...` (on dependency errors: `REASSIGN OWNED BY` → `DROP OWNED BY` → retry).
5. Mark `deprovisioned`. Audit log.

`GET /v1/servers/:id/orphans` is the manual reconciliation tool for anything that still slips through (e.g. NagaDB reinstalled against a server it managed before).

## 8. Import flow

`POST /v1/imports {serverId, database, sourceUrl}` — runs as an async job, not inside the request:

1. Validate `serverId` exists + caller scope covers it. Parse `sourceUrl` — must be `postgres://`/`postgresql://`; extract host for `source_host` + audit, keep creds in memory only.
2. Verify target database exists and is empty (`pg_tables` + `information_schema` has no user tables → else `TARGET_NOT_EMPTY`). Refuse `postgres`, `template*` and registry-owned names.
3. Insert `import_jobs` row `status=running`. Audit log `import.start`.
4. Spawn `pg_dump --format=custom <sourceUrl> | pg_restore --no-owner --no-privileges --dbname=<target>` as a subprocess on the NagaDB host. `--no-owner --no-privileges` strips source ownership/grants so objects land owned by the target DB's owner — caller doesn't need superuser on either side.
5. Update `bytes`/`tables` progress periodically. On exit: `completed` or `failed` (+ stderr tail in `error`, secrets scrubbed). Audit log.
6. `DELETE /v1/imports/:jobId` kills the subprocess → `canceled`.

v1 limits: one job per target database, max `IMPORT_CONCURRENCY` (default 2) concurrent jobs, requires `pg_dump`/`pg_restore` binaries on the host (bundled in the Docker image). Import is all-or-nothing data copy — no schema diffing, no incremental sync, no FK-safe ordering beyond what pg_restore already does.

## 9. Security requirements

- `admin_password_enc` / `db_password_enc`: AES-256-GCM, key from `NAGADB_SECRET_KEY` (32-byte hex/base64). Random 12-byte nonce per encryption, stored prepended to ciphertext. One master key for v1.
- Passwords only ever returned at creation and rotate. List/detail endpoints never include them.
- Never log passwords or full connection strings. Log `host:port/database` at most.
- Values always parameterized (`$1`); identifiers validated + double-quoted. Identifier regex after normalization: `^[a-z_][a-z0-9_]{0,62}$`.
- HTTPS required in production; document that NagaDB should sit on a private network where possible.
- Password rotation is immediate and breaks existing connections — callers must update their stored creds atomically with the rotate call.
- `.env.example` ships with placeholders. No real secrets in repo.

## 10. Error codes

| Code | When |
|---|---|
| `UNAUTHORIZED` | bad/missing API key or session |
| `FORBIDDEN` | lacks scope, or scope's server filter excludes target |
| `VALIDATION_ERROR` | bad input incl. invalid key/name |
| `SERVER_UNREACHABLE` | can't connect to registered server |
| `AUTH_FAILED` | server admin creds rejected |
| `INSUFFICIENT_PRIVILEGE` | admin creds can't CREATE DATABASE/ROLE |
| `SERVER_IN_USE` | delete server with active databases |
| `NO_SERVER_CONFIGURED` | no default server |
| `database_EXISTS` | `name_key` collision with different `key` |
| `database_NOT_FOUND` | detail/rotate/deprovision miss |
| `DB_EXISTS` / `ROLE_EXISTS` | foreign object with that name on the server |
| `TARGET_NOT_EMPTY` | import target database already has user tables |
| `IMPORT_IN_PROGRESS` | an import job is already running against that target |
| `INTERNAL` | fallback |

## 11. Env vars

| Var | Purpose |
|---|---|
| `PORT` | default 4100 |
| `NAGADB_ADMIN_KEY` | bootstrap `*` API key |
| `NAGADB_SECRET_KEY` | AES-GCM master key (64 hex chars) |
| `SQLITE_PATH` | default `./data/nagadb.db` |
| `DATABASE_URL` | optional: Postgres registry instead of SQLite |
| `AUDIT_RETENTION_DAYS` | default 90 |
| `IMPORT_CONCURRENCY` | max parallel import jobs, default 2 |
| `LOG_LEVEL` | |

## 12. Tech stack

- Node 20+, TypeScript, **NestJS** (modules per domain, guards for scopes, interceptors for audit)
- **Drizzle ORM** — SQLite registry now; same typed schema compiles to Postgres/MySQL registry later
- `pg` driver for managed-server connections; engine interface (`engine/postgres.ts`) so MySQL slots in later
- zod (or Nest DTO + class-validator — pick one, shared schemas live in `packages/shared`)
- Tests: vitest + testcontainers (real Postgres in CI)
- Dashboard: React + Vite + shadcn/ui + TanStack Query/Router — built to static assets, served by the API in production (single process, single port)
- pnpm workspaces monorepo
- Dockerfile (bundles `pg_dump`/`pg_restore`) + docker-compose for local dev

Repo layout:

```
apps/
  api/                  Nest control-plane API
    src/
      main.ts           bootstrap
      modules/
        servers/        controller, service, module per domain
        databases/
        databases/
        dbusers/
        imports/        job runner (pg_dump|pg_restore subprocess)
        apiclients/
        users/
        audit/          interceptor + query endpoints
        auth/           guards: api key + session, scope checking
        metrics/
      registry/         drizzle schema + queries
      engine/           engine interface + postgres.ts
      common/           crypto, identifiers, passwords, errors
  web/                  React dashboard (v0.2)
packages/
  shared/               zod schemas, error codes, scope defs — types shared api↔web
docs/                   api.md, deployment.md, integration.md
```

## 13. Integration contract (for downstream products)

NagaDB is designed to be embedded. A downstream platform (e.g. a SaaS needing db-per-database) consumes it as:

- Env: `NAGADB_URL`, `NAGADB_API_KEY` (a client key with `databases:write` scope). Unset → the platform's own fallback provisioning.
- database create: `POST /v1/databases {key: <slug>}` → store `{host,port,database,user,password,ssl}` in the platform's database record.
- database delete: `DELETE /v1/databases/<slug>` — best-effort; don't block database deletion on NagaDB downtime (log + alert, orphans are reconcilable via §6).
- Rotate: callers must persist the new password atomically with the rotate response — rotation is immediate.
- `docs/integration.md` ships a worked example.

## 14. Roadmap (open source)

| Version | Scope |
|---|---|
| v0.1 | Multi-server registry, test, databases provision/deprovision/rotate with resumable states, API keys + scopes, audit log, headless |
| v0.2 | Dashboard UI (servers, databases, imports, audit), `users` with admin/viewer roles, api_clients management UI, import jobs |
| v0.3 | Metrics page, Postgres registry option (Drizzle makes this near-free), orphans view, connection pooling for dashboard views |
| v0.4+ | MySQL engine, event webhooks (database.provisioned etc. — the extension point for external backup tooling) |

Everything beyond this — SSO, teams, hosted offering, backup orchestration, billing — lives in the closed product. See `product.md`.

