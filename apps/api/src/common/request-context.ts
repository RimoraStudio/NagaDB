import { ROLE_SCOPES, isValidScope } from "@nagadb/shared";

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

export function scopesForRole(role: string, extra: string[] = []): string[] {
  const base = ROLE_SCOPES[role as keyof typeof ROLE_SCOPES] ?? ROLE_SCOPES.viewer;
  return [...base, ...extra.filter((scope) => scope !== "*" && isValidScope(scope))];
}
