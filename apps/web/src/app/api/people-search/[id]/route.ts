import { readPeopleSearchRun } from "@opportunity-os/core";
import { z } from "zod";
import { apiError, authenticated } from "@/lib/api";

export function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  return authenticated(async (actor) => {
    const { id } = await context.params;
    const run = z.uuid().safeParse(id).success && await readPeopleSearchRun(actor, id);
    return run
      ? Response.json({ run }, { headers: { "Cache-Control": "private, no-store" } })
      : apiError("People search run not found.", 404);
  });
}
