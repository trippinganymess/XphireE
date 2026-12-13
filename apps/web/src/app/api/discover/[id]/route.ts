import { DiscoveryRequestError, readDiscoveryRun, stopDiscoveryRun } from "@opportunity-os/core";
import { z } from "zod";
import { apiError, authenticated, workspaceMutation } from "@/lib/api";

export function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  return authenticated(async (actor) => {
    const { id } = await context.params;
    const run = z.uuid().safeParse(id).success && await readDiscoveryRun(actor, id);
    return run ? Response.json({ run }, { headers: { "Cache-Control": "private, no-store" } }) :
      apiError("Discovery run not found.", 404);
  });
}

export function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  return authenticated(async (actor) => {
    const { id } = await context.params;
    if (!z.uuid().safeParse(id).success) return apiError("Discovery run not found.", 404);
    return workspaceMutation(async () => {
      const run = await stopDiscoveryRun(actor, id);
      if (!run) throw new DiscoveryRequestError("Discovery run not found.", 404);
      return { run };
    });
  });
}
