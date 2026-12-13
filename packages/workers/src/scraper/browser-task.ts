import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { MAX_BODY_BYTES, publicSourceUrl, USER_AGENT } from "@opportunity-os/core/security/ssrf";
import { GuardedCdpTransport } from "./cdp-interception.ts";
import { headlessShellPath, launchSandboxedChromium } from "./os-sandbox.ts";
import { domainAllowlist, startValidatingProxy } from "./validating-proxy.ts";

export async function renderPage(input: string, allowedDomains: string[]): Promise<string> {
  const source = publicSourceUrl(input);
  domainAllowlist(allowedDomains)(source);
  const profile = await mkdtemp(join(tmpdir(), "opportunity-browser-"));
  const controller = new AbortController();
  const stop = (reason: string) => controller.abort(new Error(reason));
  const timer = setTimeout(() => stop("Isolated browser exceeded its render deadline."), 25_000);
  let proxy: Awaited<ReturnType<typeof startValidatingProxy>> | undefined;
  let child: Awaited<ReturnType<typeof launchSandboxedChromium>> | undefined;
  let transport: GuardedCdpTransport | undefined;
  let exited: Promise<void> | undefined;
  try {
    proxy = await startValidatingProxy(allowedDomains, controller.signal);
    child = await launchSandboxedChromium(headlessShellPath(chromium.executablePath()), profile, proxy.port);
    exited = new Promise((resolve) => {
      child!.once("error", () => { stop("Isolated Chromium could not start."); resolve(); });
      child!.once("exit", () => { stop("Isolated Chromium exited or OS sandbox enforcement is unavailable."); resolve(); });
    });
    transport = new GuardedCdpTransport(child.stdin, child.stdout, proxy.read, stop);
    const connection = transport;
    // Abort even a renderer with a busy JS thread or a CDP command that never responds.
    controller.signal.addEventListener("abort", () => connection.close(), { once: true });
    try {
      const browser = await chromium.connectOverCDP(connection, { timeout: 8000, noDefaults: true });
      const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false, userAgent: USER_AGENT });
      const page = await context.newPage();
      const response = await page.goto(source.href, { waitUntil: "networkidle", timeout: 15_000 });
      if (!response?.ok() || publicSourceUrl(page.url()).href !== source.href) {
        throw new Error("The browser could not verify the final document.");
      }
      const html = await page.content();
      if (Buffer.byteLength(html) > MAX_BODY_BYTES) throw new Error("The rendered document exceeds the byte limit.");
      controller.signal.throwIfAborted();
      return html;
    } catch {
      controller.signal.throwIfAborted();
      throw new Error("Isolated browser could not load a permitted document within its limits.");
    }
  } finally {
    clearTimeout(timer);
    transport?.close();
    stop("Isolated browser closed.");
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      try { process.kill(-child.pid, "SIGKILL"); } catch { /* Already exited. */ }
    }
    await exited;
    await proxy?.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}
