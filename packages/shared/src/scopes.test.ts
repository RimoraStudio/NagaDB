import { describe, expect, it } from "vitest";
import { parseScope, scopeAllows } from "./scopes";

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
    const grants = ["databases:write@server:s1"];
    expect(scopeAllows(grants, "databases:write", { serverId: "s1" })).toBe(true);
    expect(scopeAllows(grants, "databases:write", { serverId: "s2" })).toBe(false);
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

  it("global scopes ignore resource filters", () => {
    expect(scopeAllows(["users:read@server:s1"], "users:read")).toBe(true);
    expect(scopeAllows(["billing:read@db:k1"], "billing:read")).toBe(true);
  });

  it("any matching grant is sufficient", () => {
    const grants = ["servers:read", "databases:write@server:s2"];
    expect(scopeAllows(grants, "databases:write", { serverId: "s2" })).toBe(true);
    expect(scopeAllows(grants, "databases:write", { serverId: "s1" })).toBe(false);
  });
});
