import { eventType, Inngest } from "inngest";
import { z } from "zod";

export const inngest = new Inngest({
  id: process.env.INNGEST_APP_ID ?? "opportunity-os",
  isDev: process.env.INNGEST_DEV === undefined && process.env.NODE_ENV === "development" ? true : undefined
});

export const discoveryRequested = eventType("opportunity-os/discovery.requested", {
  schema: z.strictObject({ runId: z.uuid(), round: z.int().positive().optional(), roundKey: z.string().optional() })
});

export const peopleSearchRequested = eventType("opportunity-os/people-search.requested", {
  schema: z.strictObject({ runId: z.uuid() })
});

export async function enqueueDiscovery(runId: string, attempt: number, round = 1) {
  // Inngest can acknowledge duplicate events. Function idempotency and DB checkpoints protect each run.
  const id = attempt === 1 ? runId : runId + "-" + attempt;
  const receipt = await inngest.send(discoveryRequested.create({ runId, round, roundKey: runId + "-" + round }, { id }));
  if (!receipt.ids.length) throw new Error("The discovery event was not acknowledged");
}

export async function enqueuePeopleSearch(runId: string, attempt: number) {
  const id = attempt === 1 ? runId : runId + "-" + attempt;
  const receipt = await inngest.send(peopleSearchRequested.create({ runId }, { id }));
  if (!receipt.ids.length) throw new Error("The people search event was not acknowledged");
}
