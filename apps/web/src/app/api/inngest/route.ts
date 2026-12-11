import { inngest, workerFunctions } from "@opportunity-os/workers";
import { serve } from "inngest/next";

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: workerFunctions
});
