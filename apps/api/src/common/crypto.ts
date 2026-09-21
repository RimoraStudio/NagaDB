import { createCipheriv, createDecipheriv, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { config } from "../config.js";

const ALG = "aes-256-gcm";
let cachedKey: Buffer | null = null;

function key(): Buffer {
  if (cachedKey) return cachedKey;
  if (!config.secretKey) throw new Error("NAGADB_SECRET_KEY required");
  cachedKey = Buffer.from(config.secretKey, "hex");
  if (cachedKey.length !== 32) throw new Error("NAGADB_SECRET_KEY must be 64 hex chars");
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
