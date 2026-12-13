import { getProviderHealthReport, readWorkspaceProviderSettings } from "@opportunity-os/core";
import { authenticated } from "@/lib/api";

export function GET() {
  return authenticated(async (actor) => {
    const { config, healthOverrides } = await readWorkspaceProviderSettings(actor.workspaceId);
    return Response.json({ providers: getProviderHealthReport(config, healthOverrides) });
  });
}
