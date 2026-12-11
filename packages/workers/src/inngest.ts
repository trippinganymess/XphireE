import { Inngest } from "inngest";

export const inngest = new Inngest({
  id: process.env.INNGEST_APP_ID ?? "opportunity-os"
});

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

export const workerFunctions = [healthPingFn];
