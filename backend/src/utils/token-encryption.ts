import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const prefix = "oauth:v1:";

export function checkTokenEncryptionKey(): Buffer | undefined {
  const value = process.env.OAUTH_TOKEN_KEY;
  if (!value && process.env.NODE_ENV !== "production") return undefined;
  if (!value || !/^[0-9a-f]{64}$/i.test(value)) throw new Error("OAUTH_TOKEN_KEY must be a 32-byte hex key");
  return Buffer.from(value, "hex");
}

export function decryptToken(value: string): string {
  if (!value || !value.startsWith(prefix)) return value; // Legacy rows during migration.
  const key = checkTokenEncryptionKey();
  if (!key) throw new Error("Missing OAuth token encryption key");
  const payload = Buffer.from(value.slice(prefix.length), "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, payload.subarray(0, 12));
  decipher.setAuthTag(payload.subarray(12, 28));
  return Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString("utf8");
}

export function encryptToken(value: string): string {
  if (!value) return value;
  if (value.startsWith(prefix)) {
    decryptToken(value); // Validate ciphertext that is being copied or used in a query.
    return value;
  }
  const key = checkTokenEncryptionKey();
  if (!key) return value; // Local development without persisted credentials.
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return prefix + Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString("base64");
}

export const tokenField = { type: String, get: decryptToken, set: encryptToken };
