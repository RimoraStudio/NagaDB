# NagaDB Control Plane — Feature List (Open Source)

Everything the OSS version ships. Organized by domain, tagged by milestone:
**[v0.1]** headless core · **[v0.2]** dashboard + users · **[v0.3]** ops polish · **[v0.4+]** future

---

## Servers

- [v0.1] Register a Postgres server (name, host, port, admin creds, SSL mode, is-default)
- [v0.1] Connection test before saving — reject unreachable/bad-cred/under-privileged servers
- [v0.1] List servers with status + database count
- [v0.1] Update server (re-tests connection if host/creds change)
- [v0.1] Delete server — refused while active databases exist (`SERVER_IN_USE`)
- [v0.1] Manual re-test endpoint (`POST /v1/servers/:id/test`) returning version, latency, db/user counts
- [v0.1] List real databases on a server (`pg_database`) joined with registry to label database ownership
- [v0.1] List real roles on a server (`pg_roles`) labeled by database ownership
- [v0.3] Orphans view — databases/roles on the server that the registry doesn't know about
- [v0.3] Per-server health tracking (`status`, `last_seen_at`) via periodic check

## databases (provisioning)

- [v0.1] One-call database provision: database + dedicated role + password (`POST /v1/databases {key}`)
- [v0.1] Idempotent create — same key returns existing database (retry-safe)
- [v0.1] Resumable state machine: `provisioning`/`active`/`deprovisioning`/`deprovisioned`/`failed`
- [v0.1] `name_key` normalization + uniqueness (prevents `a-b`/`a_b` identifier collisions)
- [v0.1] Optional server targeting via `serverId`; falls back to default server
- [v0.1] database deprovision: terminate connections → drop DB → drop role (with `REASSIGN/DROP OWNED` fallback)
- [v0.1] Password rotation (`POST /v1/databases/:key/rotate`) — immediate, returns new password once
- [v0.1] List/detail databases — passwords never included
- [v0.1] Best-effort cleanup on partial provision failure
- [v0.3] database filters in list API (`serverId`, `status`)

## Databases & roles (direct ops)

- [v0.1] Create database on a registered server (optional owner)
- [v0.1] Drop database — confirmation-guarded
- [v0.1] Create db user with password + per-database privilege grants
- [v0.1] Rotate db user password
- [v0.3] Grant/revoke privileges on existing users (`databases: [{name, privileges}]` patch)

## Import

- [v0.2] Import an existing database into a blank one via source connection string
- [v0.2] Async job model — `running`/`completed`/`failed`/`canceled`, progress stats, pollable
- [v0.2] `pg_dump | pg_restore --no-owner --no-privileges` subprocess pipeline
- [v0.2] Target safety: must exist, must be empty, can't be system/registry DBs
- [v0.2] Cancel running job
- [v0.2] Concurrency cap (`IMPORT_CONCURRENCY`), one job per target
- [v0.2] Source creds used once, never stored (only `source_host` persisted)

## Auth & permissions

- [v0.1] API clients: `x-api-key: ndb_...` header, hashed storage, create/revoke
- [v0.1] Scopes: `*`, `servers:read/write`, `databases:read/write`, `databases:write`, `imports:read/write`, `audit:read`
- [v0.1] Per-server scope filter (`databases:write@server:<id>`)
- [v0.1] Bootstrap admin key from `NAGADB_ADMIN_KEY` env
- [v0.2] Dashboard users: local email/password auth, session/JWT
- [v0.2] Fixed roles: `admin` (full) / `viewer` (read-only)
- [v0.1] Failed auth audit-logged; `401`/`403` distinction

## Audit

- [v0.1] Audit log for every mutating action + auth failures (actor, action, target, detail, timestamp)
- [v0.1] Queryable via API (`action`, `target`, `actor`, `limit` filters)
- [v0.1] Retention policy (10k rows / 90 days, configurable)

## Security

- [v0.1] AES-256-GCM encryption for server admin creds + database passwords (random nonce, prepended)
- [v0.1] Passwords returned only at creation/rotation — never in list/detail
- [v0.1] Identifier validation + double-quoting (injection boundary); values parameterized
- [v0.1] No passwords/conn strings in logs; secrets scrubbed from import job errors
- [v0.1] `.env.example`, no secrets in repo

## API & ops

- [v0.1] REST API `/v1`, consistent `{error, code}` shape, typed error codes
- [v0.1] `GET /v1/health`
- [v0.1] `GET /v1/metrics` — per-server db count, size, connections (3s timeout, never hangs)
- [v0.1] Docker image + docker-compose for local dev
- [v0.1] Vitest + testcontainers suite (real Postgres)
- [v0.3] Postgres registry option (`DATABASE_URL`) alongside SQLite
- [v0.4+] Event webhooks (`database.provisioned` etc.) — extension point for external tooling
- [v0.4+] MySQL engine

## Dashboard (UI)

- [v0.2] Login, admin/viewer modes
- [v0.2] Servers: list, register form, test button, databases/users tabs, delete
- [v0.2] databases: list with status badges, provision form (server dropdown), rotate, deprovision
- [v0.2] Imports: start form (server + blank db + source URL), live job progress
- [v0.2] API clients + users management pages
- [v0.2] Audit log viewer with filters
- [v0.3] Metrics page

## Explicitly out (product tier — see product.md)

SSO/SAML/SCIM, orgs & teams, custom RBAC roles, audit export/retention beyond cap, backup orchestration, hosted offering, billing, server pools/placement rules.

