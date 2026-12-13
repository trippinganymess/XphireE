import Link from "next/link";
import { ArrowLeft, Target } from "lucide-react";
import { SettingsNav } from "../../settings-nav";
import { TargetProfileForm } from "../../target-profile-form";

export default function NewTargetProfilePage() {
  return (
    <div className="flex flex-col gap-6">
      <header>
        <Link
          href="/settings"
          className="inline-flex items-center gap-1.5 text-caption font-medium text-muted transition-colors hover:text-primary"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          Back to settings
        </Link>
        <div className="mt-2 flex items-center gap-2.5">
          <Target className="h-5 w-5 text-primary" aria-hidden />
          <h1 className="text-display-md text-ink">New target profile</h1>
        </div>
        <p className="mt-1 max-w-2xl text-body-md text-body">
          Define the titles, industries, locations, exclusions, and scoring
          weights used to score opportunities.
        </p>
      </header>
      <SettingsNav />
      <TargetProfileForm mode="create" />
    </div>
  );
}
