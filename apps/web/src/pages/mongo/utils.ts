import { toast } from "sonner";
import type { MongoConnection } from "./types";

export function prettyDocument(document: string) {
  try {
    return JSON.stringify(JSON.parse(document), null, 2);
  } catch {
    return document;
  }
}

export function formatJson(value: string) {
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    toast.error("Can't format invalid JSON");
    return undefined;
  }
}

export async function copyText(value: string, label: string) {
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable");
    await navigator.clipboard.writeText(value);
    toast.success(label);
  } catch {
    toast.error("Couldn't copy to clipboard", { description: "Allow clipboard access and try again." });
  }
}

export function formatBytes(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const unitIndex = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  const amount = value / 1024 ** unitIndex;
  return `${amount.toLocaleString(undefined, { maximumFractionDigits: unitIndex === 0 ? 0 : 1 })} ${units[unitIndex]}`;
}

export function mongoConnectionUri(connection: MongoConnection) {
  const srv = connection.mongoOptions?.srv === true;
  const host = connection.host?.includes(":") && !connection.host.startsWith("[")
    ? `[${connection.host}]:${connection.port}`
    : `${connection.host}:${connection.port}`;
  const hosts = srv
    ? connection.host
    : connection.mongoOptions?.hosts?.length
    ? connection.mongoOptions.hosts.join(",")
    : host;
  const params = new URLSearchParams({ authSource: connection.authSource ?? connection.database });
  if (connection.ssl && connection.ssl !== "disable") {
    params.set("tls", "true");
    if (connection.ssl === "require") params.set("tlsAllowInvalidCertificates", "true");
  }
  if (connection.mongoOptions?.replicaSet) params.set("replicaSet", connection.mongoOptions.replicaSet);
  return `mongodb${srv ? "+srv" : ""}://${encodeURIComponent(connection.user)}:${encodeURIComponent(connection.password)}@${hosts}/${encodeURIComponent(connection.database)}?${params}`;
}
