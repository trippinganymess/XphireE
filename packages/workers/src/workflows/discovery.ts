import {
  beginDiscovery, claimDiscoveryDeliveries, completeDiscovery, deliverDiscovery, failDiscovery, planDiscoverySources, scanDiscoverySource
} from "@opportunity-os/core/discovery-worker";
import { discoveryRequested, enqueueDiscovery, inngest } from "../client.ts";
import { renderPage } from "../scraper/browser-task.ts";

export const discoveryWorkflow = inngest.createFunction({
  id: "discover-opportunities",
  triggers: [discoveryRequested],
  idempotency: "event.data.runId",
  concurrency: { key: "event.data.runId", limit: 1 },
  retries: 3,
  onFailure: async ({ event }) => {
    const request = discoveryRequested.schema.safeParse(event.data.event.data);
    if (request.success) await failDiscovery(request.data.runId);
  }
}, async ({ event, step }) => {
  const { runId } = discoveryRequested.schema.parse(event.data);
  await step.run("intake", () => beginDiscovery(runId));
  const count = await step.run("search-plan", () => planDiscoverySources(runId));
  for (let index = 0; index < count; index++) {
    await step.run("scan-source-" + index, () => scanDiscoverySource(runId, index, renderPage));
  }
  await step.run("complete", () => completeDiscovery(runId));
  return { runId };
});

export const recoverDiscoveryDelivery = inngest.createFunction({
  id: "recover-discovery-delivery", triggers: [{ cron: "* * * * *" }], concurrency: 1
}, async ({ step }) => {
  const pending = await step.run("claim-due-deliveries", () => claimDiscoveryDeliveries());
  await Promise.all(pending.map((claim) => step.run("redeliver-" + claim.id, () => deliverDiscovery(claim, enqueueDiscovery))));
});
