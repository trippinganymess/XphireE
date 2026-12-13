import { execFile } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import Bottleneck from "bottleneck";
import robotsParser from "robots-parser";
import { MAX_BODY_BYTES, USER_AGENT } from "../security/ssrf";

const image = "searxng/searxng@sha256:2c7656ab9a5f6d50783c9345174d126c070de859ac784045b603b90db7effcd0";
const name = "opportunity-os-searxng";
const limiter = new Bottleneck({ maxConcurrent: 1, minTime: 500 });
const startup = `set -eu
printf 'use_default_settings: true\\nserver:\\n  secret_key: "%s"\\nsearch:\\n  formats: [html, json]\\n' "$(python -c 'import secrets; print(secrets.token_hex(32))')" > /etc/searxng/settings.yml
exec /usr/local/searxng/entrypoint.sh`;

function docker(args: string[], timeout = 5000, input = ""): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = execFile("docker", args, { encoding: "buffer", timeout, maxBuffer: MAX_BODY_BYTES },
      (error, stdout) => error ? reject(error) : resolve(stdout));
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
  });
}

async function container() {
  const inspect = async () => {
    const info = await docker(["container", "inspect", "--format", "{{.Config.Image}} {{.State.Running}} {{.Id}}", name]);
    const [source, running, id] = info.toString().trim().split(" ");
    if (source !== image || running !== "true" || !id) throw new Error("Unexpected SearXNG container.");
    return id;
  };
  try {
    return await inspect();
  } catch {
    // Docker's unique name also serializes first use across worker processes.
    await docker(["run", "--rm", "-d", "--name", name, "--entrypoint", "sh", image, "-c", startup], 120000)
      .catch(() => undefined);
    return inspect();
  }
}

// Use the image's interpreter as a private IPC bridge. No published port,
// host network access, user-controlled destination, DNS lookup or redirects.
const request = `
import http.client, sys
body = sys.stdin.buffer.read()
conn = http.client.HTTPConnection("127.0.0.1", 8080, timeout=18)
conn.request("POST" if body else "GET", "/search" if body else "/robots.txt", body,
    {"Content-Type": "application/x-www-form-urlencoded", "User-Agent": "${USER_AGENT}"})
response = conn.getresponse()
if response.status != 200:
    sys.exit(1)
sys.stdout.buffer.write(response.read(${MAX_BODY_BYTES + 1}))
`;

export function localSearxng(query: string) {
  return limiter.schedule(async () => {
    const id = await container();
    const args = ["exec", "-i", id, "python", "-c", request];
    const origin = "http://127.0.0.1:8080";
    for (let attempt = 0; ; attempt++) {
      const robots = await docker(args).catch(() => null);
      if (robots) {
        const policy = robotsParser(origin + "/robots.txt", robots.toString());
        if (!policy.isAllowed(origin + "/search", USER_AGENT)) throw new Error("Search denied.");
        await delay(Math.max(250, (policy.getCrawlDelay(USER_AGENT) ?? 0) * 1000));
        return docker(args, 20000, new URLSearchParams({ q: query, format: "json", categories: "general" }).toString());
      }
      if (attempt >= 24) throw new Error("SearXNG did not start.");
      await delay(500);
    }
  });
}
