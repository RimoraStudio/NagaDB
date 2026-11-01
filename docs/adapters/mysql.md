# MySQL adapter

- **Implementation:** `apps/api/src/engine/mysql.ts`
- **Model:** relational SQL
- **Default port:** 3306
**Connection scheme:** `mysql://`

## Resource model

NagaDB uses the same adapter for MySQL and MariaDB. A provisioned NagaDB database maps to a physical SQL database plus a managed login user with grants. Adoption registers an existing database and establishes NagaDB-managed access where the remote account permits it.

## Supported surface

The adapter provides connectivity/capability probes, database and role inventory, database and user lifecycle operations, grants, table/schema/object browsing, row browsing and mutation, SQL execution, activity, and supported maintenance operations. Exact operations depend on server version and probed privileges.

The API import workflow is currently PostgreSQL-only. Do not advertise `mysqldump` import/export as an available NagaDB workflow until it is wired end-to-end. There is no PostgreSQL-style snapshot/branch guarantee for this adapter.

## Connection and security notes

- Use `mysql://user:password@host:3306/` or the structured connection form.
- SSL behavior follows the selected connection mode; certificate verification is enabled for `verify-full`.
- Identifiers are validated/quoted and values are parameterized. Never log complete URLs or credentials.
- Grants are scoped to the managed database; a server admin account may have broader rights than the managed user.

## UI workflow

Use relational database surfaces only where the MySQL adapter actually implements the operation. Keep PostgreSQL-only extensions, statistics, backup, or snapshot labels hidden or explicitly gated.
