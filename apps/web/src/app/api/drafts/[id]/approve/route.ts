import { approveOpportunityDraft } from "@opportunity-os/core";
import { z } from "zod";
import { apiError, authenticated, jsonBody, workspaceMutation } from "@/lib/api";

const approvalSchema = z.strictObject({ draftVersion: z.number().int().positive() });

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return authenticated(async (actor) => {
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) return apiError("Draft not found.", 404);
    return jsonBody(request, approvalSchema, ({ draftVersion }) => workspaceMutation(async () => ({
      draft: await approveOpportunityDraft(actor, id.data, draftVersion),
    })));
  });
}
