<img src="assets/icon.svg" width="64" height="64" alt="">

# TheBestNetworking

Created in [T3 Code](https://t3.codes).

## Run locally

Install with `pnpm install`. Copy `.env.example` to `.env` and set the local login password, auth secret, and encryption key. Start PostgreSQL with `docker compose up -d`, apply migrations with `pnpm db:migrate`, and optionally load demo opportunities with `pnpm db:seed`. Run `pnpm dev` to start the web app and Inngest. Sign in at [localhost:3000](http://localhost:3000) with the configured local owner account.

## MVP walkthrough

1. In **Settings**, save your outreach profile and create a target profile with weights that sum to 100.
2. In **Discover**, import a URL or CSV, or scan a public Greenhouse, Lever, or Ashby board. Open a saved opportunity and score it against the target profile. **Watch listing** queues a daily recheck through the discovery worker.
3. On the opportunity, enter a contact and an evidence-backed professional fact. Confirm the identity, check the evidence, and verify the person's named work email. The dossier shows its sources, unknowns, and current send-gate blockers.
4. Create and review a grounded draft. Approve it, then choose **Deliver with mock mail**. The mock adapter records one delivery and thread in PostgreSQL.
5. In **Sequences**, create day 3, 7, and 14 reminders. In **Inbox**, record a reply against the thread. The reply stops the sequence and cancels pending reminders. Opt-outs and bounces suppress the recipient. **Today** surfaces upcoming tasks and **Audit** shows workflow activity.

This MVP uses manual contact research, deterministic scoring and drafting, mock mail, and manual reply intake. Public ATS boards work without keys. For JavaScript-rendered pages install worker Chromium with `pnpm --filter @opportunity-os/workers exec playwright install chromium`. Browser fetching requires `sandbox-exec` on macOS or `/usr/bin/bwrap` on Linux with namespace support.

Choose a **Web search engine** in Discover for each free-text search. The Inngest worker uses that engine, and missing configuration or search errors appear in the run. DuckDuckGo is the default.

| Engine | Worker configuration |
| --- | --- |
| Exa | `EXA_API_KEY` |
| LangSearch | `LANGSEARCH_API_KEY` |
| Tavily | `TAVILY_API_KEY` |
| Google Custom Search | `GOOGLE_CUSTOM_SEARCH_API_KEY` and `GOOGLE_CUSTOM_SEARCH_ENGINE_ID` (`cx`). Existing API customers have until January 1, 2027 to transition. [Google API availability](https://developers.google.com/custom-search/v1/overview) |
| DuckDuckGo | No API key or Python installation required. |
| Brave Search | `BRAVE_SEARCH_API_KEY` |
| SearXNG | Docker or `SEARXNG_URL` set to a public instance base URL with [JSON output enabled](https://docs.searxng.org/dev/search_api.html). |

Save AI, web search, and Workable credentials in **Settings → Provider API keys**. Saved values are encrypted at rest in PostgreSQL, override the matching `.env` fallback for that workspace, and are never returned to the browser. The `.env` entries remain useful as bootstrap fallbacks.

**Search effort** controls how many web results Discover checks for a free-text search. Low checks up to 5 URLs, Mid (default) 10, High 25, and XHigh 50. High and XHigh use up to three and five query variants. A directory can lead to up to three individual openings. Configured boards are checked separately.

**Persistent** searches for 1–1,000 unique matching jobs. The worker searches in batches of up to 10 web results, skips recently scanned URLs, and refreshes its source list after eight rounds. Progress survives closing the browser. Keep the worker and Inngest running. The next round waits at least a minute, with progressively longer waits up to about an hour when no new matches appear. A target may be unreachable. Use **Stop** to keep the jobs found so far and end the search. Paid engines can consume credits on every round. Source rate limits, robots rules and access blocks still apply.

The two keyless engines retry through each other on failure and show which engine supplied the results. No paid provider is used as a fallback. With no instance URL, the worker uses the Docker CLI to pull a pinned SearXNG image on first use, enable JSON, and reuse a private container without publishing a port. Start the Docker daemon on the worker host. The first pull can take a minute. Run `docker stop opportunity-os-searxng` to remove the container. The next search recreates it.

In **Discover**, select **Search Hacker News hiring threads** to search the latest **Ask HN: Who is hiring?** thread without an API key. Leave the query empty to browse or enter a role or keyword to filter. You can also paste a specific hiring thread or top-level hiring comment URL. Discover saves posts that identify a role and an employer domain, with a link to the original comment.

## OpenRouter AI models

Save your key under **Settings → Provider API keys → OpenRouter** or set `OPENROUTER_API_KEY` on the server. The key activates OpenRouter for tiers without an explicit `AI_PROVIDER_FAST`, `AI_PROVIDER_REASONING`, or `AI_EMBEDDING_PROVIDER` setting. If you copied an older `.env.example`, remove the old provider and model overrides or set the providers to `openrouter` with free model IDs. [Create an OpenRouter key](https://openrouter.ai/keys).

Chat tiers default to `openrouter/free`. To pin a model, set `AI_MODEL_FAST` or `AI_MODEL_REASONING` to a compatible chat model ending in `:free`. [OpenRouter Free Models Router](https://openrouter.ai/openrouter/free).

`AI_EMBEDDING_MODEL` defaults to `nvidia/nemotron-3.5-embed-1b:free` and accepts compatible free embedding models. Use public, non-personal text with NVIDIA's free endpoint. [NVIDIA Nemotron 3.5 Embed 1B on OpenRouter](https://openrouter.ai/nvidia/nemotron-3.5-embed-1b:free).

Discovery uses the fast tier for structured extraction. Workflows can use `runOpenRouterReasoning` and `embedOpenRouterPublicText` from the core package. [OpenRouter rate limits](https://openrouter.ai/docs/api/reference/limits).

## Find people for an opportunity

Open a saved opportunity and use **Find people**. The people-search worker reads the employer's public team, about, people, leadership, and company pages. It can also use the selected web search engine to discover additional public company pages. Results are saved as deduplicated people with their role, location when published, social profile links, source evidence, and an immutable page snapshot.

The worker only fetches public pages through the same private-IP, DNS, `robots.txt`, rate-limit, and byte-limit checks as opportunity discovery. It never signs in to LinkedIn or scrapes a private profile. A LinkedIn or GitHub link is recorded only when the employer's public page publishes it. Finding a person does not bypass the dossier or send gate: verify their email and evidence before drafting outreach. Choose **Use in research** on a result to prefill the contact form.

## Verify

Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, and `pnpm test:e2e`. The browser suite starts its own app and Inngest processes. Create the dedicated PostgreSQL database `opportunity_os_e2e`, or set `OPPORTUNITY_OS_E2E_DATABASE_URL` to a database whose name ends in `_e2e`. Set the same variable when running `pnpm test` to include the PostgreSQL integration tests, and migrate that database first.
