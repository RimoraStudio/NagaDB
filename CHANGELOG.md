# Changelog

Notable changes to NagaDB are recorded here. Released versions are published as release notes; add the new version section before creating its `vX.Y.Z` tag.

## [Unreleased]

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
