# MariaDB adapter

- **Implementation:** `apps/api/src/engine/mysql.ts` (shared with MySQL)
- **Model:** relational SQL
- **Default port:** 3306
**Connection scheme:** `mysql://`

## Resource model and support

MariaDB is a distinct engine ID in the product registry, but it dispatches to the MySQL adapter. It uses the same database/user provisioning, grants, inventory, SQL/object browsing, logical base-table branch operations, and operational functions documented in [MySQL](mysql.md). Keep its product label and engine ID distinct while avoiding a duplicate implementation.

Compatibility depends on the MariaDB version and granted privileges. Test operations against the actual server rather than assuming all MySQL features or syntax behave identically.

Branches copy base-table definitions and optionally rows; they are not physical snapshots and do not promise to copy every server object. The current NagaDB backup and import workflows are PostgreSQL-only. Do not present MySQL dump import, PostgreSQL snapshots, or PostgreSQL extensions as MariaDB features.

## Connection

Use the MySQL-compatible URI form, for example `mysql://user:password@host:3306/`. Credentials and full connection strings must never be logged or returned from inventory endpoints.
