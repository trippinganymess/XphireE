import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const ivBytes = 12;
const tagBytes = 16;

function decodeBase64(value: string): Buffer {
  const decoded = Buffer.from(value, "base64");
  if (decoded.toString("base64") !== value) {
    throw new Error("Invalid base64 encoding");
  }
  return decoded;
}

export function decodeEncryptionKey(key: string): Buffer {
  if (key.length === 64 && /^[0-9a-f]{64}$/i.test(key)) {
    return Buffer.from(key, "hex");
  }

  const padded = key.length === 43 ? `${key}=` : key;
  if (padded.length === 44) {
    const decoded = Buffer.from(padded, "base64");
    if (decoded.length === 32 && decoded.toString("base64") === padded) {
      return decoded;
    }
  }

  throw new Error("Encryption key must be 32 bytes encoded as hex or base64");
}

export function encryptSecret(plaintext: string, keyHexOrB64: string): string {
  const iv = randomBytes(ivBytes);
  const cipher = createCipheriv("aes-256-gcm", decodeEncryptionKey(keyHexOrB64), iv, {
    authTagLength: tagBytes
  });
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return `v1:${iv.toString("base64")}:${cipher.getAuthTag().toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptSecret(ciphertext: string, keyHexOrB64: string): string {
  const parts = ciphertext.split(":");
  const [version, ivBase64, tagBase64, dataBase64] = parts;
  if (parts.length !== 4 || version !== "v1" || !ivBase64 || !tagBase64 || dataBase64 === undefined) {
    throw new Error("Invalid encrypted secret format");
  }

  const iv = decodeBase64(ivBase64);
  const tag = decodeBase64(tagBase64);
  if (iv.length !== ivBytes || tag.length !== tagBytes) {
    throw new Error("Invalid encrypted secret IV or tag length");
  }

  const decipher = createDecipheriv("aes-256-gcm", decodeEncryptionKey(keyHexOrB64), iv, {
    authTagLength: tagBytes
  });
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(decodeBase64(dataBase64)), decipher.final()]);
  return decrypted.toString("utf8");
}

export function fingerprintKey(key: string): string {
  return createHash("sha256").update(decodeEncryptionKey(key)).digest("hex").slice(0, 16);
}
