# NagaDB — Release Checklist

Everything the product promises on the landing page, and where it stands.
Tags: **[done]** shipped · **[wip]** in progress · **[todo]** planned

---

## Core platform

- [done] Org model — everything `org_id`-scoped (servers, databases, users, api keys, imports, audit)
- [done] Dashboard users — email/password login, roles `owner`/`admin`/`member`/`viewer`
- [done] Persistent sessions — DB-backed tokens, expiry pruning
- [done] API clients — `ndb_` keys, hashed storage, create/revoke, `last_used_at`
- [done] Scoped keys — `servers:read/write`, `databases:read/write`, `imports:read/write`, `clients:read/write`, `users:read/write`, `audit:read`, per-server filter `scope@server:<id>`
- [done] Audit log — every mutation + auth failure, actor/action/target/detail, retention sweep
- [done] Secrets — AES-256-GCM at rest, passwords shown once, timing-safe compare, `NAGADB_ADMIN_KEY` bootstrap
- [done] Error contract — `{error, code}` shape, typed codes (`PLAN_LIMIT`, `DATABASE_NOT_FOUND`, …)

## Database servers

- [done] Register server with connection test + privilege check before save
- [done] Update / re-test / delete (blocked while live databases exist)
- [done] List real databases + roles, labeled by registry ownership
- [done] Server info, activity view, terminate backend
- [done] Orphan detection — `ndb_` databases/roles not in registry
- [done] Tables view, extensions list/create/drop, vacuum
- [done] Fleet metrics — db count, size, connections (30s poll)
- [done] One-call database provision — db + dedicated user + password, idempotent, resumable state machine
- [done] `name_key` normalization + per-org uniqueness
- [done] Password rotation, deprovision (terminate → drop db → drop role)
- [done] Raw ops — create/drop database, create user with privilege grants, rotate/drop user

## Imports

- [done] `pg_dump | pg_restore --no-owner --no-privileges` async jobs
- [done] Target safety — must exist, be empty, not a system/registry DB
- [done] Concurrency cap, one job per target, cancel
- [done] Source creds used once, never stored; stderr scrubbed
- [done] Completion/failure audit events

## Plans & billing

- [done] `PLAN_LIMITS` table — servers/databases/seats/clients/imports-per-month, audit retention, feature flags
- [done] Mutation-time enforcement → `402 PLAN_LIMIT`
- [done] Signup → 14-day Business trial; expired trial auto-downgrades to Free
- [done] Org usage endpoint + dashboard billing page
- [todo] Stripe checkout / portal / webhook (`stripe_*` columns ready)

## Engines & hosts

- [done] `servers.engine` column, engine recorded per server
- [done] Postgres engine — full ops coverage
- [todo] Engine abstraction — `Engine` interface + capability flags, dispatch on `server.engine`
- [todo] MySQL / MariaDB adapter (`mysql2`, `mysqldump` imports)
- [todo] MongoDB adapter (`mongodb` driver, `mongodump/mongorestore`)
- [todo] Redis / Valkey adapter (`ioredis`, ACL users, RDB snapshot)
- [todo] ClickHouse adapter (`@clickhouse/client`, `clickhouse-backup`)
- [todo] SQLite adapter (file-backed, attach/detach)
- [todo] Hosts module — SSH registration (`ssh2`), exec, CPU/mem/disk metrics, service control
- [todo] Web — engine selector in Add Server, hosts page, per-engine capability UI

## Web

- [done] Landing page at `/` — multi-engine positioning, API-first section, features grid, security, pricing, CTA
- [done] Dashboard under `/dashboard` — servers, databases, imports, members, API keys, billing, org, audit
- [done] Server detail tabs — overview / managed / all databases / roles / activity / orphans
- [done] Database detail tabs — overview / tables / imports
- [done] Org picker + switcher, logo + favicon
- [done] Design system — dark dev-tool theme, Geist + JetBrains Mono, `#3ddc84` accent, lucide icons

## Ops & quality

- [done] Dockerfile + docker-compose (dev Postgres profile)
- [done] graphify knowledge graph (`graphify-out/`) + AGENTS.md refresh rule
- [todo] Vitest + testcontainers suite (real Postgres)
- [todo] drizzle-kit migrations (bootstrap DDL is dev-only today)
- [todo] Postgres registry via `DATABASE_URL` (dialect swap)
- [todo] Health checker — periodic `status`/`last_seen_at` sweep
- [todo] Web — metrics page, audit export (Business gate)
- [todo] Event webhooks (`database.provisioned`, `import.completed`, …) — Business gate
- [todo] SSO (OIDC) Business / SAML+SCIM Enterprise
- [todo] Email + member invite flow
- [todo] Serve web bundle from API container in production image
