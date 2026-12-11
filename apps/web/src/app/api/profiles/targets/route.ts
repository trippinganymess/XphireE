import { createTargetProfile, listTargetProfiles, targetProfileInputSchema } from "@opportunity-os/core";
import { authenticated, jsonBody } from "@/lib/api";

export function GET() {
  return authenticated(async (actor) => Response.json({ profiles: await listTargetProfiles(actor) }));
}

export function POST(request: Request) {
  return authenticated((actor) => jsonBody(request, targetProfileInputSchema, async (body) =>
    Response.json({ profile: await createTargetProfile(actor, body) }, { status: 201 })
  ));
}
