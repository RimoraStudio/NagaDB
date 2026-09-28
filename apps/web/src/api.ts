let token = localStorage.getItem("ndb_token");

export function setToken(t: string | null) {
  token = t;
  if (t) localStorage.setItem("ndb_token", t);
  else localStorage.removeItem("ndb_token");
}
export function getToken() {
  return token;
}

export async function api<T = any>(path: string, opts: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...opts,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(opts.headers ?? {}),
    },
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !path.includes("/auth/login")) {
      setToken(null);
      location.href = "/login";
    }
    throw Object.assign(new Error(body.error ?? "request failed"), { code: body.code, status: res.status });
  }
  return body;
}

let edition: "cloud" | "community" = "cloud";
let maintenance: { enabled: boolean; message: string } = { enabled: false, message: "" };
let registration: "open" | "invite" | "closed" = "open";

export async function initEdition() {
  try {
    const r = await fetch("/v1/meta");
    const body = await r.json();
    edition = body.edition === "community" ? "community" : "cloud";
    registration = body.registration === "invite" || body.registration === "closed" ? body.registration : "open";
    maintenance = {
      enabled: !!body.maintenance?.enabled,
      message: body.maintenance?.message ?? "",
    };
  } catch {
    edition = "cloud";
  }
}
export const getEdition = () => edition;
export const isCommunity = () => edition === "community";
export const getMaintenance = () => maintenance;
export const getRegistrationMode = () => registration;

export const get = <T = any>(p: string) => api<T>(p);
export const post = <T = any>(p: string, body?: unknown) =>
  api<T>(p, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
export const patch = <T = any>(p: string, body: unknown) => api<T>(p, { method: "PATCH", body: JSON.stringify(body) });
export const put = <T = any>(p: string, body: unknown) => api<T>(p, { method: "PUT", body: JSON.stringify(body) });
export const del = <T = any>(p: string, body?: unknown) =>
  api<T>(p, { method: "DELETE", body: body === undefined ? undefined : JSON.stringify(body) });
