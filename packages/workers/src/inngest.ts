import { inngest } from "./client.ts";
import { discoveryWorkflow, recoverDiscoveryDelivery } from "./workflows/discovery.ts";
import { peopleSearchWorkflow, recoverPeopleSearchDelivery } from "./workflows/people-search.ts";
import { monitorOpportunityWatches } from "./workflows/watchlist.ts";

export { inngest };

export const healthPingFn = inngest.createFunction(
  {
    id: "system-health-ping",
    triggers: [{ event: "opportunity-os/health.ping" }]
  },
  async ({ event, step }) => {
    const timestamp = await step.run("record-ping", async () => {
      return new Date().toISOString();
    });
    return {
      ok: true,
      receivedAt: timestamp,
      payload: event.data ?? null
    };
  }
);

export const workerFunctions = [
  healthPingFn, discoveryWorkflow, recoverDiscoveryDelivery, peopleSearchWorkflow, recoverPeopleSearchDelivery,
  monitorOpportunityWatches
];
