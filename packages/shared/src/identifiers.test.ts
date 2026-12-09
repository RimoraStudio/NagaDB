import { describe, expect, it } from "vitest";
import { DATABASE_KEY_RE, DB_IDENT_RE, IDENT_RE, OBJ_NAME_RE, managedDbKey, nameKey, nextManagedRoleName, quoteDbIdent, quoteIdent } from "./identifiers";

describe("nameKey", () => {
  it("lowercases and replaces dashes, dots and spaces with underscores", () => {
    expect(nameKey("My-DB Key")).toBe("my_db_key");
    expect(nameKey("PROD")).toBe("prod");
    expect(nameKey("a-b c_d")).toBe("a_b_c_d");
    expect(nameKey("MRTJC-Mr.HR")).toBe("mrtjc_mr_hr");
  });
});

describe("nextManagedRoleName", () => {
  it("returns the next free managed role without colliding with existing ones", () => {
    expect(nextManagedRoleName("orders", [])).toBe("ndb_orders_u2");
    expect(nextManagedRoleName("orders", ["ndb_orders_user", "ndb_orders_u2"])).toBe("ndb_orders_u3");
  });
});

describe("managedDbKey", () => {
  it("recovers the key from a NagaDB-provisioned database name", () => {
    expect(managedDbKey("ndb_orders_db")).toBe("orders");
    expect(managedDbKey("ndb_my_shop_db")).toBe("my_shop");
    expect(managedDbKey(`ndb_${"x".repeat(30)}_db`)).toBe("x".repeat(30));
  });

  it("ignores names NagaDB did not provision", () => {
    for (const n of ["orders", "ndb_orders", "ndb_orders_db_backup", "ndb__db", "ndb_snap_cap_x", "xdb_orders_db", "ndb_Orders_db"]) {
      expect(managedDbKey(n), n).toBeNull();
    }
  });
});

describe("DATABASE_KEY_RE", () => {
  it("accepts valid keys", () => {
    for (const k of ["ab", "my-db", "my_db", "a1", "x".repeat(31)]) {
      expect(DATABASE_KEY_RE.test(k), k).toBe(true);
    }
  });

  it("rejects invalid keys", () => {
    for (const k of ["a", "1abc", "-abc", "ABC", "a b", "x".repeat(32), "a.b"]) {
      expect(DATABASE_KEY_RE.test(k), k).toBe(false);
    }
  });
});

describe("IDENT_RE", () => {
  it("accepts postgres-safe identifiers", () => {
    for (const id of ["a", "_x", "my_db1", "a".repeat(63)]) {
      expect(IDENT_RE.test(id), id).toBe(true);
    }
  });

  it("rejects unsafe identifiers", () => {
    for (const id of ["1a", "a-b", "a b", "A", "", "a".repeat(64), 'a"b']) {
      expect(IDENT_RE.test(id), id).toBe(false);
    }
  });
});

describe("quoteIdent", () => {
  it("quotes a valid identifier", () => {
    expect(quoteIdent("my_db")).toBe('"my_db"');
    expect(quoteIdent("updatedAt")).toBe('"updatedAt"');
    expect(quoteIdent("OrderItems")).toBe('"OrderItems"');
  });

  it("escapes embedded quotes instead of injecting", () => {
    expect(quoteIdent('x"; DROP TABLE users; --')).toBe('"x""; DROP TABLE users; --"');
  });

  it("throws on unusable identifiers", () => {
    expect(() => quoteIdent("")).toThrow(/invalid identifier/);
    expect(() => quoteIdent("a\0b")).toThrow(/invalid identifier/);
  });
});

describe("OBJ_NAME_RE", () => {
  it("accepts real-world object names", () => {
    for (const n of ["updatedAt", "OrderItems", "order-items", "user data", "a.b"]) {
      expect(OBJ_NAME_RE.test(n), n).toBe(true);
    }
  });

  it("rejects empty, quotes and control chars", () => {
    for (const n of ["", 'a"b', "a\0b", "a".repeat(64)]) {
      expect(OBJ_NAME_RE.test(n), n).toBe(false);
    }
  });
});

describe("quoteDbIdent", () => {
  it("quotes adopted physical names with case, dots and hyphens", () => {
    expect(quoteDbIdent("MRTJC-Mr.HR")).toBe('"MRTJC-Mr.HR"');
    expect(quoteDbIdent("ndb_app_db")).toBe('"ndb_app_db"');
  });

  it("still rejects quoting-unfriendly characters", () => {
    for (const id of ['a"b', "a b", "a;b", "a/b", "a%b", "a+b", "a(b", ""]) {
      expect(DB_IDENT_RE.test(id), id).toBe(false);
      expect(() => quoteDbIdent(id)).toThrow();
    }
    expect(DB_IDENT_RE.test("1abc")).toBe(false);
  });
});
