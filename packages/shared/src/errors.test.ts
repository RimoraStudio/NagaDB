import { describe, expect, it } from "vitest";
import { ApiError, ERROR_CODES } from "./errors";

describe("ApiError", () => {
  it("is an Error carrying status and code", () => {
    const err = new ApiError(403, "FORBIDDEN", "nope");
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(403);
    expect(err.code).toBe("FORBIDDEN");
    expect(err.message).toBe("nope");
  });
});

describe("ERROR_CODES", () => {
  it("contains the codes the API relies on", () => {
    for (const code of [
      "UNAUTHORIZED",
      "FORBIDDEN",
      "VALIDATION_ERROR",
      "PLAN_LIMIT",
      "DATABASE_NOT_FOUND",
      "TARGET_NOT_EMPTY",
      "IMPORT_IN_PROGRESS",
      "NO_SERVER_CONFIGURED",
      "FEATURE_GATED",
    ]) {
      expect(ERROR_CODES).toContain(code);
    }
  });

  it("has no duplicates", () => {
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
  });
});
