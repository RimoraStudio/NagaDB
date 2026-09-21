import { describe, expect, it } from "vitest";
import { scopesForRole } from "../src/common/request-context";

describe("scopesForRole", () => {
  it("owner and admin get the wildcard", () => {
    expect(scopesForRole("owner")).toEqual(["*"]);
    expect(scopesForRole("admin")).toEqual(["*"]);
  });

  it("member gets infra read/write but no users/clients/billing write", () => {
    const scopes = scopesForRole("member");
    expect(scopes).toContain("databases:write");
    expect(scopes).toContain("servers:read");
    expect(scopes).not.toContain("servers:write");
    expect(scopes).not.toContain("users:write");
    expect(scopes).not.toContain("billing:read");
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

  it("appends extra resource grants", () => {
    const scopes = scopesForRole("viewer", ["databases:write@server:s1"]);
    expect(scopes[scopes.length - 1]).toBe("databases:write@server:s1");
  });
});
