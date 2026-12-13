import { randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { guardedSourceHop, MAX_BODY_BYTES, publicSourceUrl, redirectTarget } from "@opportunity-os/core/security/ssrf";

export function domainAllowlist(domains: string[]) {
  if (!domains.length || domains.length > 32) throw new Error("Expected an explicit browser domain allowlist.");
  const allowed = new Set(domains.map((domain) => {
    const url = publicSourceUrl("https://" + domain);
    if (url.host !== domain.toLowerCase().replace(/\.$/, "") || url.port || url.href !== url.origin + "/") {
      throw new Error("Expected a browser hostname.");
    }
    return url.hostname;
  }));
  return (url: URL) => {
    if (!allowed.has(url.hostname)) throw new Error("Browser domain is outside the allowlist.");
  };
}

const safeHeaders = [
  "content-type", "content-language", "content-security-policy", "access-control-allow-origin",
  "access-control-expose-headers", "cross-origin-resource-policy", "cross-origin-opener-policy",
  "cross-origin-embedder-policy", "x-content-type-options", "x-frame-options", "location"
];

export interface BrowserResource {
  status: number;
  headers: { name: string; value: string }[];
  body: Buffer;
}

/** A forward proxy for complete, intercepted URLs, including HTTPS. TLS to the source is
 * verified by the core's socket-pinned client. An opaque CONNECT tunnel could skip path-level
 * robots checks or carry a WebSocket, so Chromium never receives one. Only the parent CDP
 * interceptor can present the per-render proxy credential; it is never sent to a source. */
export async function startValidatingProxy(domains: string[], signal: AbortSignal) {
  const assertAllowed = domainAllowlist(domains);
  const credential = "Bearer " + randomBytes(32).toString("hex");
  let requests = 0;
  let bytes = 0;
  const server = http.createServer({ maxHeaderSize: 16_384, requestTimeout: 5000 }, async (request, response) => {
    try {
      if (request.headers["proxy-authorization"] !== credential || request.method !== "GET") throw new Error();
      if (++requests > 64) throw new Error();
      const url = publicSourceUrl(request.url ?? "");
      assertAllowed(url);
      const result = await guardedSourceHop(url.href, assertAllowed, signal);
      bytes += result.body.byteLength;
      if (bytes > 24 * 1024 * 1024) throw new Error();
      const headers: Record<string, string> = {};
      for (const name of safeHeaders) {
        const value = result.headers.get(name);
        if (value !== null) headers[name] = value;
      }
      if (headers.location) {
        const next = redirectTarget(url, headers.location);
        assertAllowed(publicSourceUrl(next.href));
        headers.location = next.href;
      }
      response.writeHead(result.status, headers);
      response.end(result.body);
    } catch {
      response.writeHead(403, { "x-opportunity-proxy-denied": "1" }).end();
    }
  });
  server.on("connect", (_request, socket) => socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"));
  server.on("upgrade", (_request, socket) => socket.destroy());
  server.on("clientError", (_error, socket) => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = (server.address() as AddressInfo).port;

  async function read(input: string): Promise<BrowserResource> {
    const url = publicSourceUrl(input);
    assertAllowed(url);
    const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const req = http.get({
        hostname: "127.0.0.1", port, path: url.href, agent: false, signal,
        headers: { "proxy-authorization": credential }
      }, resolve);
      req.on("error", reject);
    });
    try {
      if (response.headers["x-opportunity-proxy-denied"]) throw new Error("Browser resource denied by validating proxy.");
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of response) {
        length += chunk.length;
        if (length > MAX_BODY_BYTES) throw new Error("Browser resource exceeds the byte limit.");
        chunks.push(chunk);
      }
      const headers = safeHeaders.flatMap((name) => {
        const value = response.headers[name];
        return typeof value === "string" ? [{ name, value }] : [];
      });
      return { status: response.statusCode!, headers, body: Buffer.concat(chunks, length) };
    } finally {
      response.destroy();
    }
  }

  return {
    port, read,
    close: () => new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    })
  };
}
