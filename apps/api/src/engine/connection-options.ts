import type { ServerConn } from "./postgres.js";

export function mongoOptionsFrom(value: string | null | undefined): ServerConn["mongoOptions"] {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    const hosts = Array.isArray(parsed.hosts) ? parsed.hosts.filter((host: unknown) => typeof host === "string") : undefined;
    return {
      ...(hosts?.length ? { hosts } : {}),
      ...(typeof parsed.authSource === "string" ? { authSource: parsed.authSource } : {}),
      ...(typeof parsed.replicaSet === "string" ? { replicaSet: parsed.replicaSet } : {}),
      ...(parsed.srv === true ? { srv: true } : {}),
    };
  } catch {
    return undefined;
  }
}
