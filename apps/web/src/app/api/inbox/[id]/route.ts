import { InboxError, recordOutreachReply, replyInputSchema } from "@opportunity-os/core";
import { z } from "zod";
import { apiError, authenticated, jsonBody } from "@/lib/api";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return authenticated(async (actor) => {
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) return apiError("Outreach thread not found.", 404);
    return jsonBody(request, replyInputSchema, async (input) => {
      try {
        return Response.json({ reply: await recordOutreachReply(actor, id.data, input) });
      } catch (error) {
        if (error instanceof InboxError) return apiError(error.message, error.status);
        throw error;
      }
    });
  });
}
