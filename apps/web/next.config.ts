import type { NextConfig } from "next";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const workspaceEnv = resolve(process.cwd(), "../../.env");
if (existsSync(workspaceEnv)) process.loadEnvFile(workspaceEnv);
if (process.env.APP_URL && !process.env.AUTH_URL) process.env.AUTH_URL = process.env.APP_URL;

const nextConfig: NextConfig = {
  transpilePackages: [
    "@opportunity-os/core",
    "@opportunity-os/db",
    "@opportunity-os/workers"
  ],
  serverExternalPackages: [
    "pg",
    "playwright",
    "crawlee",
    "jsdom",
    "unpdf",
    "mailparser"
  ]
};

export default nextConfig;
