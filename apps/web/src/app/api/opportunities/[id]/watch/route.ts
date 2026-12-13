import { setOpportunityWatch } from "@opportunity-os/core";
import { z } from "zod";
import { apiError, authenticated, jsonBody, workspaceMutation } from "@/lib/api";

const watchInputSchema = z.strictObject({ enabled: z.enum(["true", "false"]).transform((value) => value === "true") });

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return authenticated(async (actor) => {
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) return apiError("Opportunity not found.", 404);
    return jsonBody(request, watchInputSchema, ({ enabled }) =>
      workspaceMutation(() => setOpportunityWatch(actor, id.data, enabled)));
  });
}
