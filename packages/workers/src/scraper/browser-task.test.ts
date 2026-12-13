import { execFile, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import http from "node:http";
import { createServer, type AddressInfo, type Server } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname } from "node:path";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { expect, it, vi } from "vitest";
import { guardedSourceHop } from "@opportunity-os/core/security/ssrf";
import { renderPage } from "./browser-task.ts";
import { headlessShellPath, launchSandboxedChromium, macSandboxProfile } from "./os-sandbox.ts";
import { startValidatingProxy } from "./validating-proxy.ts";

vi.mock("@opportunity-os/core/security/ssrf", async (original) => ({
  ...await original<typeof import("@opportunity-os/core/security/ssrf")>(), guardedSourceHop: vi.fn()
}));

async function listener(server: Server) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

it("rejects local addresses and domains outside the explicit list before launch", async () => {
  await expect(renderPage("http://127.0.0.1/", ["127.0.0.1"])).rejects.toThrow(/not public/);
  await expect(renderPage("https://elsewhere.example/", ["source.example"])).rejects.toThrow(/allowlist/);
});

it("exposes a missing headless-shell installation without launching an alternative browser", async () => {
  await expect(launchSandboxedChromium("/nonexistent-opportunity-os-shell", tmpdir(), 12345)).rejects.toThrow(/Isolated browser unavailable/);
});

it("denies direct browser proxy requests and opaque CONNECT tunnels", async () => {
  const proxy = await startValidatingProxy(["source.example"], AbortSignal.timeout(3000));
  try {
    for (const method of ["GET", "CONNECT"]) {
      const status = await new Promise<number | undefined>((resolve, reject) => {
        const req = http.request({
          host: "127.0.0.1", port: proxy.port, method,
          path: method === "GET" ? "https://source.example/jobs" : "source.example:443"
        });
        req.on("response", (res) => { res.resume(); resolve(res.statusCode); });
        req.on("connect", (res, socket) => { socket.destroy(); resolve(res.statusCode); });
        req.on("error", reject);
        req.end();
      });
      expect(status).toBe(403);
    }
    expect(guardedSourceHop).not.toHaveBeenCalled();
  } finally {
    await proxy.close();
  }
});

it.runIf(process.platform === "darwin")("enforces the exact proxy port with the macOS kernel sandbox", async () => {
  const yes = createServer((socket) => socket.end());
  const no = createServer((socket) => socket.end());
  const ipv6 = createServer((socket) => socket.end());
  try {
    const [allowed, blocked] = await Promise.all([listener(yes), listener(no)]);
    await new Promise<void>((resolve, reject) => {
      ipv6.once("error", reject);
      ipv6.listen({ host: "::1", port: allowed, ipv6Only: true }, resolve);
    });
    const scratch = await realpath(tmpdir());
    const bundle = dirname(headlessShellPath(chromium.executablePath()));
    const args = [
      "-D", "PROXY=localhost:" + allowed, "-D", "PROFILE_DIR=" + scratch,
      "-D", "USER_DIR=" + await realpath(homedir()), "-D", "BROWSER_DIR=" + bundle,
      "-p", macSandboxProfile(bundle, scratch)
    ];
    const probe = (port: number, host = "127.0.0.1") => promisify(execFile)("/usr/bin/sandbox-exec", [
      ...args, "/usr/bin/nc", "-z", "-w", "1", host, String(port)
    ], { cwd: scratch, timeout: 3000 });
    await expect(probe(allowed)).resolves.toBeDefined();
    await expect(probe(blocked)).rejects.toThrow();
    await expect(probe(allowed, "::1")).rejects.toThrow();
  } finally {
    yes.close();
    no.close();
    ipv6.close();
  }
});

const canIsolate = process.platform === "darwin" || (process.platform === "linux" && existsSync("/usr/bin/bwrap") &&
  spawnSync("/usr/bin/bwrap", ["--unshare-all", "--ro-bind", "/", "/", "--", "/bin/true"]).status === 0);
it.runIf(canIsolate && existsSync(headlessShellPath(chromium.executablePath())))("renders JavaScript in real isolated Chromium using only fixture resources", async () => {
  const visited: string[] = [];
  const html = '<main id="result">Loading</main><script src="/jobs.js"></script>';
  const script = 'document.getElementById("result").textContent = "Engineering openings"; fetch("https://outside.example/").catch(() => {});';
  vi.mocked(guardedSourceHop).mockImplementation(async (input, assertAllowed) => {
    const url = new URL(input);
    assertAllowed(url);
    visited.push(url.href);
    const document = url.pathname === "/";
    return { url: input, status: 200, headers: new Headers({ "content-type": document ? "text/html" : "text/javascript" }),
      body: Buffer.from(document ? html : script) };
  });
  const page = await renderPage("https://source.example/", ["source.example"]);
  expect(page).toContain('<main id="result">Engineering openings</main>');
  expect(visited).toContain("https://source.example/jobs.js");
  expect(visited.every((url) => new URL(url).hostname === "source.example")).toBe(true);
}, 30_000);
