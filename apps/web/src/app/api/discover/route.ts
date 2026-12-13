import { DiscoveryRequestError, discoveryRequestSchema, startDiscoveryRun } from "@opportunity-os/core";
import { enqueueDiscovery } from "@opportunity-os/workers/client";
import { apiError, authenticated, jsonBody } from "@/lib/api";

export function POST(request: Request) {
  return authenticated((actor) => jsonBody(request, discoveryRequestSchema, async (body) => {
    try {
      const run = await startDiscoveryRun(actor, body, enqueueDiscovery, request.headers.get("Idempotency-Key"));
      return Response.json({ run }, { status: run.status === "queued" || run.status === "running" ? 202 : 200 });
    } catch (error) {
      if (error instanceof DiscoveryRequestError) return apiError(error.message, error.status);
      throw error;
    }
  }));
}
