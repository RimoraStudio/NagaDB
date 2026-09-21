import { describe, expect, it } from "vitest";
import { PLANS, PLAN_LIMITS, PLAN_PRICES } from "./plans";

const LIMIT_KEYS = [
  "maxServers",
  "maxDatabases",
  "maxSeats",
  "maxApiClients",
  "maxImportsPerMonth",
  "auditRetentionDays",
  "maxConcurrentImports",
] as const;

const FEATURE_KEYS = ["imports", "perServerScoping", "ssoOidc", "ssoSaml", "auditExport", "webhooks"] as const;

describe("PLAN_LIMITS", () => {
  it("has an entry for every plan", () => {
    expect(Object.keys(PLAN_LIMITS).sort()).toEqual([...PLANS].sort());
    expect(Object.keys(PLAN_PRICES).sort()).toEqual([...PLANS].sort());
  });

  it("every plan has the full limits + features shape", () => {
    for (const plan of PLANS) {
      const limits = PLAN_LIMITS[plan];
      expect(Object.keys(limits).sort()).toEqual([...LIMIT_KEYS, "features"].sort());
      for (const k of LIMIT_KEYS) expect(typeof limits[k]).toBe("number");
      expect(Object.keys(limits.features).sort()).toEqual([...FEATURE_KEYS].sort());
      for (const k of FEATURE_KEYS) expect(typeof limits.features[k]).toBe("boolean");
    }
  });

  it("free tier is the most restrictive", () => {
    expect(PLAN_LIMITS.free.maxServers).toBe(1);
    expect(PLAN_LIMITS.free.features.perServerScoping).toBe(false);
    for (const k of LIMIT_KEYS) {
      expect(PLAN_LIMITS.team[k]).toBeGreaterThanOrEqual(PLAN_LIMITS.free[k]);
      expect(PLAN_LIMITS.business[k]).toBeGreaterThanOrEqual(PLAN_LIMITS.team[k]);
    }
  });

  it("enterprise is unlimited and fully featured", () => {
    const ent = PLAN_LIMITS.enterprise;
    expect(ent.maxServers).toBe(Number.MAX_SAFE_INTEGER);
    for (const k of FEATURE_KEYS) expect(ent.features[k]).toBe(true);
    expect(PLAN_PRICES.enterprise).toBe(-1);
  });
});
