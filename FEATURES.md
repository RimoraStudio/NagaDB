# Feature status

Status of NagaDB **v1.13.2**. `[x]` means implemented; `[ ]` means not shipped. Engine-specific availability and limitations are called out below rather than implied to be universal.

## Supported engines

- [x] PostgreSQL
- [x] MySQL
- [x] MariaDB (uses the MySQL adapter)
- [x] MongoDB
- [x] Redis
- [ ] Oracle, SQL Server, Snowflake, Databricks, IBM Db2, Cassandra, and other engines without implemented adapters

## Accounts, organizations, and access

- [x] Email/password accounts and revocable sessions
- [x] Multiple organizations per account and organization switcher
- [x] Organization roles: owner, admin, member, viewer, and billing
- [x] Direct, team, server, and database scopes; server grants cascade to resources on that server
- [x] Scoped API keys; API key secrets are hashed, and API-key callers are never platform admins
- [x] Admin-created one-use member invite links with expiry, revocation, and existing-account matching
- [x] Platform-admin password reset and session revocation
- [ ] Self-service password reset, invitation email delivery, and general outbound email

## Servers and hosts

- [x] Register PostgreSQL, MySQL, MariaDB, MongoDB, and Redis servers with engine-specific connection options
- [x] Test connections and show engine-specific health, inventory, and capability data
- [x] Probe and surface PostgreSQL/MySQL server privileges; gate operations when a probed capability is unavailable
- [x] Read-only server mode and environment labels
- [x] Persist server metrics at 60-second intervals and database metrics at 5-minute intervals, with up to 7 days of history; available metrics vary by engine
- [x] SSH host registration, connection test, and Linux `/proc` host metrics
- [x] SSH provisioning/reuse of a Docker-based PostgreSQL 16 container; no general-purpose multi-engine host provisioner

## Relational SQL workflows

Available for PostgreSQL, MySQL, and MariaDB where supported by the engine and the configured server privileges:

- [x] Provision/adopt databases and manage database users, passwords, and grants
- [x] SQL workbench with query tabs, saved queries, history, formatting, schema-aware autocomplete, and EXPLAIN plans
- [x] Browse schemas, tables, columns, indexes, supported objects, and DDL
- [x] Paginated table browsing, filtering, sorting, row edits, batch saves, null handling, JSON cell editing, and row duplication
- [x] CSV import into a table and CSV/JSON/INSERT exports
- [x] Table/schema design and supported schema operations
- [x] Database and server activity/maintenance operations where the adapter implements them
- [x] Logical branch, reset, and schema-diff workflows where supported; copying semantics differ by engine
- [ ] Editing SQL workbench query-result cells in place
- [ ] ER diagrams

### PostgreSQL-specific workflows

- [x] Full, schema-only, and empty branches; physical snapshots and in-place revert
- [x] `pg_dump`/`pg_restore` exports, imports, backups, and restores
- [x] Scheduled backups with local retention and optional configured offload command
- [x] Query insights using `pg_stat_database` and `pg_stat_statements` when available
- [x] PostgreSQL extension and activity tools where server privileges permit

### MySQL/MariaDB limitations

- [x] Full branches copy base-table structures and rows; schema-only branches copy base-table definitions; empty branches create an empty database
- [ ] PostgreSQL-style physical snapshots, backup/restore, and NagaDB dump imports
- [ ] MySQL/MariaDB dump import and backup workflows

## MongoDB workflows

- [x] Provision a database with an initial collection and managed database-scoped user, or adopt without modifying remote data/users
- [x] Browse collections, collection statistics, indexes, and paginated Extended JSON documents
- [x] Insert, replace, and delete documents; exact-match filters reject MongoDB query operators, and `_id` is immutable
- [x] Create, update, rotate, reveal, and remove database-scoped users
- [x] Full logical-copy branches of ordinary collections, documents, and indexes
- [ ] MongoDB dump imports and backups
- [ ] Branching of views and special collection types

## Redis workflows

- [x] Register an empty logical DB index or adopt a populated index; unregistering never deletes its keys
- [x] Browse keys using cursor-based scans and bounded, type-specific previews
- [x] Create string keys, edit string values while preserving TTL, and rename keys
- [x] Run a request/response command console with database/server scope checks; destructive commands require confirmation
- [ ] Redis ACL management, backups, and imports
- [ ] A dedicated key-browser flush workflow; `FLUSHDB` and `FLUSHALL` are available only through the scoped, confirmed command console

## Platform, operations, and billing

- [x] Audit history for operational/security events with plan-based retention
- [x] In-app and browser notifications; organization webhooks use HMAC-SHA256 signatures
- [x] Scheduled SQL maintenance jobs where supported; PostgreSQL backup jobs
- [x] Platform-admin dashboard for organizations, users, servers, databases, payments, plans, audit, and system health
- [x] Registration controls, default plan, maintenance mode/message, and organization-wide broadcasts
- [x] Cloud-edition plan limits for servers, databases, seats, API keys, monthly imports, and audit retention; administrators can override plan limits
- [x] New organizations receive a 14-day Business trial in the cloud edition
- [x] Bakong KHQR checkout with optional automatic verification; operators can also record and manage manual payments
- [x] Community edition is self-hosted, multi-organization, and disables billing/plan enforcement; the first registered user becomes platform admin if none exists
- [ ] OIDC/SAML sign-in and audit-log export; plan metadata exists, but these product workflows are not implemented
- [ ] Automatic recurring billing and general-purpose billing-provider integrations

## Build and test status

- [x] Vitest unit tests for shared packages and API behavior
- [x] Opt-in real-server adapter integration suites for all five supported engines; each skips unless its test URL is configured
- [ ] Testcontainers-based integration runner or mandatory database-backed test run in the default test command
- [x] Drizzle SQLite config and baseline exist; application startup still uses the registry bootstrap DDL
- [ ] PostgreSQL registry dialect and a production schema-migration rollout pipeline

See [`docs/adapters/`](docs/adapters/README.md) for engine-specific semantics and [`docs/adapters/testing.md`](docs/adapters/testing.md) for the opt-in integration gate.
