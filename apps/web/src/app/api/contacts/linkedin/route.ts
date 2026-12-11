import { importLinkedInContacts, InvalidLinkedInImport, linkedInImportSchema, listLinkedInContacts } from "@opportunity-os/core";
import { apiError, authenticated, jsonBody } from "@/lib/api";

export function GET() {
  return authenticated(async (actor) => Response.json({ contacts: await listLinkedInContacts(actor) }));
}

export function POST(request: Request) {
  return authenticated((actor) => jsonBody(request, linkedInImportSchema, async (body) => {
    try {
      return Response.json(await importLinkedInContacts(actor, body));
    } catch (error) {
      if (error instanceof InvalidLinkedInImport) return apiError(error.message, 400);
      throw error;
    }
  }));
}
