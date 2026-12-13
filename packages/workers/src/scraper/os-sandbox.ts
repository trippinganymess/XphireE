import { spawn, type ChildProcessByStdio } from "node:child_process";
import { constants } from "node:fs";
import { access, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { IsolatedBrowserUnavailableError } from "@opportunity-os/core/tools/browser-renderer";

/** Select the headless shell belonging to this exact Playwright installation. Full Chrome
 * starts desktop/profile services and attempts to bind a ProcessSingleton Unix socket. */
export function headlessShellPath(chromiumPath: string) {
  const installation = /^(.*)\/chromium-(\d+)\//.exec(chromiumPath);
  if (!installation || !["darwin", "linux"].includes(process.platform) || !["arm64", "x64"].includes(process.arch)) {
    throw new IsolatedBrowserUnavailableError();
  }
  const platform = process.platform === "darwin" ? "mac-" + process.arch : process.arch === "x64" ? "linux64" : "linux-arm64";
  return join(installation[1]!, "chromium_headless_shell-" + installation[2], "chrome-headless-shell-" + platform, "chrome-headless-shell");
}

// sandbox-exec's localhost filter is a kernel endpoint filter. Deny all IP families,
// UDP and local network services first. Private pipes carry DevTools traffic.
export function macSandboxProfile(browserDir: string, profileDir: string) {
  const ancestors = new Set<string>();
  for (const path of [browserDir, profileDir]) {
    let parent = dirname(path);
    while (!ancestors.has(parent)) {
      ancestors.add(parent);
      if (dirname(parent) === parent) break;
      parent = dirname(parent);
    }
  }
  const metadata = [...ancestors].map((path) => "(literal " + JSON.stringify(path) + ")").join(" ");
  return `(version 1)
(allow default)
(deny network*)
(allow network-outbound (remote tcp4 (param "PROXY")))
(deny file-read-data file-write*)
(allow file-read-data (literal "/"))
(allow file-read-data file-read* (subpath "/System") (subpath "/usr") (subpath "/bin") (subpath "/Library/Fonts") (subpath "/Library/Apple") (subpath "/private/var/db/timezone") (subpath "/dev"))
(allow file-write* (literal "/dev/null"))
(deny file-read* file-write* (subpath (param "USER_DIR")))
(allow file-read-metadata ${metadata})
(allow file-read-data file-read* (subpath (param "BROWSER_DIR")))
(allow file-read-data file-read* file-write* (subpath (param "PROFILE_DIR")))`;
}

export async function launchSandboxedChromium(executable: string, profile: string, port: number): Promise<ChildProcessByStdio<Writable, Readable, null>> {
  try {
    await access(executable, constants.X_OK);
  } catch {
    throw new IsolatedBrowserUnavailableError();
  }
  const flags = [
    "--headless", "--no-startup-window", "--no-first-run", "--no-default-browser-check",
    "--disable-background-networking", "--disable-component-update", "--disable-sync", "--disable-breakpad",
    "--disable-extensions", "--disable-quic", "--disable-gpu", "--disable-dev-shm-usage",
    "--remote-debugging-pipe", "--proxy-server=http://127.0.0.1:" + port,
    "--proxy-bypass-list=<-loopback>", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-features=DnsOverHttps"
  ];
  // Carry the private CDP descriptors through OS wrappers using stdin/stdout, not a debugging port.
  const execWithPipe = ["-c", 'exec 3<&0 4>&1; exec 0</dev/null 1>/dev/null; exec "$@"', "browser"];
  let command: string;
  let args: string[];
  let home: string;
  if (process.platform === "darwin") {
    command = "/usr/bin/sandbox-exec";
    home = await realpath(profile);
    const browserDir = await realpath(dirname(executable));
    args = [
      "-D", "PROXY=localhost:" + port, "-D", "PROFILE_DIR=" + home,
      "-D", "USER_DIR=" + await realpath(homedir()), "-D", "BROWSER_DIR=" + browserDir,
      // A Chromium child cannot install a second Seatbelt profile. The mandatory outer
      // kernel sandbox is inherited by every child from the first instruction it executes.
      "-p", macSandboxProfile(browserDir, home), "/bin/sh", ...execWithPipe, executable, ...flags,
      "--no-sandbox", "--user-data-dir=" + join(home, "chrome")
    ];
  } else if (process.platform === "linux") {
    command = "/usr/bin/bwrap";
    home = "/tmp/profile";
    // No external interface, host /run, filesystem sockets, HOME or credentials are mounted.
    // Approved resources arrive over the inherited CDP pipe from the parent's validating
    // proxy. Chromium has no route even to the parent namespace's loopback services.
    args = [
      "--unshare-all", "--unshare-net", "--die-with-parent", "--new-session", "--proc", "/proc", "--dev", "/dev",
      "--ro-bind", "/usr", "/usr", "--ro-bind", "/bin", "/bin", "--ro-bind", "/lib", "/lib",
      "--ro-bind-try", "/lib64", "/lib64", "--ro-bind-try", "/etc/fonts", "/etc/fonts",
      "--ro-bind-try", "/etc/ld.so.cache", "/etc/ld.so.cache", "--tmpfs", "/tmp", "--dir", home,
      "--ro-bind", dirname(executable), "/chromium", "--chdir", home, "--", "/bin/sh", ...execWithPipe,
      "/chromium/" + basename(executable), ...flags, "--user-data-dir=" + join(home, "chrome")
    ];
  } else {
    throw new IsolatedBrowserUnavailableError();
  }
  try {
    await access(command, constants.X_OK);
  } catch {
    throw new IsolatedBrowserUnavailableError();
  }
  // The host provides the sandbox executable, and the launch paths are resolved at runtime.
  return spawn(/* turbopackIgnore: true */ command, args, {
    cwd: profile, detached: true, stdio: ["pipe", "pipe", "ignore"],
    env: { HOME: home, TMPDIR: home, XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home, LANG: "en_US.UTF-8", PATH: "/usr/bin:/bin", NODE_ENV: "production" }
  });
}
