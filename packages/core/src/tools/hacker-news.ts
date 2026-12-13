import { z } from "zod";
import { quarantineHiringComment } from "../security/quarantine";
import { guardedFetch } from "../security/ssrf";
import { candidateSchema, candidatesSchema, parseSourceJson, runTool, type ToolContract } from "./contract";
import type { DiscoveryCandidate, SourceContext } from "./discovery-sources";
import { writeSnapshot } from "./snapshot-store";

const api = "https://hn.algolia.com";
const site = "https://news.ycombinator.com";
const threadTitle = /^Ask HN: Who is hiring\? \([^)]+\)$/i;
const itemId = z.int().positive();
const itemFields = z.object({ id: itemId, type: z.string() });
const storyFields = itemFields.extend({
  type: z.literal("story"), author: z.literal("whoishiring"),
  title: z.string().regex(threadTitle), children: z.array(z.unknown())
});
const commentFields = itemFields.extend({
  type: z.literal("comment"), parent_id: itemId, text: z.string().min(1),
  created_at: z.iso.datetime({ offset: true })
});
const searchFields = z.object({ hits: z.array(z.unknown()) });
const threadHit = z.object({
  objectID: z.string().regex(/^\d+$/).transform(Number).pipe(itemId),
  title: z.string().regex(threadTitle), author: z.literal("whoishiring")
});

export function hackerNewsItemId(url: string): number | undefined {
  const parsed = new URL(url);
  if (parsed.hostname !== "news.ycombinator.com" || parsed.pathname !== "/item") return;
  const id = parsed.searchParams.get("id");
  if (id && /^\d+$/.test(id)) return itemId.safeParse(Number(id)).data;
}

async function readApi(path: string) {
  const endpoint = new URL(path, api);
  const result = await guardedFetch(endpoint.href);
  if (result.status !== 200 || result.url !== endpoint.href) throw new Error("Hacker News API request failed.");
  return { result, data: parseSourceJson(result.body) };
}

const hiringTool: ToolContract<{ id?: number }, z.infer<typeof candidatesSchema>, SourceContext> = {
  name: "discover_hacker_news",
  input: z.strictObject({ id: itemId.optional() }),
  output: candidatesSchema,
  async run({ id }, context) {
    if (id === undefined) {
      const params = new URLSearchParams({ query: "Ask HN: Who is hiring?", tags: "story,author_whoishiring", hitsPerPage: "10" });
      const { data } = await readApi("/api/v1/search_by_date?" + params);
      id = searchFields.parse(data).hits.map((hit) => threadHit.safeParse(hit).data).find(Boolean)?.objectID;
      if (id === undefined) return { candidates: [], notice: "No Hacker News Who is hiring? thread was found." };
    }

    const { data, result } = await readApi("/api/v1/items/" + id);
    const story = storyFields.safeParse(data).data;
    let rows: unknown[];
    let parentId: number;
    if (story?.id === id) {
      rows = story.children;
      parentId = story.id;
    } else {
      const comment = commentFields.safeParse(data).data;
      const parent = comment?.id === id && await readApi("/api/v1/items/" + comment.parent_id);
      if (!comment || !parent || storyFields.safeParse(parent.data).data?.id !== comment.parent_id) {
        return { candidates: [], notice: "Use a Hacker News Who is hiring? thread or a top-level hiring comment." };
      }
      rows = [comment];
      parentId = comment.parent_id;
    }

    const seen = new Set<number>();
    const evidence = await writeSnapshot(result.body, result.url, context.config.DATA_SNAPSHOT_DIR);
    const candidates: DiscoveryCandidate[] = [];
    for (const row of rows) {
      const comment = commentFields.safeParse(row).data;
      if (!comment || comment.parent_id !== parentId || seen.has(comment.id)) continue;
      seen.add(comment.id);
      const fields = await quarantineHiringComment(comment.text, context.keywords);
      if (!fields) continue;
      const parsed = candidateSchema.safeParse({
        ...fields, postedAt: comment.created_at, url: site + "/item?id=" + comment.id,
        source: "hacker_news", evidence
      });
      if (parsed.success) candidates.push(parsed.data);
    }
    return candidates.length ? { candidates } : {
      candidates, notice: "No Hacker News comments identified a role and an employer domain."
    };
  }
};

export function discoverHackerNews(id: number | undefined, context: SourceContext) {
  return runTool(hiringTool, { id }, context);
}
