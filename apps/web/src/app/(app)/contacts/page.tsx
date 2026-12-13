import { readWorkspaceContacts } from "@opportunity-os/core";
import Link from "next/link";
import { WorkspaceForm } from "@/components/workspace-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireWorkspaceActor } from "@/lib/workspace";
import { LinkedInIntakeSection } from "./linkedin-intake-section";

export default async function ContactsPage() {
  const contacts = await readWorkspaceContacts(await requireWorkspaceActor());
  const now = Date.now();
  return (
    <div className="flex flex-col gap-4">
      <header>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Contacts</h1>
        <p className="mt-1 text-sm text-slate-600">Review saved people, open their dossiers, and manage do-not-contact status.</p>
      </header>
      <LinkedInIntakeSection />
      <Card>
        <CardHeader><CardTitle>Saved contacts</CardTitle></CardHeader>
        <CardContent>
          {contacts.length ? <ul className="divide-y divide-slate-100">
            {contacts.map((contact) => <li key={contact.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div>
                <p className="font-medium text-slate-900">{contact.name}</p>
                <p className="text-xs text-slate-600">{[contact.title, contact.company].filter(Boolean).join(" · ")}</p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {contact.dossier?.opportunityId && <Link className="text-sm text-teal-700 underline"
                  href={`/opportunities/${contact.dossier.opportunityId}`}>Open dossier</Link>}
                {contact.suppressed ? <Badge variant="degraded">Do not contact</Badge> : <>
                  {contact.dossier && <Badge>{contact.dossier.expiresAt.getTime() <= now ? "Dossier expired" :
                    contact.dossier.sendGateReady ? "Dossier ready" : "Dossier blocked"}</Badge>}
                  <WorkspaceForm endpoint={`/api/contacts/${contact.id}/suppress`} button="Set do not contact" />
                </>}
              </div>
            </li>)}
          </ul> : <p className="text-sm text-slate-600">Import a contact or add contact research from an opportunity.</p>}
        </CardContent>
      </Card>
    </div>
  );
}
