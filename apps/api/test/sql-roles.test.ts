import { describe, expect, it } from "vitest";
import { managedSqlRole, unmanagedSqlRole } from "../src/modules/servers/sql-roles";

describe("SQL workbench role selection", () => {
  const owner = { name: "app_owner", password: "owner-secret" };
  const reader = { name: "report_reader", password: "reader-secret" };

  it("defaults managed databases to their owner and allows only registered database users", () => {
    expect(managedSqlRole(owner, [reader])).toBe(owner);
    expect(managedSqlRole(owner, [reader], "report_reader")).toBe(reader);
  });

  it("rejects arbitrary roles, including privileged server roles, for managed databases", () => {
    expect(() => managedSqlRole(owner, [reader], "postgres")).toThrow("role is not available");
  });

  it("allows only the configured admin role for unmanaged databases", () => {
    const admin = { name: "nagadb_admin", password: "admin-secret" };
    expect(unmanagedSqlRole(admin, "nagadb_admin")).toBe(admin);
    expect(() => unmanagedSqlRole(admin, "postgres")).toThrow("configured server role");
  });
});
