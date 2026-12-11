import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { AppConfig } from "../config";

const saltBytes = 16;
const passwordKeyBytes = 32;
const scryptOptions = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const passwordHashPattern = /^scrypt:v1:([0-9a-f]{32}):([0-9a-f]{64})$/;

export function hashPassword(password: string): string {
  const salt = randomBytes(saltBytes);
  const key = scryptSync(password, salt, passwordKeyBytes, scryptOptions);
  return `scrypt:v1:${salt.toString("hex")}:${key.toString("hex")}`;
}

export function verifyPassword(password: string, hash: string): boolean {
  const [, salt, key] = passwordHashPattern.exec(hash) ?? [];
  if (!salt || !key) {
    return false;
  }

  const candidate = scryptSync(password, Buffer.from(salt, "hex"), passwordKeyBytes, scryptOptions);
  return timingSafeEqual(candidate, Buffer.from(key, "hex"));
}

function matchesSecret(candidate: string, expected: string): boolean {
  const candidateDigest = createHash("sha256").update(candidate).digest();
  const expectedDigest = createHash("sha256").update(expected).digest();
  return timingSafeEqual(candidateDigest, expectedDigest);
}

export function verifyLocalCredentials(
  email: string,
  password: string,
  config: Pick<AppConfig, "AUTH_LOCAL_EMAIL" | "AUTH_LOCAL_PASSWORD">
): boolean {
  const emailMatches = matchesSecret(email.trim().toLowerCase(), config.AUTH_LOCAL_EMAIL.trim().toLowerCase());
  const passwordMatches = matchesSecret(password, config.AUTH_LOCAL_PASSWORD);
  return emailMatches && passwordMatches;
}
