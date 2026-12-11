"use client";

import { Settings } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { UserProfileSection } from "./user-profile-section";
import { TargetProfilesSection } from "./target-profiles-section";
import { ProviderHealthSection } from "./provider-health-section";

export default function SettingsPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <Settings className="h-5 w-5 text-teal-700" aria-hidden />
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Settings
          </h1>
          <Badge variant="active">Phase 1</Badge>
        </div>
        <p className="mt-1 max-w-2xl text-sm text-slate-600">
          Configure the profile and target definitions that scoring, dossiers,
          and drafting will use. Saves apply to this local workspace only.
        </p>
      </div>

      <UserProfileSection />
      <TargetProfilesSection />
      <ProviderHealthSection />
    </div>
  );
}
