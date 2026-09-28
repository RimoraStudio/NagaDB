export const SCOPES = [
  "*",
  "servers:read",
  "servers:write",
  "servers:create",
  "databases:read",
  "databases:write",
  "imports:read",
  "imports:write",
  "clients:read",
  "clients:write",
  "users:read",
  "users:write",
  "users:credentials",
  "users:roles",
  "users:admin",
  "users:scopes",
  "billing:read",
  "billing:write",
  "audit:read",
  "secrets:read",
] as const;

export type ScopeName = (typeof SCOPES)[number];

/** A scope may carry a resource filter: "databases:write@server:<id>" or "databases:write@db:<key>" */
export type Scope = `${ScopeName}` | `${ScopeName}@server:${string}` | `${ScopeName}@db:${string}`;

const GLOBAL_SCOPES: ScopeName[] = [
  "servers:create", "clients:read", "clients:write", "users:read", "users:write", "users:credentials", "users:roles", "users:admin", "users:scopes",
  "billing:read", "billing:write", "audit:read",
];

export function parseScope(raw: string): { name: ScopeName; serverId?: string; dbKey?: string } {
  const server = raw.match(/^([^@]+)@server:([^@]+)$/);
  if (server) return { name: server[1] as ScopeName, serverId: server[2] };
  const database = raw.match(/^([^@]+)@db:([^@]+)$/);
  if (database) return { name: database[1] as ScopeName, dbKey: database[2] };
  return { name: raw as ScopeName };
}

export function isValidScope(raw: string): boolean {
  if (raw === "*") return true;
  const parsed = parseScope(raw);
  if (!SCOPES.includes(parsed.name) || parsed.name === "*") return false;
  if (!parsed.serverId && !parsed.dbKey) return raw === parsed.name;
  if (GLOBAL_SCOPES.includes(parsed.name)) return false;
  if (parsed.serverId)
    return ["servers:read", "servers:write", "databases:read", "databases:write", "imports:read", "imports:write"].includes(parsed.name) &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(parsed.serverId);
  return ["databases:read", "databases:write", "imports:read", "imports:write"].includes(parsed.name) &&
    /^[a-z][a-z0-9_-]{0,62}$/.test(parsed.dbKey!);
}

export function scopeAllows(
  granted: string[],
  required: ScopeName,
  target?: { serverId?: string; dbKey?: string },
): boolean {
  if (granted.includes("*")) return true;
  return granted.some((raw) => {
    if (!isValidScope(raw)) return false;
    const parsed = parseScope(raw);
    if (GLOBAL_SCOPES.includes(required)) return parsed.name === required && !parsed.serverId && !parsed.dbKey;
    const [grantResource, grantAction] = parsed.name.split(":");
    const [requiredResource, requiredAction] = required.split(":");
    const serverMatches = !parsed.serverId || parsed.serverId === target?.serverId;
    const databaseMatches = !parsed.dbKey || parsed.dbKey === target?.dbKey;
    if (!serverMatches || !databaseMatches) return false;
    if (parsed.name === required) return true;
    const containsResource =
      (grantResource === "servers" && ["databases", "imports"].includes(requiredResource)) ||
      (grantResource === "databases" && requiredResource === "imports");
    if (containsResource) return grantAction === "write" || (grantAction === "read" && requiredAction === "read");
    return grantResource === requiredResource && grantAction === "write" && requiredAction === "read";
  });
}

export const ROLE_SCOPES: Record<"owner" | "admin" | "member" | "viewer" | "billing", ScopeName[]> = {
  owner: ["*"],
  admin: [
    "servers:read", "servers:write", "servers:create", "databases:read", "databases:write", "imports:read", "imports:write",
    "clients:read", "clients:write", "users:read", "users:write", "users:credentials", "users:roles",
    "audit:read", "secrets:read", "billing:read",
  ],
  member: ["servers:create"],
  viewer: ["servers:read", "databases:read", "imports:read"],
  billing: ["billing:read", "billing:write", "audit:read"],
};

export function canDelegateScope(granted: string[], scope: string): boolean {
  if (!isValidScope(scope) || scope === "*") return false;
  const [name, resource] = scope.split("@", 2);
  const target = resource?.startsWith("server:")
    ? { serverId: resource.slice(7) }
    : resource?.startsWith("db:")
      ? { dbKey: resource.slice(3) }
      : undefined;
  return scopeAllows(granted, name as ScopeName, target);
}

export function canAssignRole(granted: string[], role: string): boolean {
  if (!(role in ROLE_SCOPES) || !scopeAllows(granted, "users:roles")) return false;
  if (role === "owner" && !granted.includes("*")) return false;
  if ((role === "owner" || role === "admin") && !scopeAllows(granted, "users:admin")) return false;
  return role === "owner" || ROLE_SCOPES[role as keyof typeof ROLE_SCOPES].every((scope) => scopeAllows(granted, scope));
}
