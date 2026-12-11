import { createDb } from "@opportunity-os/db";
import { users, workspaces } from "@opportunity-os/db/schema";
import { loadConfig } from "../config";
import { verifyLocalCredentials } from "./local-auth";

export interface LocalActor {
  userId: string;
  workspaceId: string;
}

export async function authenticateLocalOwner(email: string, password: string) {
  const config = loadConfig();
  if (!verifyLocalCredentials(email, password, config)) return null;

  const ownerEmail = config.AUTH_LOCAL_EMAIL;
  const slug = "default";
  return createDb().transaction(async (db) => {
    await db.insert(workspaces).values({ slug, name: "Opportunity OS" }).onConflictDoNothing();
    const workspace = await db.query.workspaces.findFirst({
      where: (table, { eq }) => eq(table.slug, slug)
    });
    if (!workspace) throw new Error("Local workspace could not be initialized");

    await db.insert(users).values({ email: ownerEmail, workspaceId: workspace.id }).onConflictDoNothing();
    const owner = await db.query.users.findFirst({
      where: (table, { and, eq }) => and(eq(table.email, ownerEmail), eq(table.workspaceId, workspace.id))
    });
    if (!owner) throw new Error("Local owner does not belong to the default workspace");
    return { id: owner.id, email: owner.email, name: owner.name };
  });
}

export async function getLocalActor(email: string | null | undefined): Promise<LocalActor | null> {
  if (!email || email !== loadConfig().AUTH_LOCAL_EMAIL) return null;

  const user = await createDb().query.users.findFirst({
    where: (table, { eq }) => eq(table.email, email),
    columns: { id: true, workspaceId: true }
  });
  return user ? { userId: user.id, workspaceId: user.workspaceId } : null;
}
