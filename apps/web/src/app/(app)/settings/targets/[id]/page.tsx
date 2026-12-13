import Link from "next/link";
import { ArrowLeft, Target } from "lucide-react";
import { SettingsNav } from "../../settings-nav";
import { TargetProfileForm } from "../../target-profile-form";

export default async function EditTargetProfilePage({
  params
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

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
          <h1 className="text-display-md text-ink">Edit target profile</h1>
        </div>
        <p className="mt-1 max-w-2xl text-body-md text-body">
          Adjust the criteria and scoring weights for this target.
        </p>
      </header>
      <SettingsNav />
      <TargetProfileForm mode="edit" targetId={id} />
    </div>
  );
}
