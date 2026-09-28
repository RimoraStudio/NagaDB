import { describe, expect, it } from "vitest";
import { canAssignRole, canDelegateScope, parseScope, scopeAllows } from "./scopes";

describe("parseScope", () => {
  it("parses a plain scope", () => {
    expect(parseScope("databases:read")).toEqual({ name: "databases:read" });
  });

  it("parses a server-scoped grant", () => {
    expect(parseScope("databases:write@server:srv_1")).toEqual({ name: "databases:write", serverId: "srv_1" });
  });

  it("parses a db-scoped grant", () => {
    expect(parseScope("databases:read@db:mydb")).toEqual({ name: "databases:read", dbKey: "mydb" });
  });
});

describe("scopeAllows", () => {
  it("wildcard grants everything", () => {
    expect(scopeAllows(["*"], "billing:write")).toBe(true);
    expect(scopeAllows(["*"], "databases:write", { serverId: "s1" })).toBe(true);
  });

  it("exact match grants the scope", () => {
    expect(scopeAllows(["servers:read"], "servers:read")).toBe(true);
  });

  it("denies unrelated scopes", () => {
    expect(scopeAllows(["servers:read"], "servers:write")).toBe(false);
    expect(scopeAllows(["databases:read"], "servers:read")).toBe(false);
    expect(scopeAllows([], "servers:read")).toBe(false);
  });

  it("unscoped grant covers any target", () => {
    expect(scopeAllows(["databases:write"], "databases:write", { serverId: "s1" })).toBe(true);
    expect(scopeAllows(["databases:read"], "databases:read", { dbKey: "k1" })).toBe(true);
  });

  it("server-scoped grant matches only that server", () => {
    const s1 = "00000000-0000-4000-8000-000000000001";
    const s2 = "00000000-0000-4000-8000-000000000002";
    const grants = [`databases:write@server:${s1}`];
    expect(scopeAllows(grants, "databases:write", { serverId: s1 })).toBe(true);
    expect(scopeAllows(grants, "databases:write", { serverId: s2 })).toBe(false);
    expect(scopeAllows(grants, "databases:write")).toBe(false);
  });

  it("db-scoped grant matches only that db key", () => {
    const grants = ["databases:read@db:k1"];
    expect(scopeAllows(grants, "databases:read", { dbKey: "k1" })).toBe(true);
    expect(scopeAllows(grants, "databases:read", { dbKey: "k2" })).toBe(false);
  });

  it("resource grant on one kind does not match the other", () => {
    expect(scopeAllows(["databases:read@db:k1"], "databases:read", { serverId: "k1" })).toBe(false);
    expect(scopeAllows(["databases:read@server:s1"], "databases:read", { dbKey: "s1" })).toBe(false);
  });

  it("resource grant does not leak into a different scope", () => {
    expect(scopeAllows(["databases:write@server:s1"], "servers:write", { serverId: "s1" })).toBe(false);
  });

  it("resource filters never grant global scopes", () => {
    expect(scopeAllows(["users:read@server:s1"], "users:read")).toBe(false);
    expect(scopeAllows(["billing:read@db:k1"], "billing:read")).toBe(false);
  });

  it("server grants cascade to every database on that server", () => {
    const serverId = "00000000-0000-4000-8000-000000000001";
    const otherServerId = "00000000-0000-4000-8000-000000000002";
    const read = [`servers:read@server:${serverId}`];
    const write = [`servers:write@server:${serverId}`];
    expect(scopeAllows(read, "databases:read", { serverId, dbKey: "alpha" })).toBe(true);
    expect(scopeAllows(read, "imports:read", { serverId, dbKey: "alpha" })).toBe(true);
    expect(scopeAllows(read, "databases:write", { serverId, dbKey: "alpha" })).toBe(false);
    expect(scopeAllows(write, "databases:write", { serverId, dbKey: "alpha" })).toBe(true);
    expect(scopeAllows(write, "imports:write", { serverId, dbKey: "alpha" })).toBe(true);
    expect(scopeAllows(write, "databases:write", { serverId: otherServerId, dbKey: "alpha" })).toBe(false);
  });

  it("database grants remain limited to that database", () => {
    const scopes = ["databases:read@db:alpha", "databases:write@db:alpha"];
    expect(scopeAllows(scopes, "databases:read", { serverId: "00000000-0000-4000-8000-000000000001", dbKey: "alpha" })).toBe(true);
    expect(scopeAllows(scopes, "databases:read", { serverId: "00000000-0000-4000-8000-000000000001", dbKey: "beta" })).toBe(false);
    expect(scopeAllows(scopes, "servers:read", { serverId: "00000000-0000-4000-8000-000000000001" })).toBe(false);
  });

  it("only an exact wildcard grants every scope", () => {
    expect(scopeAllows(["*@server:00000000-0000-4000-8000-000000000000"], "billing:write")).toBe(false);
    expect(scopeAllows(["*@db:mydb"], "users:write")).toBe(false);
  });

  it("rejects malformed and unknown grants", () => {
    expect(scopeAllows(["root"], "servers:write")).toBe(false);
    expect(scopeAllows(["databases:write@server:s1"], "databases:write", { serverId: "s1" })).toBe(false);
  });

  it("any matching grant is sufficient", () => {
    const s1 = "00000000-0000-4000-8000-000000000001";
    const s2 = "00000000-0000-4000-8000-000000000002";
    const grants = ["servers:read", `databases:write@server:${s2}`];
    expect(scopeAllows(grants, "databases:write", { serverId: s2 })).toBe(true);
    expect(scopeAllows(grants, "databases:write", { serverId: s1 })).toBe(false);
  });

  it("constrains scope and role delegation to held permissions", () => {
    const admin = ["*"];
    const limited = ["users:roles", "users:write", "servers:read", "databases:read", "imports:read"];
    expect(canDelegateScope(limited, "servers:read")).toBe(true);
    expect(canDelegateScope(limited, "databases:write")).toBe(false);
    expect(canAssignRole(limited, "viewer")).toBe(true);
    expect(canAssignRole(limited, "member")).toBe(false);
    expect(canAssignRole(limited, "admin")).toBe(false);
    expect(canAssignRole(admin, "owner")).toBe(true);
  });
});
