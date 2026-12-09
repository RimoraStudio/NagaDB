# NagaDB architecture

How the editable seams are laid out, and what to touch when extending the product.

## Layers

```
apps/web (React) ──HTTP /v1──▶ apps/api (NestJS) ──▶ managed servers (pg/mysql/mariadb/mongo/redis)
                                      │
                                      └─▶ registry (libsql/SQLite via Drizzle)
packages/shared — zod schemas, scopes, plan limits, engine catalog, identifiers
```

- **Registry** — `apps/api/src/registry/{db,schema}.ts`. Every row is `org_id`-scoped. `migrate()` is additive bootstrap DDL; drizzle-kit migrations are still TODO.
- **Modules** — `apps/api/src/modules/<domain>/`: controller (HTTP + zod) → service (business rules) → engine adapter or registry. `databases/` is split by surface: `databases.service` (SQL lifecycle, backups, snapshots, credentials), `mongo-databases.service` (documents/collections/indexes), `redis-databases.service` (keys/commands); `database-context.ts` holds shared org-scoped lookup and connection construction.
- **Engine adapters** — `apps/api/src/engine/<engine>.ts`, dispatched by `engineFor(server.engine)`.
- **Shared contracts** — `packages/shared`: the single source of truth for scopes, plans, engine metadata and identifiers. Web and API both import it.

## Request path

1. `AuthGuard` resolves the caller (session or hashed API key) and enforces the route's `@RequireScope`, including resource scopes (`scope@server:<id>`, `scope@db:<key>`).
2. Controllers validate input with shared zod schemas and map to service calls.
3. Services apply org scoping, plan limits (`PlanService.assertCan`), and capability checks (`assertCapability`).
4. Engine adapters execute engine-native operations; unsupported operations throw `FEATURE_GATED`.

## Adapter contract

`engine/contracts.ts` declares `EngineCore` — the operations every adapter must provide:

```
testConnection, listDatabases, dbStats, serverInfo, serverStats
```

`engine/index.ts` registers each adapter against that type, so a missing core method fails `tsc` rather than throwing at runtime. `typeof postgres` remains the full SQL surface; document/key-value engines implement subsets and gate the rest.

## Adding an engine

1. Add the adapter module in `apps/api/src/engine/<engine>.ts` implementing `EngineCore` plus any surface-specific operations.
2. Register it in `engine/index.ts` (`IMPLS` + `ENGINE_CORE`).
3. Flip `supported: true` and fill `capabilities` in `packages/shared/src/engines.ts`.
4. Add a capability probe branch in `testConnection` (see `servers.service`).
5. Add web surface/tabs for the new data model, reusing the shared engine metadata.

The current weak points (tracked, not yet fixed):

- `databases.service.ts` still branches on engine identity heavily; splitting it per surface is the next structural step.
- `engineFor()` returns the Postgres surface type, so non-SQL adapters are cast; the `EngineCore` check covers the common methods only.
- Controller validation is inconsistent (`String(...)` in some admin/server routes).

## Background work & scaling

All periodic tasks register with `SchedulerService` (`modules/scheduler`): metrics sampling/janitor, backup scheduler, billing polling, audit retention. It owns the only `setInterval`, prevents overlapping runs, and honors `NAGADB_BACKGROUND_WORKERS=off` so additional API replicas can serve HTTP without duplicating jobs.

Still single-writer today: the libsql file, the in-process import concurrency cap, and the absence of a lease/leader lock. True multi-replica HA needs a registry-backed lock (or a worker role) plus the Postgres registry.

## Editions

`common/edition.ts` (`cloud` default, `community` opt-in). `PlanService.assertCan` is a no-op in community; `/v1/meta` exposes the edition and feature state so the web can hide billing surfaces. Billing (Stripe placeholders in `orgs`, manual `payments` records) attaches at `PlanService` and the billing module without touching engine or registry code.
