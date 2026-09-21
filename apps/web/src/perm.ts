import { useQuery } from "@tanstack/react-query";
import { scopeAllows, type ScopeName } from "@nagadb/shared";
import { get } from "./api";

export function useCan(scope: ScopeName, target?: { serverId?: string; dbKey?: string }) {
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: () => get("/v1/auth/me") });
  return scopeAllows(me?.caller?.scopes ?? [], scope, target);
}
