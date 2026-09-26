import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { config } from "../config.js";

const ALG = "aes-256-gcm";
let cachedKey: Buffer | null = null;

function persistedKey(): string {
  const file = join(dirname(config.sqlitePath), "nagadb.key");
  try {
    const existing = readFileSync(file, "utf8").trim();
    if (existing) return existing;
  } catch {}
  const generated = randomBytes(32).toString("hex");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, generated, { mode: 0o600 });
  console.warn(`NAGADB_SECRET_KEY not set — generated one: ${generated}`);
  console.warn(`Persisted to ${file}. To move it to env, set NAGADB_SECRET_KEY to the value above and delete the file.`);
  return generated;
}

function key(): Buffer {
  if (cachedKey) return cachedKey;
  const raw = (config.secretKey ?? persistedKey()).trim();
  cachedKey = /^[0-9a-fA-F]{64}$/.test(raw)
    ? Buffer.from(raw, "hex")
    : createHash("sha256").update(raw).digest();
  return cachedKey;
}

/** AES-256-GCM, random 12-byte nonce prepended to ciphertext */
export function encrypt(plaintext: string): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv(ALG, key(), nonce);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([nonce, tag, enc]).toString("base64");
}

export function decrypt(payload: string): string {
  const buf = Buffer.from(payload, "base64");
  const nonce = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = createDecipheriv(ALG, key(), nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export function newPassword(): string {
  return randomBytes(24).toString("base64url");
}

export function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${scryptSync(pw, salt, 64).toString("hex")}`;
}

export function verifyPassword(pw: string, stored: string): boolean {
  const [saltHex, hashHex] = stored.split(":");
  const computed = scryptSync(pw, Buffer.from(saltHex, "hex"), 64);
  const storedBuf = Buffer.from(hashHex ?? "", "hex");
  return storedBuf.length === computed.length && timingSafeEqual(computed, storedBuf);
}
