import { outreachSettingsSchema, saveOutreachSettings } from "@opportunity-os/core";
import { authenticated, jsonBody } from "@/lib/api";

export function POST(request: Request) {
  return authenticated((actor) => jsonBody(request, outreachSettingsSchema, async (input) => Response.json({
    settings: await saveOutreachSettings(actor, input),
  })));
}
