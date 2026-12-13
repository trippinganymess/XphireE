import { suppressWorkspaceContact } from "@opportunity-os/core";
import { z } from "zod";
import { apiError, authenticated, jsonBody } from "@/lib/api";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return authenticated(async (actor) => {
    const personId = z.uuid().safeParse((await params).id);
    if (!personId.success) return apiError("Contact not found.", 404);
    return jsonBody(request, z.strictObject({}), async () => {
      const saved = await suppressWorkspaceContact(actor, personId.data);
      return saved ? Response.json({ suppressed: true }) : apiError("Contact not found.", 404);
    });
  });
}
