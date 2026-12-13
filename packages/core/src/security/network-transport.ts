import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import type { LookupFunction } from "node:net";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";
import ipaddr from "ipaddr.js";
import { parseHttpUrl } from "../domain/entity-resolution.ts";

export const MAX_BODY_BYTES = 8 * 1024 * 1024;
export const USER_AGENT = "OpportunityOS/1.0";

export interface FetchOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
}

export interface FetchResult {
  url: string;
  status: number;
  headers: Headers;
  body: Uint8Array;
}

export function publicUrl(input: string): URL {
  let url: URL;
  try {
    url = parseHttpUrl(input);
  } catch {
    throw new Error("Expected a public HTTP(S) URL without embedded credentials.");
  }
  if (url.href.length > 8192) throw new Error("Source URL is too long.");
  url.hostname = url.hostname.replace(/\.$/, "");
  url.hash = "";
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) {
    checkAddress(host);
  } else if (!host.includes(".") || /(?:^|\.)(?:localhost|local|localdomain|internal|home\.arpa)$/.test(host)) {
    throw new Error("Source hostname is not public.");
  }
  return url;
}

const wellKnownNat64 = ipaddr.IPv6.parse("64:ff9b::");

function checkAddress(address: string): string | undefined {
  const ip = ipaddr.parse(address);
  if (ip instanceof ipaddr.IPv6 && ip.match(wellKnownNat64, 96)) {
    const embedded = ipaddr.fromByteArray(ip.toByteArray().slice(-4));
    if (embedded.range() !== "unicast") throw new Error("Source address is not public.");
    return embedded.toString();
  }
  if (ip.range() !== "unicast" || (ip instanceof ipaddr.IPv6 && (ip.parts[0]! & 0xe000) !== 0x2000)) {
    throw new Error("Source address is not public.");
  }
}

export async function resolvePublicAddress(url: URL) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const family = isIP(host);
  const addresses = family ? [{ address: host, family }] : await lookup(host, { all: true, verbatim: true });
  if (!addresses.length) throw new Error("Source DNS returned no addresses.");
  let equivalentV4: string | undefined;
  for (const entry of addresses) {
    if (!isIP(entry.address) || isIP(entry.address) !== entry.family) throw new Error("Invalid source DNS answer.");
    const embedded = checkAddress(entry.address);
    if (entry === addresses[0]) equivalentV4 = embedded;
  }
  // DNS64 can provide both representations. Prefer the matching validated A when present;
  // IPv6-only networks can use the well-known /96 after the same embedded IPv4 check.
  return addresses.find((entry) => entry.address === equivalentV4) ?? addresses[0]!;
}

export function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

// Never let the caller select the virtual host, proxy, framing, compression or robots identity.
const transportHeaders = /^(?:host|connection|proxy-.*|transfer-encoding|content-length|content-encoding|accept-encoding|upgrade|expect|te|trailer|user-agent|keep-alive)$/i;

function requestHeaders(options: FetchOptions): Record<string, string> {
  const result: Record<string, string> = Object.create(null);
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    if (transportHeaders.test(name)) throw new Error("A transport-controlled header was supplied.");
    try {
      http.validateHeaderName(name);
      http.validateHeaderValue(name, value);
    } catch {
      throw new Error("Invalid source request header.");
    }
    result[name.toLowerCase()] = value;
  }
  return { ...result, "user-agent": USER_AGENT, "accept-encoding": "identity" };
}

async function readResponse(response: http.IncomingMessage, limit: number) {
  if (Number(response.headers["content-length"]) > limit) throw new Error("Source response exceeds the byte limit.");
  const chunks: Buffer[] = [];
  let received = 0;
  for await (const chunk of response) {
    received += chunk.length;
    if (received > limit) throw new Error("Source response exceeds the byte limit.");
    chunks.push(chunk);
  }
  const compressed = Buffer.concat(chunks, received);
  if (!compressed.length) return compressed;
  const options = { maxOutputLength: limit };
  switch (response.headers["content-encoding"]?.toLowerCase()) {
    case undefined:
    case "identity": return compressed;
    case "gzip": return gunzipSync(compressed, options);
    case "deflate": return inflateSync(compressed, options);
    case "br": return brotliDecompressSync(compressed, options);
    default: throw new Error("Unsupported source response encoding.");
  }
}

export async function pinnedRequest(url: URL, options: FetchOptions, limit: number, signal: AbortSignal): Promise<FetchResult> {
  signal.throwIfAborted();
  const headers = requestHeaders(options);
  if (options.body !== undefined && (options.method !== "POST" || Buffer.byteLength(options.body) > MAX_BODY_BYTES)) {
    throw new Error("Invalid source request body.");
  }
  const pin = await untilAborted(resolvePublicAddress(url), signal);
  signal.throwIfAborted();
  const pinnedLookup: LookupFunction = (_host, lookupOptions, done) => {
    if (lookupOptions.all) done(null, [pin]);
    else done(null, pin.address, pin.family);
  };
  // Keep the original hostname for HTTP Host, TLS SNI and certificate verification. No socket
  // pool, proxy environment or second resolver can substitute a different destination.
  const transport = url.protocol === "https:" ? https : http;
  const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
    const req = transport.request(url, {
      method: options.method ?? "GET", headers, agent: false, lookup: pinnedLookup,
      family: pin.family, signal, maxHeaderSize: 16 * 1024, rejectUnauthorized: true
    }, resolve);
    req.once("error", () => reject(new Error("Source connection failed.")));
    req.once("close", () => reject(new Error("Source connection closed before responding.")));
    req.once("upgrade", (_response, socket) => {
      socket.destroy();
      reject(new Error("Source protocol upgrades are not permitted."));
    });
    req.end(options.body);
  });
  try {
    const body = await readResponse(response, limit);
    const resultHeaders = new Headers();
    for (const [name, value] of Object.entries(response.headers)) {
      if (value !== undefined) resultHeaders.set(name, Array.isArray(value) ? value.join(", ") : value);
    }
    resultHeaders.delete("content-encoding");
    resultHeaders.delete("transfer-encoding");
    resultHeaders.set("content-length", String(body.length));
    return { url: url.href, status: response.statusCode ?? 0, headers: resultHeaders, body };
  } catch {
    throw new Error("Source response is incomplete, unsupported or exceeds the byte limit.");
  } finally {
    response.destroy();
  }
}
