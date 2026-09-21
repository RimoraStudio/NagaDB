import type { ScopeName } from "@nagadb/shared";

export interface Caller {
  kind: "client" | "user";
  id: string;
  orgId: string;
  scopes: string[]; // role-derived base scopes + per-resource grants
  role?: string;
  email?: string;
  isAdmin?: boolean;
}

declare module "express" {
  interface Request {
    caller?: Caller;
  }
}

export const ADMIN_SCOPES = ["*"];
export const VIEWER_SCOPES: ScopeName[] = [
  "servers:read",
  "databases:read",
  "imports:read",
  "audit:read",
  "users:read",
  "clients:read",
];
export const MEMBER_SCOPES: ScopeName[] = [
  "servers:read",
  "databases:read",
  "databases:write",
  "imports:read",
  "imports:write",
  "users:read",
  "clients:read",
];
export const BILLING_SCOPES: ScopeName[] = ["billing:read", "billing:write", "users:read", "audit:read"];

/** Base scopes by role. `extra` adds per-resource grants like "databases:write@server:<id>" */
export function scopesForRole(role: string, extra: string[] = []): string[] {
  const base =
    role === "owner" || role === "admin"
      ? ADMIN_SCOPES
      : role === "member"
        ? MEMBER_SCOPES
        : role === "billing"
          ? BILLING_SCOPES
          : VIEWER_SCOPES;
  return [...base, ...extra];
}
