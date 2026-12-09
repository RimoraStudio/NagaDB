# Changelog

Notable changes to NagaDB are recorded here. Released versions are published as release notes; add the new version section before creating its `vX.Y.Z` tag.

## [Unreleased]

### Changed
- MongoDB and Redis database operations moved into dedicated surface services with a shared `database-context.ts`; the engine-specific seam no longer lives entirely in `DatabasesService`. No API or behaviour changes.

## [1.16.1] - 2026-12-09

### Fixed
- Tables created through NagaDB's table designer are now owned by the database's managed role instead of the admin (`postgres`) account, matching adopted/provisioned ownership. MySQL/MariaDB have no object ownership and are unchanged.

## [1.16.0] - 2026-12-09

### Added
- Adoption now takes a `credentialMode` for databases previously managed by NagaDB. `"new"` creates a separate `ndb_<key>_uN` owner, transfers object ownership to it and re-grants the previous `ndb_<key>_user`, so the old password keeps working (no downtime). `"reuse"` resets the existing role (previous behaviour). The adopt dialog defaults to `"new"` and explains both.
- `nextManagedRoleName()` allocates collision-free managed role names.

### Fixed
- Clearer adoption rejections that name the database and reason.

## [1.15.1] - 2026-12-09

### Fixed
- Adoption rejections now name the database and say why: invalid identifier, NagaDB snapshot/rollback internals, reserved prefix, or a NagaDB-managed name that needs 1.15.0+ to re-adopt.
- The in-app changelog falls back to the newest released notes when the running dev build's version has no section.
- `FEATURES.md` version aligned to the current release.

### Changed
- The published compose uses `ghcr.io/rimorastudio/nagadb:${NAGADB_VERSION:-latest}`, so upgrades no longer require editing the image line; `release/README.md` documents the pinned-tag behaviour.

## [1.15.0] - 2026-12-09

### Added
- PostgreSQL adoption now transfers ownership of existing tables, views, materialized views, sequences and foreign tables to the managed role, so adopted databases can be altered and dropped by that role instead of only read and written. Objects the admin cannot reassign are reported instead of aborting adoption.

### Changed
- Metrics sampling, backup scheduling, billing polling and audit retention now run through a single `SchedulerService` with overlap protection; `NAGADB_BACKGROUND_WORKERS=off` lets extra API replicas serve HTTP only.
- Each engine adapter is checked against a shared `EngineCore` contract at compile time, and MySQL/MariaDB now report per-database metrics.

## [1.14.0] - 2026-12-09

### Added
- Re-adopting a database left behind by an earlier NagaDB install (`ndb_<key>_db` with its `ndb_<key>_user` login) now restores the original key and reuses the existing credential, resetting its password, instead of refusing the name or creating a duplicate role.

## [1.13.3] - 2026-11-29

### Improved
- Table browsing no longer performs an exact row count on every page load; pagination uses a bounded page fetch and `hasMore`.

### Security
- Generated startup secrets are saved to private files instead of being printed to logs.

### Release
- Tightened environment-file handling, CI permissions, and release/deployment documentation.

## [1.13.2] - 2026-11-08

### Fixed
- DNS lookup failures for registered database servers now return `SERVER_UNREACHABLE` instead of exposing raw resolver errors as `INTERNAL`.

### Documentation
- Aligned the README, feature checklist, adapter guides, and landing page with the implemented engine-specific capabilities and limitations.

## [1.13.1] - 2026-11-02

### Release
- Version metadata only; no code changes since v1.13.0.

## [1.13.0] - 2026-11-01

### Added
- Native MongoDB provisioning/adoption, database-scoped users, collection/index/document workflows, and full logical-copy branches; MongoDB imports remain gated.
- Native Redis logical-DB registration/adoption, key browser, bounded value previews, string create/edit/rename, and a scoped command console.
- Admin-created, expiring, one-use organization member invite links with revocation and account matching; invite email delivery is not included.
- A loopback-only PostgreSQL/MongoDB showcase and shared local-development setup with seeded demo data.
- Engine-native MongoDB and Redis server/database workspaces, plus a refreshed control-plane layout and design-system reference.

### Fixed
- Redis scripting and server-wide command families now require the appropriate server scope and confirmation, and Redis logical-DB registration is no longer blocked by SQL database capabilities.
- MongoDB read-only servers now reject destructive database deprovisioning; managed credentials must be removed before a main database is marked deprovisioned, and deprovisioned branch rows can be reused.
- MongoDB SRV connection strings are preserved through server registration, passed to the driver for DNS discovery, and shown as SRV URIs in the connection panel.
- Organization invite acceptance rechecks seat limits within the membership transaction.
- Database creation controls now use the API's `databases:write` authorization scope.

## [1.12.2] - 2026-11-01

### Fixed
- Dialogs and confirmation popups now stay within the viewport and scroll internally on smaller screens.
- External database details and custom menus now wrap long values and reposition or constrain themselves to the viewport.

### Improved
- Added restrained popup transitions, keyboard focus handling, and reduced-motion support.

## [1.12.1] - 2026-10-31

### Fixed
- Newly provisioned PostgreSQL databases now grant managed roles access to existing tables and sequences, including sequence updates.
- Default privileges now cover objects created by `postgres` migrations; provisioning reports a clear error when the configured admin cannot manage those defaults.

## [1.12.0] - 2026-10-31

### Added
- A version-aware self-hosted update notice and an in-app changelog view.
- SQL workbench role selection, limited to the configured server role or roles managed for the selected database.
- A destructive database delete action with scoped authorization and branch-safety checks.
- PostgreSQL integration tests and a release workflow that verifies tests and builds before publishing.

### Fixed
- PostgreSQL database inventory and metrics no longer include the default `postgres` database or NagaDB snapshot/restore/rollback databases.
- Custom imports and backup restores into managed databases now run as the managed database role, so restored objects are owned by that role.
