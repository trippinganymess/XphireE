import { existsSync } from "node:fs";

export function loadDatabaseEnv(path: string | URL): void {
  if (existsSync(path)) {
    process.loadEnvFile(path);
  }
}
