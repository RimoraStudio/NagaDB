import { describe, expect, it } from "vitest";
import { scopesForRole } from "../src/common/request-context";

describe("scopesForRole", () => {
  it("only owners get the wildcard; admins do not get billing writes", () => {
    expect(scopesForRole("owner")).toEqual(["*"]);
    expect(scopesForRole("admin")).not.toContain("*");
    expect(scopesForRole("admin")).toContain("users:write");
    expect(scopesForRole("admin")).not.toContain("billing:write");
  });

  it("member can register servers but starts with no server or database access", () => {
    const scopes = scopesForRole("member");
    expect(scopes).toEqual(["servers:create"]);
    expect(scopes).not.toContain("servers:read");
    expect(scopes).not.toContain("databases:read");
    expect(scopes).not.toContain("databases:write");
  });

  it("viewer is read-only", () => {
    const scopes = scopesForRole("viewer");
    expect(scopes.length).toBeGreaterThan(0);
    expect(scopes.every((s) => s.endsWith(":read"))).toBe(true);
  });

  it("billing is billing-scoped only", () => {
    const scopes = scopesForRole("billing");
    expect(scopes).toContain("billing:write");
    expect(scopes).not.toContain("databases:read");
    expect(scopes).not.toContain("servers:read");
  });

  it("unknown roles fall back to viewer", () => {
    expect(scopesForRole("bogus")).toEqual(scopesForRole("viewer"));
  });

  it("appends only valid extra resource grants", () => {
    const grant = "databases:write@server:00000000-0000-4000-8000-000000000001";
    const scopes = scopesForRole("viewer", [grant, "*@db:mydb"]);
    expect(scopes).toContain(grant);
    expect(scopes).not.toContain("*@db:mydb");
  });
});
