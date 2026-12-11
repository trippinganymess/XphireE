import { getProviderHealthReport, loadConfig } from "@opportunity-os/core";
import { authenticated } from "@/lib/api";

export function GET() {
  return authenticated(async () => Response.json({ providers: getProviderHealthReport(loadConfig()) }));
}
