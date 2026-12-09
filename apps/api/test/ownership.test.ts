import { describe, expect, it } from "vitest";
import { alterOwnerSql } from "../src/engine/postgres";

describe("adoption ownership transfer", () => {
  it("builds an ALTER ... OWNER TO statement for every supported relation kind", () => {
    expect(alterOwnerSql("r", "public", "orders", "ndb_orders_user")).toBe(
      'ALTER TABLE "public"."orders" OWNER TO "ndb_orders_user"',
    );
    expect(alterOwnerSql("p", "public", "events", "app")).toBe(
      'ALTER TABLE "public"."events" OWNER TO "app"',
    );
    expect(alterOwnerSql("v", "public", "open_orders", "app")).toBe(
      'ALTER VIEW "public"."open_orders" OWNER TO "app"',
    );
    expect(alterOwnerSql("m", "public", "daily_totals", "app")).toBe(
      'ALTER MATERIALIZED VIEW "public"."daily_totals" OWNER TO "app"',
    );
    expect(alterOwnerSql("S", "public", "orders_id_seq", "app")).toBe(
      'ALTER SEQUENCE "public"."orders_id_seq" OWNER TO "app"',
    );
    expect(alterOwnerSql("f", "public", "remote_orders", "app")).toBe(
      'ALTER FOREIGN TABLE "public"."remote_orders" OWNER TO "app"',
    );
  });

  it("rejects unknown relation kinds and unsafe identifiers", () => {
    expect(() => alterOwnerSql("x", "public", "orders", "app")).toThrow("unsupported relation kind");
    expect(() => alterOwnerSql("r", 'public".x', "orders", "app")).toThrow("invalid identifier");
    expect(() => alterOwnerSql("r", "public", "orders\x00", "app")).toThrow("invalid identifier");
  });
});
