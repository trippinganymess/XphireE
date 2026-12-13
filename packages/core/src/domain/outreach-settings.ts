import { createDb } from "@opportunity-os/db";
import { workspaceSettings } from "@opportunity-os/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { LocalActor } from "../auth/local-owner";
import { loadConfig } from "../config";
import { lockOpportunityWorkspace } from "./opportunity-reconciliation";

const integer = z.string().regex(/^\d+$/, "Enter a whole number.").transform(Number);
export const outreachSettingsSchema = z.strictObject({
  dailySendCap: integer.pipe(z.number().int().min(0).max(1000)),
  dossierCompletenessThreshold: integer.pipe(z.number().int().min(0).max(100)),
});

export async function readOutreachSettings({ workspaceId }: LocalActor) {
  const [saved] = await createDb().select({
    dailySendCap: workspaceSettings.dailySendCap,
    dossierCompletenessThreshold: workspaceSettings.dossierCompletenessThreshold,
  }).from(workspaceSettings).where(eq(workspaceSettings.workspaceId, workspaceId));
  if (saved) return saved;
  const config = loadConfig();
  return { dailySendCap: config.DEFAULT_DAILY_SEND_CAP, dossierCompletenessThreshold: config.DEFAULT_DOSSIER_COMPLETENESS_THRESHOLD };
}

export async function saveOutreachSettings(actor: LocalActor, values: z.infer<typeof outreachSettingsSchema>) {
  return createDb().transaction(async (db) => {
    await lockOpportunityWorkspace(db, actor.workspaceId);
    await db.insert(workspaceSettings).values({ workspaceId: actor.workspaceId, ...values })
      .onConflictDoUpdate({ target: workspaceSettings.workspaceId, set: values });
    return values;
  });
}
