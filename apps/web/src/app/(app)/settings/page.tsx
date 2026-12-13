import { readOutreachSettings } from "@opportunity-os/core";
import { Settings } from "lucide-react";
import { requireWorkspaceActor } from "@/lib/workspace";
import { ApiKeysSummaryCard } from "./api-keys-summary-card";
import { OutreachLimitsSection } from "./outreach-limits-section";
import { SettingsNav } from "./settings-nav";
import { TargetProfilesSection } from "./target-profiles-section";
import { UserProfileSection } from "./user-profile-section";

export default async function SettingsPage() {
  const limits = await readOutreachSettings(await requireWorkspaceActor());
  return (
    <div className="flex flex-col gap-6">
      <div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Settings className="h-5 w-5 text-primary" aria-hidden />
          <h1 className="text-display-md text-ink">Settings</h1>
        </div>
        <p className="mt-1 max-w-2xl text-body-md text-body">
          Configure your profile, target profiles, outreach limits, email
          details, and workspace API keys.
        </p>
      </div>

      <SettingsNav />
      <UserProfileSection />
      <TargetProfilesSection />
      <OutreachLimitsSection initialLimits={limits} />
      <ApiKeysSummaryCard />
    </div>
  );
}
