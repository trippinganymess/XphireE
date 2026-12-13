import { completeFollowUpReminder, createFollowUpReminders, InboxError } from "@opportunity-os/core";
import { z } from "zod";
import { apiError, authenticated, jsonBody } from "@/lib/api";

const inputSchema = z.strictObject({ action: z.enum(["create", "complete"]) });

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return authenticated(async (actor) => {
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) return apiError("Outreach item not found.", 404);
    return jsonBody(request, inputSchema, async ({ action }) => {
      try {
        const result = action === "create" ? await createFollowUpReminders(actor, id.data) : await completeFollowUpReminder(actor, id.data);
        return Response.json(result);
      } catch (error) {
        if (error instanceof InboxError) return apiError(error.message, error.status);
        throw error;
      }
    });
  });
}
