import { listOpportunities } from "@opportunity-os/core";
import { authenticated } from "@/lib/api";

export function GET() {
  return authenticated(async (actor) => Response.json({ opportunities: await listOpportunities(actor) }));
}
