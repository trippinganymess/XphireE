import Link from "next/link";
import { Activity, ArrowLeft } from "lucide-react";
import { ProviderHealthSection } from "../provider-health-section";
import { SettingsNav } from "../settings-nav";

export const metadata = {
  title: "Provider health"
};

export default function ProviderHealthPage() {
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
          <Activity className="h-5 w-5 text-primary" aria-hidden />
          <h1 className="text-display-md text-ink">Provider health</h1>
        </div>
        <p className="mt-1 max-w-2xl text-body-md text-body">
          Configuration and availability status across AI models, ATS feeds,
          search engines, enrichment providers, and mail delivery.
        </p>
      </header>
      <SettingsNav />
      <ProviderHealthSection />
    </div>
  );
}
