import { createDb } from "@opportunity-os/db";
import { agentRuns } from "@opportunity-os/db/schema";
import { and, eq } from "drizzle-orm";

export type ModelRunContext = Pick<typeof agentRuns.$inferInsert,
  "workspaceId" | "runId" | "workflowId" | "stepName" | "agentRole" | "promptVersion">;

type Outcome = Pick<typeof agentRuns.$inferInsert, "tokensIn" | "tokensOut" | "costUsd" | "errorStack"> & {
  status: "succeeded" | "invalid_output" | "failed";
};

export async function reserveModelAudit({ workspaceId, runId, workflowId, stepName, agentRole, promptVersion }: ModelRunContext,
  model: string) {
  const db = createDb();
  const startedAt = new Date();
  const [audit] = await db.insert(agentRuns).values({
    workspaceId, runId, workflowId, stepName, agentRole, promptVersion, model, status: "running", toolsCalledJson: [], startedAt
  }).returning({ id: agentRuns.id });
  if (!audit) throw new Error("Could not reserve a model audit record.");

  return (outcome: Outcome) => {
    const completedAt = new Date();
    return db.update(agentRuns).set({ ...outcome, completedAt, latencyMs: completedAt.getTime() - startedAt.getTime() })
      .where(and(eq(agentRuns.workspaceId, workspaceId), eq(agentRuns.id, audit.id)));
  };
}
