import { readWorkspaceContacts } from "@opportunity-os/core";
import Link from "next/link";
import { Users } from "lucide-react";
import { WorkspaceForm } from "@/components/workspace-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireWorkspaceActor } from "@/lib/workspace";
import { LinkedInIntakeSection } from "./linkedin-intake-section";

export default async function ContactsPage() {
  const contacts = await readWorkspaceContacts(await requireWorkspaceActor());
  const now = Date.now();
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-primary" aria-hidden />
            <h1 className="text-display-md text-ink">Contacts</h1>
          </div>
          <p className="mt-1.5 max-w-2xl text-body-sm text-body">
            Review saved people, open their dossiers, and manage do-not-contact status.
          </p>
        </div>
        <span className="inline-flex items-center rounded-full border border-hairline bg-canvas-soft px-2.5 py-1 font-mono text-code text-muted">
          {contacts.length} saved
        </span>
      </header>

      <LinkedInIntakeSection />

      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>Saved contacts</CardTitle>
          <span className="font-mono text-code text-muted">
            {contacts.length} {contacts.length === 1 ? "contact" : "contacts"}
          </span>
        </CardHeader>
        <CardContent className="p-0">
          {contacts.length ? (
            <ul className="divide-y divide-hairline-soft">
              {contacts.map((contact) => (
                <li
                  key={contact.id}
                  className="flex flex-wrap items-start justify-between gap-3 px-5 py-4 transition-colors hover:bg-canvas-soft"
                >
                  <div className="min-w-0">
                    <p className="text-title-sm text-ink">{contact.name}</p>
                    <p className="mt-0.5 text-body-sm text-body">
                      {[contact.title, contact.company].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    {contact.dossier?.opportunityId && (
                      <Link
                        className="text-caption font-medium text-ink underline decoration-hairline-strong underline-offset-4 transition-colors hover:text-primary hover:decoration-primary"
                        href={`/opportunities/${contact.dossier.opportunityId}`}
                      >
                        Open dossier
                      </Link>
                    )}
                    {contact.suppressed ? (
                      <Badge variant="degraded">Do not contact</Badge>
                    ) : (
                      <>
                        {contact.dossier && (
                          <Badge
                            variant={
                              contact.dossier.expiresAt.getTime() <= now
                                ? "mock"
                                : contact.dossier.sendGateReady
                                  ? "active"
                                  : "missing"
                            }
                          >
                            {contact.dossier.expiresAt.getTime() <= now
                              ? "Dossier expired"
                              : contact.dossier.sendGateReady
                                ? "Dossier ready"
                                : "Dossier blocked"}
                          </Badge>
                        )}
                        <WorkspaceForm endpoint={`/api/contacts/${contact.id}/suppress`} button="Set do not contact" variant="secondary" />
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 py-12 text-center text-body-sm text-muted">
              Import a contact or add contact research from an opportunity.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
