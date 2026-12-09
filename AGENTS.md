# NagaDB

Source-available under the Business Source License 1.1; single-codebase, multi-engine database control-plane SaaS with cloud and self-hosted community editions. Orgs, RBAC, plans, and limits are native — everything is scoped by `org_id`.

pnpm monorepo:
- `apps/api` — NestJS 11 + Drizzle ORM + libsql/SQLite registry (swap to Postgres later via Drizzle dialect change; `pg` driver already used for managed servers)
- `apps/web` — React 19 + Vite + Tailwind v4 + TanStack Router/Query + lucide icons; Geist/JetBrains Mono via fontsource
- `packages/shared` — zod schemas, scope names/checker (`scopeAllows`), `PLAN_LIMITS`, `ApiError`, identifier normalization (`nameKey`), ident validation

## Commands

- `pnpm dev` (per app: `pnpm --filter @nagadb/api dev`, `pnpm --filter @nagadb/web dev`) — api :4100, web :4101 (proxies `/v1`)
- `pnpm --filter @nagadb/shared build` — required before api typecheck (api consumes `dist/`)
- `npx tsc --noEmit` in `apps/api`, `npx tsc -b` in `apps/web`
- `docker compose up` — production image; `docker compose --profile dev up postgres` — local Postgres to register against

## Env

- `.env` (root + `apps/api`, loaded via dotenv): `NAGADB_SECRET_KEY` (64 hex, AES-256-GCM for stored creds), `SESSION_SECRET`, `SQLITE_PATH`, `IMPORT_CONCURRENCY`, `NAGADB_ADMIN_KEY` (optional bootstrap key; if unset, generated and saved beside the registry database without logging its value)

## Editions

- `NAGADB_EDITION=community` runs the self-hosted edition: the full multi-org product minus billing. The current license is BSL 1.1, not an OSI-approved open-source license. `PlanService.assertCan` is a no-op and the web hides billing nav, plan cards/badges, pricing, and trial copy (via `GET /v1/meta` → `{edition}`). Org signup, multi-org accounts, and the org switcher work normally. Default (unset) is `cloud` — behavior unchanged.

## Platform admin

- Instance-level role above org roles: `users.is_admin` (bool). Seed via `NAGADB_ADMIN_EMAIL` + `NAGADB_ADMIN_PASSWORD` (created at boot into the `system` org); in community, the first registered user becomes admin if none exists. `Caller.isAdmin` is set on session resolution; API-key callers are never admins.
- Routes under `/v1/admin/*` (403 `FORBIDDEN` unless `caller.isAdmin`, audited): `overview`, `orgs` (+ `orgs/:id` detail, `orgs/:id/payments`), `users` (+ `users/:id/sessions`), `servers`, `databases`, `audit`, `payments`, `broadcast`, `system`, `PATCH settings {registrationOpen, defaultPlan, maintenance, maintenanceMessage}`.
- `settings` table (`key`/`value`) holds `registration_open` (seeded `1`), `default_plan`, `maintenance_mode`, `maintenance_message`. `POST /v1/orgs` rejects with 403 `REGISTRATION_CLOSED` when registration is `0`. When `maintenance_mode=1` the global AuthGuard throws 503 `MAINTENANCE` for non-admin callers (`/v1/meta` exposes `maintenance` so the web can banner pre-login). `payments` table stores manual billing records (amount in cents + currency). Web: `/admin` area (orgs detail, billing, system, settings w/ broadcast + maintenance), "Admin" nav item shown only to `isAdmin` callers.

## Architecture

- **Auth** — global `AuthGuard`. Callers are session users or hashed API keys, always scoped to `orgId`. Authorization uses scopes, not role checks in handlers. Roles are permission presets: `owner` has `*`; `admin` has operational, user-role, credential-reset, and read-only billing permissions; `member` can register servers but has no resource access until granted; `viewer` is read-only; `billing` is billing/audit. Sensitive user actions require explicit `users:roles`, `users:admin`, `users:scopes`, or `users:credentials` permissions. Team scopes are additive to role and direct-user scopes. Server-level read grants cascade to database/import reads on that server; server-level write grants cascade to database/import read/write. Database-level grants apply only to that database. Role and API-key grants cannot exceed the grantor's permissions; custom scopes reject wildcard/resource-filter bypasses. Owners cannot be demoted or disabled if that would leave no active owner. Password resets revoke sessions. `@RequireScope("x")` guards routes; resource scopes are `scope@server:<uuid>` and `scope@db:<key>`. Org ownership checks still apply to every resource lookup. `@Public()` bypasses auth for health, login, signup, and member-invite preview/acceptance.
- **Registry** — `apps/api/src/registry/db.ts` + `schema.ts`. Tables: orgs, users, teams, team_members, team_scopes, api_clients, servers, databases, database_users, org_member_invites, import_jobs, jobs, backups, snapshots, sessions, sql_history, hosts, audit_logs, notifications, payments, settings. `migrate()` is bootstrap DDL (drizzle-kit for real migrations later). Timestamps are `integer mode:"timestamp"`.
- **Engine** — `apps/api/src/engine/` — `index.ts` dispatches by `server.engine`; unsupported operations throw `FEATURE_GATED`. PostgreSQL and MySQL/MariaDB expose SQL operations. MongoDB supports health/inventory, provisioning/adoption, collection/index/document operations, database-scoped users, and full logical-copy branches of ordinary collections/documents/indexes (views and special collections are rejected). Redis maps registered resources to logical DB indexes and supports key browsing, bounded previews, string create/edit/rename, and a command console with database/server scope policy. MongoDB dump imports and Redis ACL management remain gated. Engine metadata + capability flags live in `packages/shared/src/engines.ts`. `contracts.ts` declares the `EngineCore` surface (testConnection, listDatabases, dbStats, serverInfo, serverStats); `index.ts` asserts every adapter implements it at compile time, so new engines fail `tsc` instead of throwing at runtime. SQL identifiers are validated + quoted and values parameterized; MongoDB exact-match filters reject operator keys; Redis commands never execute through a shell. `databaseIsEmpty` gates SQL imports.
- **Server capabilities** — `testConnection` probes the admin role's real privileges (pg role flags + a scratch `ndb_snap_cap_*` create/rename/template/drop cycle; mysql parses `SHOW GRANTS` + scratch create/drop) and stores `ServerCapabilities` JSON on `servers.capabilities` (`packages/shared/src/capabilities.ts`). `assertCapability(server, cap, action)` throws `FEATURE_GATED` only when a probed cap is known-false — `null`/unprobed stays permissive. Re-probes happen on server create, credential change, and the Test button. Caps surface as `capabilities` on `/v1/servers` responses and `serverCaps` on `/v1/databases`; the web disables gated buttons and shows a "limited role" badge.
- **databases** — SQL provisioning is resumable: `provisioning → active|failed`, `deprovisioning → deprovisioned`. Names normalized via `nameKey`; collisions get `-2` suffix. SQL passwords shown once (provision/rotate), stored encrypted. SQL provisioning/adoption auto-creates a daily `backup` job (keep_last 7, retention_days 7). A reinstall over a server NagaDB previously managed finds `ndb_<key>_db` databases with `ndb_<key>_user` logins; `managedDbKey()` (`packages/shared/src/identifiers.ts`) recognises them so adoption restores the original key and reuses/resets the existing credential instead of creating a duplicate. PostgreSQL adoption also reassigns ownership of existing tables/views/sequences to the managed role (`transferObjectOwnership`), reporting objects the admin could not reassign; tables created later via the table designer are created and re-owned to the managed role instead of the admin account. Adoption accepts `credentialMode`: `reuse` resets the existing `ndb_<key>_user` password (API default for leftovers), while `new` creates a separate `ndb_<key>_uN` owner and leaves the previous account/password untouched, re-granting it after ownership moves (zero-downtime; the adopt dialog defaults to this). MongoDB provisioning creates an initial collection and a per-database `readWrite` user; adopted databases remain untouched unless they are recovered leftovers. MongoDB main-database deprovision removes managed users but preserves database data; deleting a MongoDB branch removes its copied database and managed users. MongoDB does not create SQL backup jobs.
- **Snapshots + revert** — `snapshots` table tracks physical clone DBs (`ndb_snap_*`) made via `CREATE DATABASE ... TEMPLATE`. Revert = rename live DB aside to `ndb_rb_*`, rename clone (or dump-restored `ndb_rs_*`) into the live name, re-grant managed users, and record the pre-revert DB as a new snapshot. Re-grant is required because dumps are taken with `--no-privileges`. Snapshot internals are excluded from orphan detection. Postgres only.
- **Query insights** — `GET /v1/databases/:key/insights` returns `pg_stat_database` stats plus `pg_stat_statements` top queries (`installed: false` when the extension is missing; enable via Extensions tab).
- **Background work** — every periodic task registers with `SchedulerService` (`modules/scheduler`): metrics sampling/janitor, backup scheduler, billing polling, audit retention. It owns the only `setInterval`, skips overlapping runs, and honors `NAGADB_BACKGROUND_WORKERS=off` so extra API replicas can serve HTTP only. A registry-backed leader lock is still TODO before true multi-replica HA.
- **Plans** — `PlanService.assertCan(orgId, "servers"|"databases"|"seats"|"apiClients"|"imports")` throws `PLAN_LIMIT` 402 at mutation time. Limits in `packages/shared/src/plans.ts`. New orgs get 14-day Business trial.
- **Imports** — `pg_dump --format=custom` | `pg_restore --no-owner --no-privileges` subprocesses, in-proc concurrency cap, target must exist + be empty, source URL used once (only host persisted), stderr scrubbed of admin password.
- **Audit** — `AuditService.log(orgId, action, target, detail, actor)`; also logs `auth.failed` in guard.
- **Errors** — `ApiError` + `ErrorFilter` → `{error, code}`; shared codes include `UNAUTHORIZED`, `FORBIDDEN`, `PLAN_LIMIT`, `SERVER_UNREACHABLE`, `AUTH_FAILED`, `INSUFFICIENT_PRIVILEGE`, `MONGODB_ERROR`, `VALIDATION_ERROR`, `DATABASE_NOT_FOUND`, `TARGET_NOT_EMPTY`, `IMPORT_IN_PROGRESS`, and `NO_SERVER_CONFIGURED`.

## Web

- Auth token in localStorage (`ndb_token`), `api.ts` helpers (`get/post/patch/del`) auto-401→/login.
- Sidebar has 3 states: global nav → server-scoped (`/servers/:id`, engine-specific tabs) → database-scoped (`/databases/:key`, SQL, MongoDB, or Redis tabs). Tab state lives in URL search params (`validateSearch`).
- UI primitives in `components/ui.tsx`: Button/Input/Select/Field/Card/Badge/StatusDot/Table/Modal/Empty/PageHeader/Stat/SkeletonRows. Theme tokens in `index.css` `@theme`.
- Design: dense dark dev-tool, single green accent (#3ddc84), mono for data. No gradients/AI-purple.

## Security invariants

- Never return `adminPasswordEnc`/`dbPasswordEnc`/`keyHash`/`passwordHash`; never log passwords, full conn strings, or raw generated keys.
- Secrets are supplied via env or generated into private files in the data volume. `.env` is gitignored; `.env.example` has the shape.
- Server delete rejected if non-deprovisioned databases remain; `pg_`/`nagadb_`-prefixed database keys refused.
- MongoDB document writes require the database's `databases:write` scope and are rejected when the registered server is read-only; `_id` cannot be changed.

## graphify

This repo has a persistent knowledge graph in `graphify-out/` (`graph.json`, `graph.html`, `GRAPH_REPORT.md`).

- Before answering codebase/architecture questions, check `graphify-out/graph.json` first instead of re-reading every file. Use `/graphify query "<question>"`, `/graphify path A B`, or `/graphify explain X` to navigate it.
- After making code changes, refresh the graph: run `/graphify . --update` (incremental, re-extracts only changed files). For code-only changes the update is AST-based and needs no LLM extraction.
- If `graphify-out/` is missing, rebuild with `/graphify .`
- Python is `python` on this machine (Windows). Run pipeline steps via script files with `if __name__ == "__main__"` guards — inline `python -c` and PowerShell quoting break, and graphify's multiprocessing requires the guard.

## Not built yet

Stripe billing (checkout/portal/webhook, orgs have `stripe_*` cols ready), drizzle-kit migrations, Postgres registry dialect, email delivery/password reset, MongoDB dump imports, Redis ACL management/backups/imports.


## Conventions

- Person names are always rendered as Last name + First name.
- Dates are displayed as dd/mm/yyyy or dd-mm-yyyy.

