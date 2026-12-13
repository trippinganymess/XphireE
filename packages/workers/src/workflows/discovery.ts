import {
  beginDiscovery, claimDiscoveryDeliveries, completeDiscovery, deliverDiscovery, failDiscovery, planDiscoverySources, scanDiscoverySource
} from "@opportunity-os/core/discovery-worker";
import { discoveryRequested, enqueueDiscovery, inngest } from "../client.ts";
import { renderPage } from "../scraper/browser-task.ts";

export const discoveryWorkflow = inngest.createFunction({
  id: "discover-opportunities",
  triggers: [discoveryRequested],
  // Redeliveries of one round collapse, while subsequent rounds of the same run can start.
  idempotency: "event.data.roundKey",
  concurrency: { key: "event.data.runId", limit: 1 },
  retries: 3,
  onFailure: async ({ event }) => {
    const request = discoveryRequested.schema.safeParse(event.data.event.data);
    if (request.success) await failDiscovery(request.data.runId, request.data.round ?? 1);
  }
}, async ({ event, step }) => {
  const { runId, round = 1 } = discoveryRequested.schema.parse(event.data);
  if (!await step.run("intake", () => beginDiscovery(runId, round))) return { runId };
  const count = await step.run("search-plan", () => planDiscoverySources(runId));
  for (let index = 0; index < count; index++) {
    const finished = await step.run("scan-source-" + index, () => scanDiscoverySource(runId, index, renderPage));
    if (finished) break;
  }
  const outcome = await step.run("complete", () => completeDiscovery(runId, round));
  if (outcome.nextRound && outcome.delayMs !== undefined) {
    await step.sleep("wait-next-round", outcome.delayMs);
    await step.run("dispatch-next-round", async () => {
      const [claim] = await claimDiscoveryDeliveries({ id: runId, retryUnconfirmed: true, ignoreSchedule: true });
      if (claim) await deliverDiscovery(claim, enqueueDiscovery);
    });
  }
  return { runId };
});

export const recoverDiscoveryDelivery = inngest.createFunction({
  id: "recover-discovery-delivery", triggers: [{ cron: "* * * * *" }], concurrency: 1
}, async ({ step }) => {
  const pending = await step.run("claim-due-deliveries", () => claimDiscoveryDeliveries());
  await Promise.all(pending.map((claim) => step.run("redeliver-" + claim.id, () => deliverDiscovery(claim, enqueueDiscovery))));
});
