# Redis adapter

- **Implementation:** `apps/api/src/engine/redis.ts`
- **Model:** key-value
- **Default port:** 6379
**Connection schemes:** `redis://` and `rediss://`

## Redis terminology

- A **Redis instance/server** is a running Redis service at an endpoint. NagaDB registers endpoints; it does not create Redis infrastructure.
- A **logical DB** is a numbered keyspace selected by a Redis client. Standalone Redis commonly has DB 0–15 by default, configurable by the Redis operator. Redis Cluster supports only DB 0.
- Logical DBs share the same process, memory pool, configuration, and credentials. They are not separate instances or security boundaries. ACLs can scope commands and key patterns, but do not turn each logical DB into an independently managed SQL database.
- Redis does not expose SQL-style `CREATE DATABASE` / `DROP DATABASE` lifecycle operations.

## NagaDB resource semantics

A NagaDB Redis database resource maps its friendly org-scoped key to one numeric logical DB index. Registration verifies that the index is available; an empty DB can be registered, while a populated DB should be adopted. If no index is sent by a client, the API may choose the first empty, unregistered index.

Unregistering/deprovisioning a Redis resource **never issues `FLUSHDB` or deletes Redis keys**. Redis resources have no per-database user/password; they use the registered server credentials. The key browser uses database-level NagaDB read scope when opened from a registered resource.

## Supported surface

- Connectivity test (`PING`) and Redis version/health information.
- Logical DB catalog, key/expiry counts, client count, memory, command rate, and cache hit ratio when INFO fields are available.
- Cursor-based `SCAN` with bounded count and glob match; each result includes a bounded, type-specific value preview. Registered database pages provide a two-column key/value table, inline string-key creation, and inline editing for string values up to 64 KB; edits preserve the existing TTL and creates never overwrite existing keys. Structured Redis values remain available through the command console.
- One-command-per-submission request/response console. Mutations require database write scope; scripting and server-wide operations require server scope; destructive commands require explicit confirmation. `SELECT`, blocking/streaming commands, and attempts to move/copy keys into a different logical DB are blocked. Arguments and results are not written to audit logs; only the command name and outcome are recorded.
- ACL management, backups, imports, and SQL/schema/table operations are not implemented. Redis writes are available through the command console, not the key-browser preview. `FLUSHDB` requires database-write scope and confirmation; `FLUSHALL` requires server-write scope and confirmation. There is no separate flush workflow in the key browser.

INFO/CONFIG restrictions from a Redis ACL may limit catalog detail. Never treat a display limit as proof that an index is physically absent; the adapter validates selection before registration.

## Connection and security notes

- Example local URL: `redis://default:redis-dev@localhost:6379`.
- `rediss://` enables TLS; `redis://` uses plaintext unless the server configuration says otherwise.
- Never return/log Redis passwords or full connection URLs.
- The Redis logical DB picker is convenience, not tenant isolation. For hard isolation, use separate Redis services; for lighter isolation, configure carefully scoped ACL users and key prefixes.
- Browser previews are bounded and read-only. Do not silently add value writes or flush actions.

## UI workflow

- **Server detail:** Redis-specific overview (memory, keys, clients, throughput and populated keyspaces), logical database inventory, key browser, and settings. No PostgreSQL extensions, vacuum, or SQL operations.
- **Database detail:** dedicated Overview, cursor-paginated Keys & values, and Command console tabs. Keep summary metrics on Overview rather than repeating them above the key table. Do not show SQL tabs, roles, branches, or physical database deletion controls.
- **Inventory actions:** register an empty index or adopt an existing one; show the numeric index, key count, expiry count, and whether NagaDB manages it.
