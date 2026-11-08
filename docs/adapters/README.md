# Database adapter guide

NagaDB groups engines by their native data model. A common control-plane shell does not mean every engine has SQL-style databases, roles, tables, backups, or provisioning.

## Implemented adapters

| Engine | Adapter module | Model | Resource semantics | Current surface |
|---|---|---|---|---|
| PostgreSQL | `apps/api/src/engine/postgres.ts` | Relational | NagaDB can provision a database and managed role | SQL, schemas, tables, operations, SQL branches, backups, physical snapshots, insights |
| MySQL | `apps/api/src/engine/mysql.ts` | Relational | NagaDB can provision a database and managed user | SQL and relational operations; logical full/schema-only/empty branches of base tables |
| MariaDB | `apps/api/src/engine/mysql.ts` | Relational | Shares the MySQL adapter | Same adapter surface as MySQL, subject to MariaDB compatibility and privileges |
| MongoDB | `apps/api/src/engine/mongodb.ts` | Document | Provisioning creates a DB/initial collection/user; adoption leaves remote data and users unchanged; branches are full logical copies | Collections, indexes, paginated Extended JSON documents, database-scoped users |
| Redis | `apps/api/src/engine/redis.ts` | Key-value | Registration/adoption maps a NagaDB resource to a logical DB index; no Redis DB create/drop | Keyspace inventory, cursor scan, bounded previews, string writes, scoped command console |

Read the engine-specific guide before adding UI, API, or lifecycle behavior:

- [PostgreSQL](postgres.md)
- [MySQL](mysql.md)
- [MariaDB](mariadb.md)
- [MongoDB](mongodb.md)
- [Redis](redis.md)
- [Planned engines](planned-engines.md)

## Adapter architecture

- `packages/shared/src/engines.ts` is the engine registry: IDs, model/surface metadata, support status, and advertised capabilities.
- `apps/api/src/engine/index.ts` dispatches implemented adapters. SQL-compatible adapters share the SQL operation contract; MongoDB and Redis expose native operations and gate unsupported calls.
- `apps/api/src/modules/servers` owns org-scoped server records, credentials, and server diagnostics.
- `apps/api/src/modules/databases` owns org-scoped NagaDB resource registrations and shared authorization. Engine-specific lifecycle steps branch only where semantics differ.
- `apps/web/src/Layout.tsx` selects engine-native navigation. `ServerDetail.tsx` and `DatabaseDetail.tsx` delegate to engine-specific modules when the shared SQL workflow does not fit.

## Contribution rules

1. Implement and test the adapter before marking an engine supported.
2. Use the engine's native concepts; do not emulate SQL operations that the engine does not provide.
3. Treat provisioning, adoption, and unregistering as different operations. Never make unregistering destructive by default.
4. Keep org ownership and database/server scopes enforced in controllers, even when an engine-specific UI hides an operation.
5. Publish only capabilities actually wired end-to-end. A driver function or catalog entry alone is not feature support.
6. Add or update the engine guide when changing adapter behavior, permissions, connection options, or lifecycle semantics.

## Verification

From the repository root, build shared types before the API, then run:

```sh
pnpm --filter @nagadb/shared build
pnpm --filter @nagadb/api exec tsc --noEmit
pnpm --filter @nagadb/web exec tsc -b
```

For an end-to-end check, use a disposable server and confirm connect/test, inventory, read/write scope enforcement, and safe unregister behavior for that engine. Do not use production credentials in adapter smoke tests.
