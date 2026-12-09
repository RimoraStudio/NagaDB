# PostgreSQL adapter

- **Implementation:** `apps/api/src/engine/postgres.ts`
- **Model:** relational SQL
- **Default port:** 5432
**Connection scheme:** `postgres://`

## Resource model

The registered PostgreSQL server is a cluster endpoint. A NagaDB database resource maps to a physical PostgreSQL database and a NagaDB-managed login role. Provisioning creates the database and role, grants the role access, records encrypted credentials, and schedules the default daily backup job. Provisioning and rotation return the new password; later reveal is available only through the permission-gated reveal endpoint.

Adoption registers an existing database and creates/grants a NagaDB-managed role; it does not create a new physical database. Existing tables, views, materialized views, sequences and foreign tables are re-owned by that role so it can alter and drop them, not just read and write. Tables created later through NagaDB's table designer are also owned by the managed role (not the admin account). Adoption takes `credentialMode: "new"` (create a separate `ndb_<key>_uN` owner and keep the previous account usable) or `"reuse"` (reset the existing `ndb_<key>_user` password). Objects the admin cannot reassign are reported rather than aborting adoption. A database left behind by an earlier NagaDB install (`ndb_<key>_db`) is recognised on re-adoption, restoring its original key and reusing its `ndb_<key>_user` role instead of creating a duplicate. Database names are quoted and validated, while SQL values are parameterized.

## Supported surface

- Connectivity test and server capability probes.
- Database and role inventory; schema, table, column, object, and row browsing.
- SQL console and the supported operation catalog.
- Database provisioning, adoption, rename, deprovision, branches/snapshots, and managed database users, subject to probed server privileges.
- PostgreSQL extensions and `pg_stat_database` / `pg_stat_statements` insights where available.
- `pg_dump` / `pg_restore` exports, imports, on-demand and scheduled backups, and physical snapshot workflows.

Unsupported privileges are represented by capability flags; do not assume the configured account is a superuser.

## Connection and security notes

- TLS modes are `disable`, `prefer`, `require`, and `verify-full` as normalized by the connection form.
- Server and database credentials are encrypted at rest. Never return or log encrypted/plaintext credentials in inventory responses.
- SQL identifiers are validated and quoted; values remain parameterized.
- Database deletion is destructive and must stay behind confirmation and capability checks.

## UI workflow

Server pages show cluster health and databases. Database pages expose relational tabs such as tables, schemas, SQL, branches, backups, and insights. These PostgreSQL-specific tabs must not be generalized to engines without those concepts.
