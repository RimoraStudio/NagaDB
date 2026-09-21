export const SCOPES = [
  "*",
  "servers:read",
  "servers:write",
  "databases:read",
  "databases:write",
  "imports:read",
  "imports:write",
  "clients:read",
  "clients:write",
  "users:read",
  "users:write",
  "billing:read",
  "billing:write",
  "audit:read",
  "secrets:read",
] as const;

export type ScopeName = (typeof SCOPES)[number];

/** A scope may carry a resource filter: "databases:write@server:<id>" or "databases:write@db:<key>" */
export type Scope = `${ScopeName}` | `${ScopeName}@server:${string}` | `${ScopeName}@db:${string}`;

const GLOBAL_SCOPES: ScopeName[] = ["clients:read", "clients:write", "users:read", "users:write", "billing:read", "billing:write", "audit:read"];

export function parseScope(raw: string): { name: ScopeName; serverId?: string; dbKey?: string } {
  const at = raw.indexOf("@server:");
  if (at !== -1) return { name: raw.slice(0, at) as ScopeName, serverId: raw.slice(at + 8) };
  const dt = raw.indexOf("@db:");
  if (dt !== -1) return { name: raw.slice(0, dt) as ScopeName, dbKey: raw.slice(dt + 4) };
  return { name: raw as ScopeName };
}

export function scopeAllows(
  granted: string[],
  required: ScopeName,
  target?: { serverId?: string; dbKey?: string },
): boolean {
  return granted.some((g) => {
    const p = parseScope(g);
    if (p.name === "*") return true;
    if (p.name !== required) return false;
    if (GLOBAL_SCOPES.includes(required)) return true;
    // unscoped grant covers everything
    if (!p.serverId && !p.dbKey) return true;
    if (p.serverId) return p.serverId === target?.serverId;
    if (p.dbKey) return p.dbKey === target?.dbKey;
    return false;
  });
}
