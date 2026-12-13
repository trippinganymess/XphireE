import {
  DashboardError, pipelineStageUpdateSchema, updateOpportunityStage
} from "@opportunity-os/core/dashboard";
import { apiError, authenticated, jsonBody } from "@/lib/api";

export function PATCH(request: Request) {
  return authenticated((actor) => jsonBody(request, pipelineStageUpdateSchema, async (body) => {
    try {
      return Response.json(await updateOpportunityStage(actor, body));
    } catch (error) {
      if (error instanceof DashboardError) return apiError(error.message, error.status);
      throw error;
    }
  }));
}
