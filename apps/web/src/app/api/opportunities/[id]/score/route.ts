import { scoreOpportunity } from "@opportunity-os/core";
import { z } from "zod";
import { apiError, authenticated, jsonBody, workspaceMutation } from "@/lib/api";

const scoreInputSchema = z.strictObject({ targetProfileId: z.uuid() });

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return authenticated(async (actor) => {
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) return apiError("Opportunity not found.", 404);
    return jsonBody(request, scoreInputSchema, ({ targetProfileId }) => workspaceMutation(async () => ({
      score: await scoreOpportunity(actor, id.data, targetProfileId),
    })));
  });
}
