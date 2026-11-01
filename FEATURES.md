# Feature checklist

Status of the NagaDB control plane. `[x]` shipped, `[ ]` pending.

## Auth & orgs

- [x] Email/password auth (scrypt, session tokens)
- [x] API keys (`ndb_…`, hashed, scoped)
- [x] Roles → scopes (owner/admin/member/viewer/billing)
- [x] Per-resource scopes (`scope@server:<id>`, `scope@db:<key>`)
- [x] Multi-org accounts + org switcher (≤5 orgs per email)
- [x] Plans & limits (14-day Business trial)
- [x] Admin-created organization member invite links (one use, expiry, revoke; no email delivery)
- [ ] Email delivery / password reset flow
- [ ] Local payment billing (khmer local provider, replaces Stripe)

## Servers

- [x] Register Postgres server (admin creds, AES-256-GCM at rest)
- [x] Test connection (latency, counts, version)
- [x] Server overview (version, uptime, size, conn states, extensions)
- [x] Live charts: connections, commits/s, CPU, memory (`pg_read_file('/proc/*')`)
- [x] Persisted metrics (60s sampler, 24h retention, `/v1/servers/:id/metrics`)
- [x] Activity monitor (pg_stat_activity + terminate backend)
- [x] Ops catalog (diagnostics, sessions, maintenance, schema ops)
- [x] Roles + orphan detection
- [x] Provision/register database resource from server header (engine-native lifecycle)
- [x] Read-only mode per server (enforced: SQL, ops, mutations, grants)
- [x] Env tag per server (dev/staging/prod badges)
- [x] Extension manager (browse pg_available_extensions, enable/disable)
- [x] SSH host access (hosts module: connect/metrics via ssh2)
- [x] Host Postgres provisioning (docker install + `nagadb-pg` container, reuse flow, registers server)

## Databases

- [x] Provision / deprovision (resumable status flow)
- [x] Adopt unmanaged databases
- [x] Rename physical database
- [x] Rotate credentials, reveal on demand
- [x] Card-grid list, detail page
- [x] Branches: create (full/schema/empty), reset, delete, tree view
- [x] Schema diff (branch vs parent)
- [x] Connection dialog with per-database role picker
- [x] Backup on demand (`pg_dump` custom format, list + download)
- [x] Scheduled maintenance jobs (vacuum/analyze interval runner)
- [x] Import CSV into existing table
- [x] Scheduled backups (jobs support a `backup` kind, pg_dump to the backups dir)
- [x] Default daily backup on provision/adopt (7-day retention, keep 7)
- [x] Revert in place from a backup (restore to temp db, atomic name swap, pre-revert state kept as snapshot)
- [x] Snapshots: instant physical copies (CREATE DATABASE ... TEMPLATE), labeled, delete, missing detection
- [x] Instant revert from a snapshot (rename swap, current state preserved as auto-snapshot)
- [x] Query insights per database (pg_stat_statements top statements + commits/rollbacks/cache-hit/deadlocks)

## Database users / roles

- [x] Managed db users (distinct from platform users)
- [x] Levels: read / readwrite / all
- [x] Passwords encrypted, shown once, rotate + reveal endpoints
- [x] Cascade delete with database
- [x] Edit level (re-grant) on existing roles
- [x] Per-table grants (SELECT/INSERT/UPDATE/DELETE checkbox matrix)

## SQL editor

- [x] CodeMirror SQL editor
- [x] Run + row grid results, timing
- [x] EXPLAIN ANALYZE plan visualizer (collapsible node tree + raw view)
- [x] Saved queries (named, per server)
- [x] Query history (localStorage, 20, dedup) + server-side history
- [x] Export results as CSV / JSON / INSERT
- [x] Multiple query tabs (persisted per server+db)
- [x] Schema-aware autocomplete
- [x] SQL formatting
- [ ] Query result edit-in-place (needs PK detection)

## Table browser

- [x] Paginated rows, sort, filters, search
- [x] Cell edit + batch save, set null
- [x] JSON/JSONB cell editor (validate before save)
- [x] CSV / JSON / INSERT export (filtered + sorted, 10k cap)
- [x] CSV import (upload, header-validated, 10k cap)
- [x] Duplicate row
- [x] Copy selection as CSV/JSON/INSERT
- [x] Indexes list per table
- [x] Table designer (add/drop column)
- [x] Alter column (type, nullable, default)
- [x] DDL viewer
- [x] Objects browser (views, matviews, functions, triggers, sequences)
- [x] Create/drop schemas + tables
- [ ] ER diagram

## Imports

- [x] pg_dump/pg_restore imports (custom format, concurrency cap, empty-target gate)
- [x] Live import log streaming (`/v1/imports/:id/log`, password-scrubbed)
- [x] Cancel running imports

## Platform

- [x] Notifications (in-app bell, browser push, org webhooks w/ HMAC)
- [x] Webhook management UI (org settings)
- [x] Audit log (all mutations + auth failures)
- [x] Toasts for long ops (provision, branch, reset, deprovision)
- [x] Light/dark theme
- [x] Graphify architecture graph + AGENTS.md refresh rule
- [x] Community edition (multi-org, no billing)
- [x] Platform admin (/admin dashboard, registration gate)
- [x] Admin org detail (members/servers/databases/usage/payments, rename, plan, trial extend)
- [x] Manual billing (payments table, record payment, /admin/billing: plan counts, expiring trials, paid-until)
- [x] Admin broadcast announcement (org-wide notification to every org)
- [x] Maintenance mode (settings-gated 503 MAINTENANCE for non-admins, /v1/meta flag + web banner)
- [x] Admin system page (process/memory/registry stats, table counts)
- [x] Admin user sessions (list + revoke all)
- [x] Tests (Vitest: shared + api, 42 tests)
- [x] Drizzle-kit migration config + baseline
- [ ] Postgres registry dialect (registry currently SQLite)
- [ ] Integration tests (Testcontainers)

## Multi-engine (roadmap)

- [x] Engine dispatch (`engineFor`, capability flags in shared)
- [x] MySQL/MariaDB adapter (full surface: dbs, users, grants, tables, SQL, ops)
- [x] MongoDB adapter (server health/inventory, adopted databases, native document CRUD, managed database provisioning with database-scoped users, full logical-copy branches; imports gated)
- [x] Redis adapter (logical DB registration/adoption, key browser, string create/edit/rename, scoped command console; no flush or ACL management)
- [ ] ClickHouse adapter
- [x] Engine selector in server registration
