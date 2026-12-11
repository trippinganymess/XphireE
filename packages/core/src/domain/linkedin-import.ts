import { createDb } from "@opportunity-os/db";
import { people } from "@opportunity-os/db/schema";
import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { LocalActor } from "../auth/local-owner";
import { parseLinkedInManualImport } from "./csv-import";
import { computePersonDedupeKey, extractCanonicalSocialHandle, normalizeName } from "./entity-resolution";

export const linkedInImportSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("profile"),
    url: z.string().trim().min(1).max(4096),
    fullName: z.string().trim().min(1).max(300),
    title: z.string().trim().max(300).optional(),
    text: z.string().trim().max(20_000).refine((text) => !text.includes("\0"), "Notes cannot contain a null character.").optional()
  }),
  z.strictObject({ kind: z.literal("connections_csv"), csvText: z.string().min(1).max(1_000_000) })
]);

export class InvalidLinkedInImport extends Error {}

const linkedInUrl = sql<string>`${people.socialsJson}->>'linkedin'`;

export async function listLinkedInContacts({ workspaceId }: LocalActor) {
  return createDb().select({ id: people.id, fullName: people.fullName, title: people.title, linkedinUrl: linkedInUrl })
    .from(people).where(and(eq(people.workspaceId, workspaceId), isNotNull(linkedInUrl)))
    .orderBy(asc(people.normalizedName), asc(people.id));
}

function readLinkedInRows(input: z.infer<typeof linkedInImportSchema>) {
  if (input.kind === "profile") {
    const url = URL.parse(input.url);
    const handle = url && !url.username && !url.password && extractCanonicalSocialHandle(url.href);
    if (!handle || !handle.startsWith("linkedin.com/in/")) {
      throw new InvalidLinkedInImport("Enter a valid LinkedIn profile URL with an /in/ path.");
    }
    return [{ handle, fullName: input.fullName, title: input.title, notes: input.text }];
  }

  try {
    const parsed = parseLinkedInManualImport(input);
    if (parsed.kind !== "connections_csv") throw new Error("Expected a LinkedIn Connections CSV");
    return parsed.connections.map(({ social_handle, full_name, position }) => ({
      handle: social_handle, fullName: full_name, title: position, notes: undefined
    }));
  } catch {
    throw new InvalidLinkedInImport("Check the headers and rows in your LinkedIn Connections CSV.");
  }
}

export async function importLinkedInContacts({ workspaceId }: LocalActor, input: z.infer<typeof linkedInImportSchema>) {
  const rows = readLinkedInRows(input);
  if (!rows.length) throw new InvalidLinkedInImport("The LinkedIn export contains no contacts.");
  if (rows.length > 1000) throw new InvalidLinkedInImport("Import at most 1,000 LinkedIn connections at a time.");

  const contacts = new Map<string, typeof people.$inferInsert>();
  for (const { handle, fullName, title, notes } of rows) {
    if (!handle) continue;
    const dedupeKey = computePersonDedupeKey({ socialHandle: handle });
    contacts.set(dedupeKey, {
      workspaceId,
      dedupeKey,
      fullName,
      normalizedName: normalizeName(fullName),
      title: title || null,
      relationshipNotes: notes || null,
      socialsJson: { linkedin: new URL(`https://www.${handle}`).href }
    });
  }

  if (contacts.size) {
    const values = [...contacts.values()].sort((a, b) => a.dedupeKey.localeCompare(b.dedupeKey));
    await createDb().insert(people).values(values).onConflictDoUpdate({
      target: [people.workspaceId, people.dedupeKey],
      set: {
        fullName: sql`excluded.full_name`,
        normalizedName: sql`excluded.normalized_name`,
        title: sql`coalesce(excluded.title, ${people.title})`,
        relationshipNotes: sql`coalesce(excluded.relationship_notes, ${people.relationshipNotes})`,
        socialsJson: sql`${people.socialsJson} || excluded.socials_json`
      }
    });
  }
  return { imported: contacts.size, skipped: rows.length - contacts.size };
}
