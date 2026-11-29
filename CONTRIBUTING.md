# Contributing to NagaDB

NagaDB is source-available under the Business Source License (see `LICENSE`).
Contributions are welcome — bug fixes, engine adapters, docs, and features.

## Setup

```bash
cp .env.example .env          # optionally set NAGADB_SECRET_KEY (64 hex chars)
pnpm install
pnpm --filter @nagadb/shared build
pnpm dev                    # api :4100, web :4101
```

`NAGADB_EDITION=community` runs the self-hosted edition while developing.

## Conventions

- Read `AGENTS.md` first — it documents the architecture invariants
  (auth model, scopes, registry, engine adapter surface).
- Follow existing code style: TypeScript, compact, no narrating comments.
- Engine adapters live in `apps/api/src/engine/` — one file per engine,
  capability-gated via `packages/shared/src/engines.ts`.
- Registry schema changes go in `apps/api/src/registry/schema.ts` **plus**
  a guarded `ALTER`/`CREATE IF NOT EXISTS` in `db.ts` bootstrap.
- Never return encrypted or hashed fields (`*PasswordEnc`, `keyHash`,
  `passwordHash`). Audit every mutation via `AuditService.log`.

## Verify before you PR

```bash
pnpm --filter @nagadb/shared build
npx tsc --noEmit          # in apps/api
npx tsc -b                # in apps/web
pnpm test                 # vitest
```

## What to work on

Check `FEATURES.md` and issues labeled `good first issue`. New database
engines (MongoDB, Redis/Valkey, ClickHouse) are the highest-leverage
contribution — the adapter surface is a single file.

## Contributor License

By submitting a pull request you agree that your contribution may be
distributed under the BSL and, on the Change Date, the Change License.
