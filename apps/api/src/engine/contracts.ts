import type { ServerConn } from "./postgres.js";

/**
 * The minimum surface every engine adapter must implement.
 *
 * `typeof postgres` remains the full SQL surface that the SQL services use,
 * but MongoDB and Redis only cover part of it. This contract is the common
 * denominator: if an adapter stops exposing one of these operations the
 * compiler rejects it where adapters are registered in `engine/index.ts`.
 *
 * Methods outside this contract (SQL workbench, snapshots, backups, document
 * or key-value operations) are surface-specific and must be gated with
 * `assertCapability`/`FEATURE_GATED` before use.
 */
export interface EngineCore {
  testConnection(conn: ServerConn): Promise<unknown>;
  listDatabases(conn: ServerConn): Promise<unknown>;
  dbStats(conn: ServerConn): Promise<unknown>;
  serverInfo(conn: ServerConn): Promise<unknown>;
  serverStats(conn: ServerConn): Promise<unknown>;
}
