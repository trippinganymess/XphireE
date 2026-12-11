# Opportunity OS — Phase 0 Architecture Blueprint

## 1. Concise Architecture Plan
**Opportunity OS** is a local-first, single-workspace-scoped personal networking, lead-discovery, outreach, and follow-up engine built as a TypeScript 5 (strict mode) `pnpm` workspace monorepo (`apps/web`, `packages/db`, `packages/core`, `packages/workers`) running on Node 22+.

### Locked Stack & Reused Open-Source Packages
- **Frontend & API (`apps/web`):** Next.js (App Router), Tailwind CSS (`globals.css`, `postcss.config.mjs`), shadcn/ui, TanStack Query, TanStack Table, Auth.js (`next-auth` v5). Route Handlers stay thin (auth, Zod validation, call `packages/core`, return JSON).
- **Database (`packages/db`):** PostgreSQL 16 + `pgvector` (`1536`-dimension embeddings with HNSW index), Drizzle ORM (`drizzle-orm`, `drizzle-kit`) with versioned SQL migrations.
- **Background Workflows & Isolated Scraper (`packages/workers`):** Inngest (`inngest`) for durable retries, cron monitors, and `step.waitForEvent()` human-approval gates; isolated `crawlee` + `playwright` scraper module.
- **AI Layer (`packages/core/src/ai/`):** Vercel AI SDK (`ai`, `@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google`) + `MockAIAdapter`, routing per tier (`AI_PROVIDER_FAST` + `AI_MODEL_FAST`, `AI_PROVIDER_REASONING` + `AI_MODEL_REASONING`, `AI_EMBEDDING_PROVIDER` + `AI_EMBEDDING_MODEL` @ 1536 dims). Every LLM call uses Zod structured outputs and logs `{ run_id, agent_role, prompt_version, model, input_tokens, output_tokens, latency_ms, estimated_cost_usd }` plus workflow/step/tool/error metadata to `agent_runs`.
- **OSINT, Parsing & Network Safety (`packages/core/src/tools/`, `packages/core/src/security/`):** `exa-js`, `@tavily/core`, `@mendable/firecrawl-js`, `@mozilla/readability` + `jsdom` + `cheerio`, `unpdf`, `csv-parse`, `robots-parser`, `ipaddr.js`, `bottleneck` + `p-limit`, `deep-email-validator` (syntax/disposable/MX checks; no unrequested SMTP probing).
- **Email (`packages/core/src/providers/mail/`):** `googleapis` (Gmail OAuth2 + RFC 5322 headers), `@microsoft/microsoft-graph-client` (Microsoft Graph OAuth2 + draft-then-send + `/createReply` + `/send` + `conversationId`), `mailparser` (MIME parsing), and `MockMailProvider`.
- **Testing:** Vitest (unit & integration), Playwright (`@playwright/test`) E2E, and **MSW (`msw`) + recorded HTTP fixtures** under `packages/core/src/__tests__/fixtures/`.

### Security, CaMeL Privilege Separation & Policy Enforcement
1. **Untrusted Zone (`packages/core/src/security/quarantine.ts`):**
   - All scraped HTML, Markdown, PDF text, `opportunities.raw_description`, `evidence.snippet`, and inbound email bodies enter `quarantine.ts` wrapped in per-call random-nonce delimiters.
   - Runs `model_fast` with **zero tool definitions, zero DB write access, and zero access to secrets/API keys**. Model credentials and `agent_runs` logging live outside the extractor in `packages/core/src/ai/`.
   - Exits ONLY as strict Zod-validated structs (`ExtractedOpportunity`, `ExtractedCompany`, `ExtractedPerson`, `ExtractedSignals`, `ExtractedReply`).
2. **Trusted Zone Data Boundary (`packages/core/src/agents/`):**
   - Privileged agents receive ONLY validated JSON structs, DB IDs, provenance metadata, and user-authorized data — **never** `raw_description`, raw `snippet`, or raw email text. Raw snippets and snapshot files render only on human UI display/audit paths (`Opportunity Detail`, `Audit`).
3. **Socket-Pinned SSRF, `robots.txt` & Rate-Limit Defense (`packages/core/src/security/ssrf.ts` & `packages/workers/src/scraper/browser-task.ts`):**
   - `ssrf.ts` validates `http`/`https`, rejects `localhost`, resolves DNS A/AAAA once, validates every IP via `ipaddr.js` against `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `0.0.0.0/8`, `::1`, `fc00::/7`, `fe80::/10`, and **pins the socket `lookup` function to the validated IP** (preventing DNS rebinding). Automatic redirects are disabled; every `Location` hop (max 5) re-runs SSRF, `robots-parser`, and per-domain `Bottleneck` rate-limit checks.
   - **Browser Scraper Isolation:** `browser-task.ts` disables service workers (`serviceWorkers: 'block'`) and enforces three layers: (1) recursive CDP `Target.setAutoAttach({ autoAttach: true, waitForDebuggerOnStart: true, flatten: true })` on every newly attached page, nested frame, and worker session before `Runtime.runIfWaitingForDebugger` so `Fetch.enable({ patterns: [{ urlPattern: '*', requestStage: 'Request' }] })` validates full plaintext URLs against `allowedDomains`, `robots-parser`, `Bottleneck`, and `ssrf.ts` (failing closed if setup fails); (2) Chromium flags (`--proxy-server=http://127.0.0.1:<ephemeralPort>`, `--proxy-bypass-list=<-loopback>`, `--host-resolver-rules="MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"`, `--force-webrtc-ip-handling-policy=disable_non_proxied_udp`); and (3) **OS/container-level proxy-only egress** (`sandbox-exec` profile on macOS / isolated network namespace or container egress rule on Linux allowing Chromium outbound connections strictly to `127.0.0.1:<ephemeralPort>` and denying all direct TCP/UDP), failing closed if sandbox enforcement is unavailable. `validating-proxy.ts` resolves DNS once, blocks private/loopback/link-local/ULA CIDRs via `ipaddr.js`, and pins the TCP socket to the validated IP.
   - **Remote Search & Local-First Fetch (`exa`, `tavily`, `fetch-page.ts`):** `web_search` uses `exa`/`tavily`/`brave`/`serpapi` strictly for search discovery; all URL content retrieval passes through `fetch_page`. `fetch_page` ALWAYS fetches locally via `ssrf.ts` (socket-pinned DNS/IP check, `robots-parser`, and `Bottleneck` rate-limit check on every hop, max 5 hops) and extracts via Readability/Cheerio (or isolated `browser-task.ts` for JS-rendered pages); hosted Firecrawl URL fetching is NOT used because remote servers cannot enforce local socket-pinned SSRF, `robots.txt`, and per-hop rate limits (Firecrawl SDK is reserved solely for optional self-hosted/offline HTML-to-Markdown conversion if configured).
4. **Deterministic Authorization, `send_gate` & Outbox Crash Safety (`packages/core/src/security/policy-gate.ts`, `packages/core/src/domain/outreach.ts`):**
   - Separates `canApprove()` from `canScheduleOrDispatch()` (both deterministic, outside any LLM):
     - **`canApprove()`** (runs on `POST /api/drafts/[id]/approve`): verifies `dossier_exists && dossier.send_gate.ready === true && dossier.expires_at > now`, `!is_suppressed` (email, domain, and person-level), valid non-generic/verified/approved `recipient_email`, `qa_passed === true`, `claims_verified === true`, `hooks_used.length <= 2`, and `do_not_mention_clean === true`. Records `approved_by_user_id`, `approved_at`, `dossier_id`, `dossier_version`, and `draft_version`.
     - **`canScheduleOrDispatch()`** (runs at scheduling and again immediately before dispatch): verifies all `canApprove()` checks PLUS `(manual_approval_matches_exact_draft_and_dossier || (workspace_settings.auto_send_tier_a === true && tier === "A" && contact_email_status === "verified"))` PLUS `daily_cap_remaining > 0` PLUS active business-hours/weekend-pause rules.
   - **Atomic Daily Cap, Logical Idempotency & `send_uncertain` Hold:**
     - Logical `idempotency_key = sha256(workspace_id | opportunity_id | person_id | sequence_id | sequence_step)` (survives dossier refreshes, while `dossier_id` + `dossier_version` are recorded on the row).
     - Dispatch transaction locks `workspace_settings` (`FOR UPDATE`), verifies `count(status IN ('sending','pending_delivery','send_uncertain','sent','bounced') within claimed_at workspace day) < daily_send_cap` (so bounced sends preserve their original day's cap charge), and atomically claims `UPDATE messages SET status='sending', claimed_at=now(), send_attempts=send_attempts+1 WHERE id=$1 AND status IN ('approved','scheduled')`.
     - Microsoft Graph uses `Prefer: IdType="ImmutableId"` with draft-then-send (`POST /me/messages` or `POST /me/messages/{id}/createReply` saving immutable `provider_message_id` + `internetMessageId` before `POST /me/messages/{id}/send` — preserving thread history as required by §8 while avoiding `/reply`'s immediate blind dispatch); Gmail embeds `rfc_message_id` / `X-OpportunityOS-Idempotency`.
     - On Graph `202 Accepted`, status transitions to `pending_delivery` until `MailProvider.reconcileSentMessage()` confirms the immutable ID / `internetMessageId` in Sent Items (`-> sent`). If a worker crashes or times out before receiving `202` or a definite `4xx/5xx`, status becomes `send_uncertain` and **remains held (never auto-retried)** until Sent Items / Gmail Sent reconciliation confirms `sent` or pre-acceptance non-acceptance evidence exists (captured synchronous 4xx/5xx before provider acceptance, or explicit manual operator override). Any correlated NDR (bounce) transitions the message to terminal `bounced` (never retried), suppresses the recipient in `suppression_list`, and immediately cancels the active sequence.

---

## 2. Exact Directory Tree
```text
.
├── AGENTS.md
├── README.md
├── .env.example
├── .gitignore
├── docker-compose.yml
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── eslint.config.mjs
├── vitest.workspace.ts
├── docs/
│   ├── blueprint.md
│   └── demo-script.md
├── apps/
│   └── web/
│       ├── package.json
│       ├── tsconfig.json
│       ├── next.config.ts
│       ├── postcss.config.mjs
│       ├── tailwind.config.ts
│       ├── playwright.config.ts
│       ├── src/
│       │   ├── app/
│       │   │   ├── globals.css
│       │   │   ├── layout.tsx
│       │   │   ├── page.tsx                  # Redirects to /today or /login
│       │   │   ├── login/page.tsx
│       │   │   ├── (app)/
│       │   │   │   ├── layout.tsx            # Shell nav, shortcuts (j/k, a, x)
│       │   │   │   ├── today/page.tsx
│       │   │   │   ├── discover/page.tsx
│       │   │   │   ├── opportunities/[id]/page.tsx
│       │   │   │   ├── pipeline/page.tsx
│       │   │   │   ├── contacts/page.tsx
│       │   │   │   ├── sequences/page.tsx
│       │   │   │   ├── inbox/page.tsx
│       │   │   │   ├── settings/page.tsx
│       │   │   │   └── audit/page.tsx
│       │   │   └── api/
│       │   │       ├── health/route.ts
│       │   │       ├── auth/[...nextauth]/route.ts
│       │   │       ├── inngest/route.ts
│       │   │       ├── oauth/[provider]/route.ts
│       │   │       ├── oauth/[provider]/callback/route.ts
│       │   │       ├── profiles/route.ts
│       │   │       ├── targets/route.ts
│       │   │       ├── opportunities/
│       │   │       │   ├── route.ts
│       │   │       │   ├── import/route.ts
│       │   │       │   └── [id]/route.ts
│       │   │       ├── discover/route.ts
│       │   │       ├── dossiers/route.ts
│       │   │       ├── drafts/
│       │   │       │   ├── route.ts
│       │   │       │   └── [id]/approve/route.ts
│       │   │       ├── outreach/send/route.ts
│       │   │       ├── sequences/route.ts
│       │   │       ├── inbox/route.ts
│       │   │       ├── contacts/
│       │   │       │   ├── import/route.ts
│       │   │       │   └── [id]/route.ts
│       │   │       ├── suppression/route.ts
│       │   │       ├── feedback/route.ts
│       │   │       ├── watchlists/route.ts
│       │   │       ├── providers/route.ts
│       │   │       ├── settings/route.ts
│       │   │       ├── audit/route.ts
│       │   │       ├── gdpr/export/route.ts
│       │   │       └── gdpr/delete/route.ts
│       │   ├── components/
│       │   │   ├── ui/                       # shadcn/ui primitives
│       │   │   ├── app-shell.tsx
│       │   │   ├── provider-health-cards.tsx
│       │   │   ├── dossier-panel.tsx
│       │   │   ├── draft-review-panel.tsx
│       │   │   └── pipeline-board.tsx
│       │   └── lib/
│       │       ├── auth.ts
│       │       ├── query-client.ts
│       │       └── server-context.ts
│       └── e2e/
│           └── critical-flows.spec.ts
├── packages/
│   ├── db/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── drizzle.config.ts
│   │   ├── drizzle/                          # Versioned SQL migrations
│   │   └── src/
│   │       ├── index.ts
│   │       ├── client.ts
│   │       ├── seed.ts
│   │       └── schema/
│   │           ├── auth.ts                   # workspaces, users, sessions, workspace_settings, provider_configs, oauth_connections
│   │           ├── profiles.ts               # user_profiles, target_profiles
│   │           ├── entities.ts               # companies, opportunities, people, contact_points, warm_paths
│   │           ├── intelligence.ts           # evidence, signals, person_dossiers, scores, feedback_events
│   │           ├── outreach.ts               # sequences, threads, messages, replies, follow_up_tasks, suppression_list
│   │           └── audit.ts                  # agent_runs, audit_logs, watchlist_items
│   ├── core/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── index.ts
│   │       ├── config.ts                     # Zod env validation + REPLACE_WITH_* rejection
│   │       ├── ai/
│   │       │   ├── client.ts                 # Vercel AI SDK tier router + agent_runs logger
│   │       │   └── mock-ai.ts
│   │       ├── security/
│   │       │   ├── crypto.ts                 # AES-256-GCM encryption/decryption
│   │       │   ├── ssrf.ts                   # Socket-pinned DNS/IP SSRF + redirect + robots + Bottleneck
│   │       │   ├── quarantine.ts             # Untrusted zone Quarantined Extractor (zero tools/DB/secrets)
│   │       │   └── policy-gate.ts            # Deterministic send_gate, canApprove, canScheduleOrDispatch
│   │       ├── providers/
│   │       │   ├── registry.ts               # Active / Missing Key / Degraded / Mock health registry
│   │       │   └── mail/
│   │       │       ├── interface.ts          # MailProvider + draft-then-send + reconciliation contract
│   │       │       ├── gmail.ts
│   │       │       ├── microsoft-graph.ts
│   │       │       └── mock-mail.ts
│   │       ├── tools/
│   │       │   ├── contract.ts               # ToolContract<Input, Output> + timeout + provenance wrapper
│   │       │   ├── ats.ts                    # Greenhouse, Lever (+EU fallback), Ashby, Workable
│   │       │   ├── web-search.ts             # Exa, Tavily, Brave, SerpAPI + MockAdapter
│   │       │   ├── fetch-page.ts             # Local socket-pinned Readability/Cheerio + snapshotter (+ optional HTML-to-MD)
│   │       │   ├── browser-task.ts           # ToolContract bridge & allowlist for isolated Playwright worker
│   │       │   ├── parse-doc.ts              # unpdf PDF/doc parser with page provenance
│   │       │   ├── extract-entities.ts       # ToolContract wrapper calling quarantine.ts
│   │       │   ├── enrich-person.ts          # GitHub public API + optional PDL/Apollo/Clearbit
│   │       │   ├── email-waterfall.ts        # Public -> Licensed -> Pattern (>=2 verified, <=0.65 conf)
│   │       │   ├── embed.ts                  # 1536-dim pgvector embedding + cosine similarity
│   │       │   └── monitor-source.ts         # Watchlist diff ToolContract
│   │       ├── agents/
│   │       │   ├── discovery.ts              # 1. Discovery Agent
│   │       │   ├── research.ts               # 2. Research Agent
│   │       │   ├── enrichment.ts             # 3. Enrichment Agent
│   │       │   ├── scoring.ts                # 4. Decision/Scoring Agent (hybrid +-15)
│   │       │   ├── person-dossier.ts         # 5. Person Dossier Agent (section 7B + deterministic send_gate)
│   │       │   ├── writing.ts                # 6. Writing Agent (2 variants + Day 3/7/14 follow-ups)
│   │       │   ├── quality.ts                # 7. Quality Agent (deterministic + LLM max 2 retries)
│   │       │   ├── follow-up.ts              # 8. Follow-Up Agent (reply classifier + sequence auto-stop)
│   │       │   └── daily-brief.ts            # 9. Daily Brief Agent
│   │       ├── domain/
│   │       │   ├── entity-resolution.ts      # canonical_domain, sha256 dedupe_key, ordered person match/merge
│   │       │   ├── csv-import.ts             # Manual CSV/URL opportunity, LinkedIn archive & warm-path import
│   │       │   ├── outreach.ts               # Atomic cap+claim, send_uncertain hold, threading, jitter
│   │       │   └── gdpr.ts                   # JSON export & full workspace delete
│   │       └── __tests__/
│   │           ├── fixtures/                 # MSW handlers & recorded HTTP fixtures
│   │           └── golden-eval/              # Phase 6 golden evals (dossier, scoring, drafting, reply)
│   └── workers/
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           ├── index.ts
│           ├── inngest.ts
│           ├── workflows/
│           │   ├── opportunity-pipeline.ts   # 17-step resumable workflow + step.waitForEvent
│           │   ├── reply-sync.ts
│           │   ├── watchlist-monitor.ts
│           │   └── daily-brief.ts
│           └── scraper/
│               ├── validating-proxy.ts       # Local HTTP/CONNECT proxy enforcing socket-pinned SSRF/robots
│               └── browser-task.ts           # Isolated Playwright/Crawlee worker
```

---

## 3. Drizzle Schema Overview, Scoring & Entity Resolution (`packages/db`)
Every domain table includes `id` (UUID PK), `workspace_id` (UUID FK -> `workspaces.id` ON DELETE CASCADE), `created_at`, and `updated_at`, with same-workspace ownership checks enforced in `packages/core`. User-owned tables carry explicit `user_id` FKs (`sessions`, `oauth_connections`, `user_profiles`, `target_profiles`, `feedback_events`, `messages.approved_by_user_id`, `audit_logs.actor_user_id`).

| Group | Tables, Enums & Constraints |
| --- | --- |
| **Auth & Config** | `workspaces`; `users` (`email` UNIQUE); `sessions` (`user_id`, `workspace_id` FKs); `workspace_settings` (`workspace_id` UNIQUE, `daily_send_cap` 15, `warmup_schedule_json`, `business_hours_json`, `jitter_min_sec` 180, `jitter_max_sec` 720, `weekend_pause` true, `open_tracking_enabled` false, `dossier_completeness_threshold` 50, `auto_send_tier_a` false, `model_routing_json`); `provider_configs` (`(workspace_id, provider_key)` UNIQUE, `encrypted_secrets_gcm`, `status`); `oauth_connections` (`(workspace_id, provider, account_email)` UNIQUE, `user_id` FK, `encrypted_tokens_gcm`, `scopes[]`, `expires_at`, `status`). |
| **Profiles** | `user_profiles` (`workspace_id`, `user_id` FK, `name`, `headline`, `cv_text`, `skills_json`, `achievements_json`, `voice_guide`, `signature`, `timezone`, `compliance_footer`); `target_profiles` (`workspace_id`, `user_id` FK, `label`, `role_titles[]`, `alternate_titles[]`, `seniority[]`, `industries[]`, `company_stages[]`, `locations[]`, `remote_policy`, `must_have_keywords[]`, `exclusion_keywords[]`, `posted_within_days`, `scoring_weights_json`). |
| **Entities** | `companies` (`(workspace_id, canonical_domain)` UNIQUE, `name`, `aliases[]`, `description`, `stage`, `headcount_band`, `location`, `ats_provider` enum `greenhouse|lever|ashby|workable|custom|null`, `ats_board_token`); `opportunities` (`(workspace_id, dedupe_key)` UNIQUE, `company_id` FK, `type` enum `job|gig|consulting|conference|vc|other`, `title`, `canonical_url`, `source`, `external_id`, `posted_at`, `discovered_at`, `raw_description`, `content_hash`, `last_change_type` enum `created|updated|unchanged`, `description_embedding` `vector(1536)` + HNSW index, `freshness_status` enum `fresh|aging|stale|closed`, `pipeline_stage` enum `new|researching|ready|contacted|replied|meeting|won|dead`, `latest_score`, `tier` enum `A|B|C|D`, `verdict` enum `pursue|watch|skip`); `people` (`(workspace_id, dedupe_key)` UNIQUE, `company_id` FK, `full_name`, `normalized_name`, `aliases[]`, `title`, `location`, `bio`, `socials_json`, `public_activity_json`, `relationship_notes`); `contact_points` (`(workspace_id, person_id, value_normalized)` UNIQUE, `person_id` FK, `type` enum `email|linkedin|github|x|phone|other`, `source_evidence_id` FK nullable for user imports, `confidence`, `verification_status` enum `verified|risky|catch_all|unknown|bounced`, `verified_at`, `is_generic`, `is_usable`); `warm_paths` (`target_company_id` FK, `target_person_id` FK, `connector_name`, `connector_email`, `relationship_type`, `strength`, `user_authorized_source`, `evidence_id` FK). |
| **Intelligence** | `evidence` (`entity_type`, `entity_id`, `source_url`, `title`, `snippet`, `content_hash`, `snapshot_path`, `retrieved_at`, `expires_at`, `claim_summary`); `signals` (`company_id` FK, `person_id` FK nullable, `type` enum `funding|hiring|launch|role_change|press|event|post|github`, `summary`, `evidence_id` FK, `occurred_at`, `expires_at`); `person_dossiers` (`person_id` FK, `opportunity_id` FK nullable, `version`, partial UNIQUE `(workspace_id, person_id, version)` where `opportunity_id IS NULL`, partial UNIQUE `(workspace_id, person_id, opportunity_id, version)` where `opportunity_id IS NOT NULL`, `dossier_json` strict §7B Zod contract, `completeness`, `send_gate_ready`, `send_gate_blockers_json`, `best_angle`, `recommended_ask`, `generated_at`, `expires_at`); `scores` (`opportunity_id` FK, `feature_breakdown_json`, `deterministic_score`, `llm_adjustment`, `total_score`, `confidence`, `rationale`, `why_now`, `risk_flags[]`, `reasons_json`, `model_version`, `user_override_score`, `user_override_verdict`); `feedback_events` (`user_id` FK, `opportunity_id` FK, `person_id` FK, `action` enum `interested|replied|meeting_booked|bad_fit|wrong_person|bad_email|opted_out`, `reason`, `feature_vector_json`, `metadata_json`). |
| **Outreach** | `sequences` (`opportunity_id` FK, `person_id` FK, `dossier_id` FK, `status`, `steps_json`, `next_run_at`); `threads` (`(workspace_id, provider, provider_thread_id)` UNIQUE, `sequence_id` FK, `person_id` FK, `subject`); `messages` (`thread_id` FK, `sequence_id` FK, `dossier_id` FK, `dossier_version`, `draft_version`, `variant_label`, `direction`, `status` enum `draft|qa_failed|approved|scheduled|sending|pending_delivery|send_uncertain|sent|bounced|failed|cancelled`, `idempotency_key` UNIQUE `(workspace_id, idempotency_key)`, `approved_by_user_id` FK, `approved_at`, `claimed_at`, `send_attempts`, `subject`, `body_text`, `claims_json`, `hooks_used_json`, `provider_message_id`, `provider_thread_id`, `rfc_message_id`, `in_reply_to`, `references_header`, `scheduled_at`, `sent_at`); `replies` (`thread_id` FK, `message_id` FK, `classification` enum `positive|referral|not_now|not_interested|ooo|bounce|unsubscribe|unknown`, `confidence`, `summary`, `received_at`); `follow_up_tasks` (`thread_id` FK, `person_id` FK, `due_at`, `status`, `action_type`, `note`); `suppression_list` (`scope` enum `email|domain|person`, `email_or_domain`, `person_id` FK nullable, partial UNIQUE `(workspace_id, email_or_domain)` where `email_or_domain IS NOT NULL`, partial UNIQUE `(workspace_id, person_id)` where `person_id IS NOT NULL`, `reason` enum `bounced|opted_out|do_not_contact|bad_email`, `source`). |
| **Observability** | `agent_runs` (`run_id`, `workflow_id`, `step_name`, `agent_role`, `prompt_version`, `model`, `status`, `tools_called_json`, `tokens_in`, `tokens_out`, `latency_ms`, `cost_usd`, `error_stack`, `started_at`, `completed_at`); `audit_logs` (`actor_type`, `actor_user_id` FK nullable, `action`, `entity_type`, `entity_id`, `metadata_json`); `watchlist_items` (`company_id` FK, `source_type`, `source_target`, `last_hash`, `last_checked_at`, `enabled`). |

### Person Dossier (§7B), Hybrid Scoring (§7) & Entity Resolution Rules
- **7-Field Fact Provenance (Mandatory):** `{ claim, source_url, evidence_id, retrieved_at, confidence, provenance, expires_at }`.
- **Dossier Contract (`dossier_json`):** `person_id`, `identity`, `current_role`, `company_context`, `timeline`, `signals`, `warm_paths` (user-authorized only), `contact_points`, `personalization_hooks` (target 3–5; `0..5` permitted in persistence so 0-hook dossiers save with an explicit blocker), `do_not_mention` (2–3), `known`, `inferred`, `unknown`, `conflicts`, `completeness` (0–100), `send_gate` (`{ ready, blockers[] }`), `best_angle`, `recommended_ask`.
- **Code-Computed `send_gate` Blockers:** Sets `ready = false` if: (1) person, email, or company domain is on `suppression_list`, (2) no usable contact point with acceptable verification status, (3) unresolved `high`-severity role/company conflict, (4) zero non-expired verified hooks OR `completeness < configured_threshold` (default 50), or (5) all primary signals expired (`expires_at < now`).
- **Hybrid Scoring (`scoring.ts`):** `total_score = clamp(0, 100, deterministic_weighted_sum + bounded_llm_adjustment[-15..+15])` across 7 configurable weights summing to 100%: (1) role/title & embedding skill similarity, (2) company stage/industry/size fit, (3) seniority alignment, (4) posting freshness decay curve, (5) signal strength, (6) contactability (verified email + warm path), (7) feedback affinity. Pre-score hard exclusions force `verdict: "skip"`, `tier: "D"` and log the rule fired.
- **Entity Resolution:**
  - *Company:* Strip protocol, `www.`, trailing slashes, and path -> lowercase root domain (`canonical_domain`).
  - *Opportunity:* `sha256(canonical_domain + "|" + (external_ats_id || stripQueryAndFragment(url) || normalizedTitle + "|" + normalizedLocation))`; re-crawls update existing row with `last_change_type: "updated"` and log an `audit_logs` change event.
  - *Person:* Lookup in order: (1) verified email or canonical social handle (`github.com/{handle}`, `linkedin.com/in/{slug}`) -> (2) `(normalized_name, canonical_domain)`. Insert only when both miss; merges append `aliases[]` and preserve `evidence` links.

---

## 4. Phased Milestones, Acceptance Criteria & Regression Test Mapping
At the end of every phase: run `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` (and `pnpm test:e2e` once wired), obtain Council approval (>= 8/10 from each active Council member), and follow the §1 confirmation gate before starting the next phase.

1. **Phase 1 (Foundation):** Monorepo, `docker-compose.yml`, Drizzle schema & initial SQL migrations (**including `person_dossiers`**), AES-256-GCM crypto & placeholder-secret config validation, local auth, `UserProfile` & `TargetProfile` CRUD, provider health registry (`Active`/`Missing Key`/`Degraded`/`Mock`), App Router shell with keyboard shortcuts (`j`/`k`, `a`, `x`), manual CSV/URL & manual LinkedIn paste/archive import, seed demo data, Vitest + MSW setup + Playwright smoke E2E.
2. **Phase 2 (Discovery Vertical Slice):** `fetch_ats_board` (Greenhouse, Lever + EU fallback, Ashby, Workable), `web_search` adapter, `fetch_page` + `unpdf` + disk snapshotter, socket-pinned SSRF/`robots.txt`/rate-limit guard, isolated Playwright `browser_task` + local validating proxy, `QuarantinedExtractor`, deterministic entity dedupe, `/discover` live progress UI.
   - *Required Tests:* **Prompt Injection Tests** + **Deduplication Tests** + **Graceful Degradation Tests**.
3. **Phase 3 (Research, Enrichment, Person Dossier & Hybrid Scoring):** Company/person briefs, GitHub + optional licensed people enrichment, email waterfall (public -> licensed -> `>=2` verified pattern `<=0.65` conf, generic exclusion), warm-path CSV import, `PersonDossier` agent (7-field provenance, `known`/`inferred`/`unknown`, conflicts, deterministic `send_gate`), hybrid Decision Model, `/opportunities/[id]` split Dossier UI + `/contacts` + `/audit`.
   - *Required Tests:* **Person Dossier & Send-Gate Tests** + **Hybrid Scoring Hard-Exclusion Tests**.
4. **Phase 4 (Grounded Drafting & Mail Integration):** Writing Agent bound to `dossier_id` (`<= 2` hooks, `do_not_mention`), deterministic + LLM Quality Gate (word counts `2–6`/`60–130`, clichés, claim `evidence_id`s, no `unknown`/`inferred` as verified, no sensitive traits, max 2 retries), hard `canApprove()` / `canScheduleOrDispatch()` API & UI enforcement, Gmail + Microsoft Graph OAuth2 + `MockMailProvider`, atomic cap+claim outbox + `send_uncertain` reconciliation + native threading, `/opportunities/[id]` draft review & `/settings` OAuth health.
   - *Required Tests:* **Evidence Grounding & Hook-Cap Tests** + **Outbox Idempotency Tests** + **Send-Gate Endpoint Rejection Tests**.
5. **Phase 5 (Replies, Sequences & Daily Brief):** Inbound reply quarantine + classifier, automatic sequence cancellation on reply/bounce/unsubscribe, Day 0/3/7/14 follow-up scheduler (business hours, ramp/warmup, 3–12 min jitter, weekend pause, daily cap, open tracking off), `/pipeline` Kanban+TanStack Table, `/inbox`, `/sequences`, `/today` Daily Brief, suppression list & GDPR export/delete.
   - *Required Tests:* **Sequence Stop on Reply/Bounce/Unsubscribe Tests** + Playwright approval-to-outbox/reply E2E.
6. **Phase 6 (Learning, Watchlists & Hardening):** `feedback_events` feature-vector logging + weight-suggestion & logistic re-scorer (`>= 50` labels), scheduled `monitor_source` watchlist cron, full prompt-injection regression & `golden-eval/` harness (dossier + scoring + drafting + reply classification), `README.md` + `docs/demo-script.md`.
