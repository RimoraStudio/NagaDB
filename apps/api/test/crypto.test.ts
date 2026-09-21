import { beforeAll, describe, expect, it } from "vitest";

process.env.NAGADB_SECRET_KEY = "0123456789abcdef".repeat(4);

let crypto: typeof import("../src/common/crypto");

beforeAll(async () => {
  crypto = await import("../src/common/crypto");
});

describe("encrypt/decrypt", () => {
  it("round-trips plaintext", () => {
    const secret = "postgres://admin:p@ssw0rd@host:5432/db";
    expect(crypto.decrypt(crypto.encrypt(secret))).toBe(secret);
  });

  it("produces different ciphertext for the same input (random nonce)", () => {
    expect(crypto.encrypt("same")).not.toBe(crypto.encrypt("same"));
  });

  it("detects tampered ciphertext", () => {
    const buf = Buffer.from(crypto.encrypt("sensitive"), "base64");
    buf[buf.length - 1] ^= 0xff;
    expect(() => crypto.decrypt(buf.toString("base64"))).toThrow();
  });

  it("detects a tampered auth tag", () => {
    const buf = Buffer.from(crypto.encrypt("sensitive"), "base64");
    buf[12] ^= 0xff;
    expect(() => crypto.decrypt(buf.toString("base64"))).toThrow();
  });

  it("rejects garbage payloads", () => {
    expect(() => crypto.decrypt("not-valid!!")).toThrow();
  });
});

describe("hashPassword/verifyPassword", () => {
  it("verifies a correct password", () => {
    const stored = crypto.hashPassword("hunter2");
    expect(stored).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);
    expect(crypto.verifyPassword("hunter2", stored)).toBe(true);
  });

  it("rejects a wrong password", () => {
    const stored = crypto.hashPassword("hunter2");
    expect(crypto.verifyPassword("hunter3", stored)).toBe(false);
  });

  it("uses a random salt", () => {
    expect(crypto.hashPassword("x")).not.toBe(crypto.hashPassword("x"));
  });
});

describe("newPassword", () => {
  it("returns a base64url string", () => {
    const pw = crypto.newPassword();
    expect(pw).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(pw.length).toBeGreaterThanOrEqual(32);
  });
});
