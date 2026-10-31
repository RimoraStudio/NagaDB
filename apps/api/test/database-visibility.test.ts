import { describe, expect, it } from "vitest";
import { isHiddenPostgresDatabase, postgresUserDatabasePredicate } from "../src/engine/database-visibility";

describe("PostgreSQL user database visibility", () => {
  it("hides the default maintenance database and NagaDB's temporary physical databases", () => {
    for (const name of ["postgres", "ndb_snap_abc", "ndb_snap_cap_abc", "ndb_rb_abc", "ndb_rs_abc"])
      expect(isHiddenPostgresDatabase(name)).toBe(true);
  });

  it("keeps ordinary and managed application databases visible", () => {
    for (const name of ["app", "analytics", "ndb_app_db", "ndb_customer_2_db"])
      expect(isHiddenPostgresDatabase(name)).toBe(false);
  });

  it("builds the same visibility predicate for unqualified and aliased pg_database queries", () => {
    expect(postgresUserDatabasePredicate()).toContain("datname <> 'postgres'");
    expect(postgresUserDatabasePredicate("d")).toContain("d.datname !~ '^ndb_(snap|rb|rs)_' ".trim());
  });
});
