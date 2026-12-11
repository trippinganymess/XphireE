import { deleteTargetProfile, targetProfileInputSchema, updateTargetProfile } from "@opportunity-os/core";
import { z } from "zod";
import { apiError, authenticated, jsonBody } from "@/lib/api";

type RouteContext = { params: Promise<{ id: string }> };
const idSchema = z.uuid();

export function PUT(request: Request, context: RouteContext) {
  return authenticated(async (actor) => {
    const { id } = await context.params;
    if (!idSchema.safeParse(id).success) return apiError("Target profile not found.", 404);
    return jsonBody(request, targetProfileInputSchema, async (body) => {
      const profile = await updateTargetProfile(actor, id, body);
      return profile ? Response.json({ profile }) : apiError("Target profile not found.", 404);
    });
  });
}

export function DELETE(_request: Request, context: RouteContext) {
  return authenticated(async (actor) => {
    const { id } = await context.params;
    if (!idSchema.safeParse(id).success || !await deleteTargetProfile(actor, id)) {
      return apiError("Target profile not found.", 404);
    }
    return new Response(null, { status: 204 });
  });
}
