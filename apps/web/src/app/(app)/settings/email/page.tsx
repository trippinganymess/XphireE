import { ArrowLeft, Mail } from "lucide-react";
import Link from "next/link";
import { SettingsNav } from "../settings-nav";
import { EmailSettingsForm } from "./email-settings-form";

export const metadata = {
  title: "Email details"
};

export default function EmailSettingsPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link
          href="/settings"
          className="inline-flex items-center gap-1.5 text-caption font-medium text-muted transition-colors hover:text-primary"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          Back to settings
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-2.5">
          <Mail className="h-5 w-5 text-primary" aria-hidden />
          <h1 className="text-display-md text-ink">Email details</h1>
        </div>
        <p className="mt-1 max-w-2xl text-body-md text-body">
          Your voice guide, email signature, and compliance footer. Drafts and
          sends use these exactly as written.
        </p>
      </div>

      <SettingsNav />
      <EmailSettingsForm />
    </div>
  );
}
