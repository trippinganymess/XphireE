import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { MAX_BODY_BYTES, publicSourceUrl } from "../security/ssrf.ts";

export type Snapshot = { sourceUrl: string; retrievedAt: string; contentHash: string; snapshotPath: string };
const cacheRecord = z.object({
  sourceUrl: z.string().max(8192), retrievedAt: z.iso.datetime(), contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  format: z.enum(["html", "text", "pdf"]), charset: z.string().max(40)
}).strict();
export type Format = z.infer<typeof cacheRecord>["format"];

function hash(value: Uint8Array | string) {
  return createHash("sha256").update(value).digest("hex");
}

function blobPath(dir: string, digest: string) {
  return resolve(/* turbopackIgnore: true */ dir, "blobs", digest.slice(0, 2), digest);
}

function cachePath(dir: string, url: string) {
  return resolve(/* turbopackIgnore: true */ dir, "cache", hash(url) + ".json");
}

async function atomicWrite(path: string, bytes: Uint8Array | string, immutable: boolean) {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const temp = join(/* turbopackIgnore: true */ dir, "." + randomUUID());
  try {
    await writeFile(temp, bytes, { flag: "wx", mode: 0o600 });
    if (immutable) await link(temp, path);
    else await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

async function readBlob(path: string, digest: string) {
  const info = await stat(path);
  if (!info.isFile() || info.size > MAX_BODY_BYTES) throw new Error("Invalid snapshot size.");
  const body = await readFile(/* turbopackIgnore: true */ path);
  if (hash(body) !== digest) throw new Error("Stored snapshot integrity check failed.");
  return body;
}

export async function writeSnapshot(body: Uint8Array, sourceUrl: string, snapshotDir: string): Promise<Snapshot> {
  return storeSnapshot(body, publicSourceUrl(sourceUrl).href, snapshotDir);
}

// This identifier is only used for evidence. Never pass it to a network transport.
export const localSearchSource = "docker://opportunity-os-searxng/search";
export function writeLocalSearchSnapshot(body: Uint8Array, snapshotDir: string) {
  return storeSnapshot(body, localSearchSource, snapshotDir);
}

async function storeSnapshot(body: Uint8Array, url: string, snapshotDir: string): Promise<Snapshot> {
  if (body.byteLength > MAX_BODY_BYTES) throw new Error("Snapshot exceeds the byte limit.");
  // Own the bytes across async writes and publish only a complete file, even with concurrent workers.
  const bytes = Buffer.from(body);
  const contentHash = hash(bytes);
  const snapshotPath = blobPath(snapshotDir, contentHash);
  const retrievedAt = new Date().toISOString();
  try {
    await atomicWrite(snapshotPath, bytes, true);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    await readBlob(snapshotPath, contentHash);
  }
  return { sourceUrl: url, retrievedAt, contentHash, snapshotPath };
}

export async function cacheSnapshot(dir: string, requestUrl: string, snapshot: Snapshot, format: Format, charset: string) {
  const { sourceUrl, retrievedAt, contentHash } = snapshot;
  await atomicWrite(cachePath(dir, requestUrl), JSON.stringify({ sourceUrl, retrievedAt, contentHash, format, charset }), false);
}

export async function readFreshSnapshot(dir: string, url: string, maxAgeMs: number) {
  if (maxAgeMs === 0) return;
  try {
    const path = cachePath(dir, url);
    if ((await stat(path)).size > 16 * 1024) return;
    const entry = cacheRecord.parse(JSON.parse(await readFile(/* turbopackIgnore: true */ path, "utf8")));
    const age = Date.now() - Date.parse(entry.retrievedAt);
    if (age < 0 || age >= maxAgeMs) return;
    const { retrievedAt, contentHash, format, charset } = entry;
    const sourceUrl = publicSourceUrl(entry.sourceUrl).href;
    const snapshotPath = blobPath(dir, contentHash);
    const body = await readBlob(snapshotPath, contentHash);
    return { body, format, charset, snapshot: { sourceUrl, retrievedAt, contentHash, snapshotPath } };
  } catch {
    // A partial, missing or invalid cache index cannot supply evidence. Re-fetch through the guard.
    return;
  }
}
