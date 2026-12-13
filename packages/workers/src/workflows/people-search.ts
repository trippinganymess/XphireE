import {
  beginPeopleSearch, claimPeopleSearchDeliveries, completePeopleSearch, deliverPeopleSearch, failPeopleSearch,
  planPeopleSources, scanPeopleSource
} from "@opportunity-os/core/people-worker";
import { enqueuePeopleSearch, inngest, peopleSearchRequested } from "../client.ts";
import { renderPage } from "../scraper/browser-task.ts";

export const peopleSearchWorkflow = inngest.createFunction({
  id: "find-people",
  triggers: [peopleSearchRequested],
  idempotency: "event.data.runId",
  concurrency: { key: "event.data.runId", limit: 1 },
  retries: 3,
  onFailure: async ({ event }) => {
    const request = peopleSearchRequested.schema.safeParse(event.data.event.data);
    if (request.success) await failPeopleSearch(request.data.runId);
  }
}, async ({ event, step }) => {
  const { runId } = peopleSearchRequested.schema.parse(event.data);
  await step.run("intake", () => beginPeopleSearch(runId));
  const count = await step.run("plan-people-sources", () => planPeopleSources(runId));
  for (let index = 0; index < count; index++) {
    await step.run("scan-people-source-" + index, () => scanPeopleSource(runId, index, renderPage));
  }
  await step.run("complete", () => completePeopleSearch(runId));
  return { runId };
});

export const recoverPeopleSearchDelivery = inngest.createFunction({
  id: "recover-people-search-delivery", triggers: [{ cron: "* * * * *" }], concurrency: 1
}, async ({ step }) => {
  const pending = await step.run("claim-due-people-searches", () => claimPeopleSearchDeliveries());
  await Promise.all(pending.map((claim) =>
    step.run("redeliver-people-search-" + claim.id, () => deliverPeopleSearch(claim, enqueuePeopleSearch))));
});
