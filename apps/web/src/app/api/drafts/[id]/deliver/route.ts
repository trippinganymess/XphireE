import { deliverMockDraft } from "@opportunity-os/core";
import { z } from "zod";
import { apiError, authenticated, jsonBody, workspaceMutation } from "@/lib/api";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return authenticated(async (actor) => {
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) return apiError("Draft not found.", 404);
    return jsonBody(request, z.strictObject({}), () => workspaceMutation(async () => ({
      draft: await deliverMockDraft(actor, id.data),
    })));
  });
}
