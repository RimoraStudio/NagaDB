# MongoDB adapter

- **Implementation:** `apps/api/src/engine/mongodb.ts`
- **Model:** document
- **Default port:** 27017
**Connection schemes:** `mongodb://`, seed-list `mongodb://`, and DNS-SRV `mongodb+srv://`

## Resource model

NagaDB can provision a managed MongoDB database by creating its initial collection and a database-scoped `readWrite` user. Adoption records an existing database without changing its data or users. An adopted database can remain on the registered server credentials until an operator explicitly sets up its NagaDB-managed connection user. A database left behind by an earlier NagaDB install (`ndb_<key>_db`) is recognised on re-adoption: its original key is restored and its `ndb_<key>_user` account is reused with a reset password. With `credentialMode: "new"` a separate `ndb_<key>_uN` user is created and the previous account keeps its password. NagaDB does not create a SQL backup job for MongoDB.

Seed-list hosts, `replicaSet`, `authSource`, and SRV mode are preserved. Atlas SRV records are resolved by the MongoDB driver. Managed MongoDB users are authenticated against their database; the registered server credentials are used for adapter operations.

## Supported surface

- Connection test, server health, and database inventory.
- Provisioning and adoption of databases; full logical-copy branches for ordinary collections/documents/indexes.
- Collection inventory, indexes and statistics, and paginated Extended JSON document reads.
- Insert, replace, and delete document endpoints, subject to database write scope and server read-only status.
- Database-scoped user creation, level changes, password rotation/reveal, and deletion.
- Exact-match filters only; operator keys are rejected. `_id` cannot be changed. Document previews/writes are bounded.

Dump imports and SQL/table operations are gated. Views and special collections are not copied by branches.

## Connection and security notes

- Atlas database users are distinct from Atlas website accounts.
- Reserved URI credential characters must be percent-encoded. Prefer the structured fields when possible.
- `authSource` defaults to `admin` unless preserved from the connection URI.
- Never log the complete URI, password, or returned document credentials. Map authentication errors to `AUTH_FAILED` and permission errors to `INSUFFICIENT_PRIVILEGE`.

## UI workflow

Server navigation is overview, databases, and settings. A database resource opens the document-native collection/document browser, not SQL tabs. Read-only servers and viewers must not receive document write controls.
