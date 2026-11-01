import { ApiError } from "./errors";

/**
 * Engine capabilities saved on the registered server. SQL engines probe admin
 * privileges with role flags and scratch operations. Engines that cannot probe
 * reliably advertise supported workflows and surface actual permission errors
 * when an operation runs. `null` means never probed; gates treat unknown as
 * permissive and let the engine error surface instead.
 */
export interface ServerCapabilities {
  /** superuser-equivalent admin role */
  superuser: boolean;
  /** CREATE DATABASE */
  createDatabase: boolean;
  /** DROP DATABASE */
  dropDatabase: boolean;
  /** ALTER DATABASE RENAME — always false on mysql */
  renameDatabase: boolean;
  /** CREATE/ALTER/DROP role (or CREATE USER on mysql) */
  manageRoles: boolean;
  /** physical clone (CREATE DATABASE TEMPLATE / table copy). Blocked on most managed Postgres (Neon et al.) */
  cloneDatabase: boolean;
  /** pg_terminate_backend / KILL on other sessions' connections */
  terminateBackends: boolean;
}

export const CAPABILITY_LABELS: Record<keyof ServerCapabilities, string> = {
  superuser: "superuser",
  createDatabase: "create databases",
  dropDatabase: "drop databases",
  renameDatabase: "rename databases",
  manageRoles: "manage roles",
  cloneDatabase: "clone databases",
  terminateBackends: "terminate connections",
};

export function parseCapabilities(json: string | null | undefined): ServerCapabilities | null {
  if (!json) return null;
  try {
    const c = JSON.parse(json);
    return c && typeof c === "object" ? (c as ServerCapabilities) : null;
  } catch {
    return null;
  }
}

/** Throws FEATURE_GATED when the probed capability is known to be false. Unknown (unprobed) stays permissive. */
export function assertCapability(
  server: { capabilities?: string | null },
  cap: keyof ServerCapabilities,
  action: string,
) {
  const c = parseCapabilities(server.capabilities);
  if (c && c[cap] === false)
    throw new ApiError(422, "FEATURE_GATED", `the server admin role cannot ${action}`);
}
