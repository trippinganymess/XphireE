import { readOutreachSettings } from "@opportunity-os/core";
import { Settings } from "lucide-react";
import { WorkspaceForm } from "@/components/workspace-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { requireWorkspaceActor } from "@/lib/workspace";
import { UserProfileSection } from "./user-profile-section";
import { TargetProfilesSection } from "./target-profiles-section";
import { ProviderHealthSection } from "./provider-health-section";
import { ProviderKeysSection } from "./provider-keys-section";

export default async function SettingsPage() {
  const limits = await readOutreachSettings(await requireWorkspaceActor());
  return (
    <div className="flex flex-col gap-6">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <Settings className="h-5 w-5 text-teal-700" aria-hidden />
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Settings
          </h1>
        </div>
        <p className="mt-1 max-w-2xl text-sm text-slate-600">
          Set your outreach profile, scoring targets, provider API keys, and review provider health.
        </p>
      </div>

      <UserProfileSection />
      <TargetProfilesSection />
      <Card>
        <CardHeader><CardTitle>Outreach limits</CardTitle></CardHeader>
        <CardContent>
          <WorkspaceForm endpoint="/api/settings/outreach" button="Save outreach limits"
            fields={{ dailySendCap: "text", dossierCompletenessThreshold: "text" }}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-medium text-slate-800">Daily delivery cap
                <Input name="dailySendCap" type="number" min={0} max={1000} required defaultValue={limits.dailySendCap} className="mt-1" />
              </label>
              <label className="text-xs font-medium text-slate-800">Minimum dossier completeness (%)
                <Input name="dossierCompletenessThreshold" type="number" min={0} max={100} required
                  defaultValue={limits.dossierCompletenessThreshold} className="mt-1" />
              </label>
            </div>
          </WorkspaceForm>
        </CardContent>
      </Card>
      <ProviderKeysSection />
      <ProviderHealthSection />
    </div>
  );
}
