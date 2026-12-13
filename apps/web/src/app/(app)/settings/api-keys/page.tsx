import Link from "next/link";
import { ArrowLeft, KeyRound } from "lucide-react";
import { SettingsNav } from "../settings-nav";
import { ProviderKeysSection } from "../provider-keys-section";

export default function ApiKeysPage() {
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
          <KeyRound className="h-5 w-5 text-primary" aria-hidden />
          <h1 className="text-display-md text-ink">API Keys</h1>
        </div>
        <p className="mt-1 max-w-2xl text-body-md text-body">
          Manage the provider API keys used by discovery, scoring, enrichment,
          and outreach. Saved keys are encrypted at rest and scoped to this
          workspace.
        </p>
      </header>
      <SettingsNav />
      <ProviderKeysSection />
    </div>
  );
}
