import { importOpportunities, InvalidOpportunityImport, opportunityImportSchema } from "@opportunity-os/core";
import { apiError, authenticated, jsonBody } from "@/lib/api";

export function POST(request: Request) {
  return authenticated((actor) => jsonBody(request, opportunityImportSchema, async (body) => {
    try {
      return Response.json(await importOpportunities(actor, body));
    } catch (error) {
      if (error instanceof InvalidOpportunityImport) return apiError(error.message, 400);
      throw error;
    }
  }));
}
