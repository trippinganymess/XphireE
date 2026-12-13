import { getLocalActor } from "@opportunity-os/core";
import { redirect } from "next/navigation";
import { auth } from "./auth";

export async function requireWorkspaceActor() {
  const actor = await getLocalActor((await auth())?.user?.email);
  if (!actor) redirect("/login");
  return actor;
}
