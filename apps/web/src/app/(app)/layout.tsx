import { getLocalActor } from "@opportunity-os/core";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { auth, signOut } from "@/lib/auth";

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const session = await auth();
  const email = session?.user?.email;
  if (!await getLocalActor(email)) redirect("/login");

  async function logout() {
    "use server";
    await signOut({ redirectTo: "/login" });
  }

  return <AppShell userEmail={email} onSignOut={logout}>{children}</AppShell>;
}
