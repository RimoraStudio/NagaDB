# MySQL adapter

- **Implementation:** `apps/api/src/engine/mysql.ts`
- **Model:** relational SQL
- **Default port:** 3306
**Connection scheme:** `mysql://`

## Resource model

NagaDB uses the same adapter for MySQL and MariaDB. A provisioned NagaDB database maps to a physical SQL database plus a managed login user with grants. Adoption registers an existing database and establishes NagaDB-managed access where the remote account permits it. A database from an earlier NagaDB install (`ndb_<key>_db`) is recognised on re-adoption, restoring its original key and reusing its existing `ndb_<key>_user` login; `credentialMode: "new"` instead creates a separate `ndb_<key>_uN` user and leaves the previous account untouched.

## Supported surface

The adapter provides connectivity/capability probes, database and user inventory/lifecycle operations, grants, table/schema/object browsing, row browsing and mutation, SQL execution, activity, and supported maintenance operations. Exact operations depend on server version and probed privileges.

MySQL branches are logical copies: full branches copy base-table definitions and rows, schema-only branches copy base-table definitions, and empty branches create an empty database. Reset and schema diff are available. This does not promise a complete copy of every server object and is not a physical snapshot. Backups, restore, and dump imports are not implemented; the API import workflow is PostgreSQL-only.

## Connection and security notes

- Use `mysql://user:password@host:3306/` or the structured connection form.
- SSL behavior follows the selected connection mode; certificate verification is enabled for `verify-full`.
- Identifiers are validated/quoted and values are parameterized. Never log complete URLs or credentials.
- Grants are scoped to the managed database; a server admin account may have broader rights than the managed user.

## UI workflow

Use relational database surfaces only where the MySQL adapter actually implements the operation. Keep PostgreSQL-only extensions, statistics, backup, or snapshot labels hidden or explicitly gated.
