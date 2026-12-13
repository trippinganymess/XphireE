import { PeopleSearchError, peopleSearchRequestSchema, startPeopleSearch } from "@opportunity-os/core";
import { enqueuePeopleSearch } from "@opportunity-os/workers/client";
import { apiError, authenticated, jsonBody } from "@/lib/api";

export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return authenticated((actor) => jsonBody(request, peopleSearchRequestSchema, async (body) => {
    try {
      const { id } = await context.params;
      const run = await startPeopleSearch(actor, id, body, enqueuePeopleSearch,
        request.headers.get("Idempotency-Key"));
      return Response.json({ run }, {
        status: run.status === "completed" || run.status === "failed" ? 200 : 202
      });
    } catch (error) {
      if (error instanceof PeopleSearchError) return apiError(error.message, error.status);
      throw error;
    }
  }));
}
