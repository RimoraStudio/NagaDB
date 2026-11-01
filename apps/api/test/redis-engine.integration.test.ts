import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "redis";
import { randomUUID } from "node:crypto";

const url = process.env.TEST_REDIS_URL;
const parsed = url ? new URL(url) : undefined;
if (process.env.REQUIRE_ADAPTER_INTEGRATION === "1" && !url)
  throw new Error("REQUIRE_ADAPTER_INTEGRATION=1 requires TEST_REDIS_URL");

describe.skipIf(!parsed)("Redis engine integration", () => {
  const conn = {
    host: parsed?.hostname ?? "localhost",
    port: Number(parsed?.port || 6379),
    adminUser: decodeURIComponent(parsed?.username ?? ""),
    adminPassword: decodeURIComponent(parsed?.password ?? ""),
    ssl: parsed?.protocol === "rediss:" ? "require" : "disable",
  };
  const prefix = `ndb_it_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const source = `${prefix}:source`;
  const renamed = `${prefix}:renamed`;
  const occupied = `${prefix}:occupied`;
  let engine: typeof import("../src/engine/redis");

  beforeAll(async () => {
    engine = await import("../src/engine/redis");
  });

  afterAll(async () => {
    if (!parsed) return;
    const client = createClient({
      username: conn.adminUser || undefined,
      password: conn.adminPassword || undefined,
      socket: { host: conn.host, port: conn.port, ...(conn.ssl !== "disable" ? { tls: true as const } : {}) },
    });
    client.on("error", () => {});
    try {
      await client.connect();
      await client.del(source, renamed, occupied);
    } catch {
      // The integration endpoint may have become unavailable during cleanup.
    } finally {
      if (client.isOpen) await client.quit().catch(() => client.disconnect());
    }
  });

  it("connects, scans and safely creates, edits and renames keys without losing TTL", async () => {
    expect((await engine.testConnection(conn)).ok).toBe(true);
    await engine.createStringKey(conn, 0, source, "before");
    await engine.executeCommand(conn, 0, ["EXPIRE", source, "120"]);
    await engine.createStringKey(conn, 0, occupied, "keep");

    const scan = await engine.scanKeys(conn, 0, "0", `${prefix}:*`, 100);
    expect(scan.keys.map((entry) => entry.key)).toEqual(expect.arrayContaining([source, occupied]));
    await engine.updateStringKey(conn, 0, source, "after");
    expect((await engine.readKey(conn, 0, source)).value).toBe("after");
    expect((await engine.renameKey(conn, 0, source, renamed)).renamed).toBe(true);
    expect((await engine.readKey(conn, 0, renamed)).value).toBe("after");
    expect((await engine.readKey(conn, 0, renamed)).ttlSeconds).toBeGreaterThan(0);
    await expect(engine.renameKey(conn, 0, renamed, occupied)).rejects.toMatchObject({ status: 409 });
    await expect(engine.createStringKey(conn, 0, occupied, "overwrite")).rejects.toMatchObject({ status: 409 });
    expect((await engine.readKey(conn, 0, occupied)).value).toBe("keep");
  });
});
