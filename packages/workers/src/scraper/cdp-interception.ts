import type { Readable, Writable } from "node:stream";
import type { ConnectOverCDPTransport } from "playwright";
import { MAX_BODY_BYTES, MAX_REDIRECTS } from "@opportunity-os/core/security/ssrf";
import type { BrowserResource } from "./validating-proxy.ts";

const autoAttach = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };
interface Message {
  id?: number;
  sessionId?: string;
  method?: string;
  params?: {
    sessionId?: string;
    targetInfo?: { type: string };
    requestId?: string;
    request?: { url: string; method: string };
  };
  error?: object;
}

/** Playwright and the policy share Chromium's private CDP pipe. Withhold each attachment
 * from Playwright until recursive interception is installed. This also covers targets
 * that Playwright would ordinarily resume or detach before an application listener ran. */
export class GuardedCdpTransport implements ConnectOverCDPTransport {
  onmessage?: (message: object) => void;
  onclose?: (reason?: string) => void;
  private readonly pending = new Map<number, { resolve: () => void; reject: (error: Error) => void }>();
  private readonly sessions = new Set<string>();
  private delivery = Promise.resolve();
  private queued = 0;
  private nextId = -100_000;
  private requests = 0;
  private redirects = 0;
  private closed = false;

  constructor(
    private readonly writer: Writable, reader: Readable,
    private readonly read: (url: string) => Promise<BrowserResource>,
    private readonly stop: (reason: string) => void
  ) {
    // Chromium remote-debugging-pipe frames are UTF-8 JSON terminated by NUL.
    let parts: Buffer[] = [];
    let size = 0;
    reader.on("data", (chunk: Buffer) => {
      let start = 0;
      while (start < chunk.length && !this.closed) {
        const end = chunk.indexOf(0, start);
        const part = chunk.subarray(start, end < 0 ? chunk.length : end);
        parts.push(part);
        size += part.length;
        if (size > 2 * MAX_BODY_BYTES) return this.fail("Browser protocol message exceeds the byte limit.");
        if (end < 0) return;
        try {
          const message: Message = JSON.parse(Buffer.concat(parts, size).toString("utf8"));
          void this.receive(message).catch(() => this.fail("Recursive browser interception could not be enforced."));
        } catch {
          this.fail("Invalid browser protocol message.");
        }
        parts = [];
        size = 0;
        start = end + 1;
      }
    });
    reader.on("error", () => this.fail("Isolated browser pipe failed."));
    writer.on("error", () => this.fail("Isolated browser pipe failed."));
    reader.on("end", () => this.fail("Isolated Chromium exited or OS sandbox enforcement is unavailable."));
  }

  private fail(reason: string) {
    if (!this.closed) {
      this.close();
      this.stop(reason);
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const entry of this.pending.values()) entry.reject(new Error("Browser pipe closed."));
    this.pending.clear();
    this.onclose?.("Isolated browser closed.");
  }

  private write(message: object) {
    if (!this.closed) this.writer.write(JSON.stringify(message) + "\0");
  }

  send(message: object) {
    const { id, method, params } = message as Message;
    if (method === "Target.setAutoAttach") {
      this.write({ ...message, params: autoAttach });
      return;
    }
    // Only the interceptor owns Fetch and keeps attached worker sessions alive.
    if (method?.startsWith("Fetch.") || (method === "Target.detachFromTarget" && this.sessions.has(params?.sessionId ?? ""))) {
      queueMicrotask(() => this.onmessage?.({ id, sessionId: (message as Message).sessionId, result: {} }));
      return;
    }
    this.write(message);
  }

  private command(sessionId: string, method: string, params: object) {
    return new Promise<void>((resolve, reject) => {
      if (this.closed) return reject(new Error("Browser pipe closed."));
      const id = this.nextId--;
      this.pending.set(id, { resolve, reject });
      this.write({ id, sessionId, method, params });
    });
  }

  private async receive(message: Message) {
    if (message.id !== undefined) {
      const entry = this.pending.get(message.id);
      if (entry) {
        this.pending.delete(message.id);
        if (message.error) entry.reject(new Error("Browser rejected interception command."));
        else entry.resolve();
        return;
      }
    }
    if (message.method === "Fetch.requestPaused") return this.intercept(message);
    // Chromium emits attachedToTarget before acknowledging createTarget. Playwright relies
    // on that order when resolving newPage(). Buffer its whole view of the stream while
    // protecting a target; acknowledgements for our own commands above must flow immediately.
    if (++this.queued > 512) throw new Error("Browser protocol queue exceeded its limit.");
    this.delivery = this.delivery.then(() => this.deliver(message));
    try {
      await this.delivery;
    } finally {
      this.queued--;
    }
  }

  private async deliver(message: Message) {
    if (this.closed) return;
    const params = message.params;
    if (message.method === "Target.attachedToTarget") {
      const session = params?.sessionId;
      const kind = params?.targetInfo?.type ?? "";
      if (!session || !["page", "iframe", "worker", "shared_worker"].includes(kind) || this.sessions.size >= 32) {
        throw new Error("Unsupported browser target.");
      }
      this.sessions.add(session);
      await this.command(session, "Target.setAutoAttach", autoAttach);
      await this.command(session, "Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
      this.onmessage?.(message);
      // Playwright resumes pages, OOPIFs and dedicated workers after installing context
      // settings (including its service-worker blocker). It doesn't manage shared workers.
      if (kind === "shared_worker") await this.command(session, "Runtime.runIfWaitingForDebugger", {});
      return;
    }
    if (message.method === "Target.detachedFromTarget") this.sessions.delete(params?.sessionId ?? "");
    this.onmessage?.(message);
  }

  private async intercept(message: Message) {
    const { sessionId } = message;
    const { request, requestId } = message.params ?? {};
    if (!sessionId || !this.sessions.has(sessionId) || !requestId || !request) throw new Error("Unattached browser request.");
    if (++this.requests > 100) throw new Error("Browser request budget exceeded.");
    let resource: BrowserResource;
    try {
      if (request.method !== "GET") throw new Error();
      resource = await this.read(request.url);
    } catch {
      await this.command(sessionId, "Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
      return;
    }
    if (resource.status >= 300 && resource.status < 400 && ++this.redirects > MAX_REDIRECTS) {
      throw new Error("Browser redirect limit exceeded.");
    }
    await this.command(sessionId, "Fetch.fulfillRequest", {
      requestId, responseCode: resource.status, responseHeaders: resource.headers,
      body: resource.body.toString("base64")
    });
  }
}
