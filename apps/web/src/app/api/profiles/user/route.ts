import { deleteUserProfile, readUserProfile, saveUserProfile, userProfileInputSchema } from "@opportunity-os/core";
import { authenticated, jsonBody } from "@/lib/api";

export function GET() {
  return authenticated(async (actor) => Response.json({ profile: await readUserProfile(actor) }));
}

export function PUT(request: Request) {
  return authenticated((actor) => jsonBody(request, userProfileInputSchema, async (body) =>
    Response.json({ profile: await saveUserProfile(actor, body) })
  ));
}

export function DELETE() {
  return authenticated(async (actor) => {
    await deleteUserProfile(actor);
    return new Response(null, { status: 204 });
  });
}
