import { listDueOpportunityWatches, queueWatchedOpportunity } from "@opportunity-os/core";
import { enqueueDiscovery, inngest } from "../client.ts";

export const monitorOpportunityWatches = inngest.createFunction({
  id: "monitor-opportunity-watches", triggers: [{ cron: "15 * * * *" }], concurrency: 1,
}, async ({ step }) => {
  const today = await step.run("get-monitor-day", () => new Date().toISOString().slice(0, 10));
  const watches = await step.run("get-due-opportunity-watches", () => listDueOpportunityWatches(new Date(today)));
  for (const watch of watches) {
    await step.run(`queue-watch-${watch.id}`, () => queueWatchedOpportunity(watch, today, enqueueDiscovery));
  }
  return { watched: watches.length };
});
