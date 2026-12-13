# Opportunity OS — Component Decomposition

How the application divides into components, at three levels: **runtime units**
(what deploys), **capability components** (what the product does), and **UI
components** (what renders). Each row names the real files that own it today.

Companion: `docs/blueprint.md` (Phase 0 architecture), `AGENTS.md` (hard rules).

---

## 1. Runtime components (deployable units)

Four workspace packages with a strict one-way dependency rule:

```text
apps/web ──────────────► packages/core ──► packages/db ──► PostgreSQL 16 + pgvector
     │                        ▲
     │                        │
     └──► packages/workers ───┘        (workers also import db directly)
```

`core` never imports `web` or `workers`. Route handlers stay thin:
auth → Zod parse → call `core` → JSON.

| # | Component | Owns | Entry points | Must not do |
|---|-----------|------|--------------|-------------|
| 1 | **Web app** (`apps/web`) | Next.js App Router UI, auth session, thin Route Handlers, server actions | `src/app/**/page.tsx`, `src/app/api/**/route.ts`, `src/lib/auth.ts` | Domain logic, SQL, LLM calls, outbound fetches |
| 2 | **Core** (`packages/core`) | All domain logic, policy gates, quarantine, tools, AI adapters, provider registry | `src/index.ts` public surface | Import web/workers; touch the request/session layer |
| 3 | **DB** (`packages/db`) | Drizzle schema, versioned SQL migrations, connection, seed | `src/schema/*`, `src/client.ts`, `src/seed.ts` | Business rules |
| 4 | **Workers** (`packages/workers`) | Inngest durable workflows, cron monitors, isolated Playwright/Crawlee scraper | `src/inngest.ts` (registered functions) | Serve UI; run untrusted text in a tool-bearing context |

External components the app depends on (always behind an adapter, never called
directly from UI): PostgreSQL+`pgvector`, Inngest, LLM providers (OpenRouter and
direct providers), web-search engines, public ATS boards, mail providers
(Gmail/Graph interfaces + `MockMailProvider`).

### Workers registered today (`packages/workers/src/inngest.ts`)

| Function | Trigger | Purpose |
|----------|---------|---------|
| `system-health-ping` | event `opportunity-os/health.ping` | connectivity probe |
| `discoveryWorkflow` | event | run discovery + delivery |
| `recoverDiscoveryDelivery` | cron `* * * * *` | unstick unconfirmed deliveries |
| `peopleSearchWorkflow` | event | employer people search |
| `recoverPeopleSearchDelivery` | cron `* * * * *` | unstick unconfirmed deliveries |
| `monitorOpportunityWatches` | cron `15 * * * *` | re-check watched listings |

---

## 2. Capability components (vertical slices)

One row = one reason to change. DB tables and route handlers are the contract
surface between a capability and the rest of the app.

| # | Component | Responsibility | Core modules | Tables | Routes |
|---|-----------|----------------|--------------|--------|--------|
| C1 | **Identity & workspace** | Local owner sign-in, session, workspace scoping | `auth/local-auth.ts`, `auth/local-owner.ts`, `config.ts` | `users`, `workspaces`, `workspace_settings`, `sessions`, `oauth_connections` | `api/auth/*`, `/login`, layout guard |
| C2 | **Profiles & preferences** | User outreach profile, target profiles + scoring weights, outreach settings | `domain/profiles.ts`, `domain/profile-store.ts`, `domain/outreach-settings.ts` | `user_profiles`, `target_profiles`, `workspace_settings` | `api/profiles/*`, `api/settings/outreach` |
| C3 | **Provider config & health** | Encrypted API keys, per-tier provider routing, health reporting | `providers/*`, `ai/client.ts`, `ai/model-audit.ts`, `security/crypto.ts` | `provider_configs`, `agent_runs`, `audit_logs` | `api/providers/config`, `api/providers/health` |
| C4 | **Discovery** | Import (URL/CSV/LinkedIn/HN/ATS board), web search, run orchestration, delivery | `agents/discovery*.ts`, `tools/{ats,discovery-sources,hacker-news,web-search,fetch-page,snapshot-store}.ts`, `domain/{csv-import,opportunity-import,linkedin-import}.ts` | `discovery_runs`, `discovery_results`, `companies`, `opportunities`, `signals`, `evidence` | `api/discover*`, `api/opportunities/import`, `/discover` |
| C5 | **Entity resolution** | Canonical domain, dedupe keys, reconciliation | `domain/entity-resolution.ts`, `domain/opportunity-reconciliation.ts` | `companies`, `opportunities`, `people` | (internal) |
| C6 | **Quarantine / untrusted zone** | Every scraped doc, JD, PDF, or email body → nonce-delimited, tool-less extraction → Zod JSON | `security/quarantine.ts`, `tools/parse-doc.ts` | `evidence`, snapshot blobs | (internal) |
| C7 | **Research & dossier** | Contacts, evidence-backed facts, identity verification, dossier build + `send_gate` | `domain/research.ts` | `contact_points`, `person_dossiers`, `evidence`, `people` | `api/opportunities/[id]/research`, `/opportunities/[id]` |
| C8 | **People search** | Public employer pages → deduped people with provenance | `agents/people-search*.ts`, `agents/people-workflow.ts` | `people_search_runs`, `people_search_results` | `api/opportunities/[id]/people-search`, `api/people-search/[id]` |
| C9 | **Scoring** | Deterministic fit score, confidence, risk flags, feedback | `domain/scoring.ts` | `scores`, `feedback_events` | `api/opportunities/[id]/score`, `api/opportunities/[id]/feedback` |
| C10 | **Drafting & outreach policy** | Grounded draft generation, `canApprove`/`canScheduleOrDispatch`, delivery | `domain/outreach.ts`, `domain/outreach-policy.ts` | `messages`, `threads`, `suppression_list` | `api/opportunities/[id]/drafts`, `api/drafts/[id]/{approve,deliver}` |
| C11 | **Sequences & inbox** | Day 3/7/14 reminders, reply intake, suppression, stop-on-reply | `domain/inbox.ts` | `sequences`, `follow_up_tasks`, `replies`, `suppression_list` | `api/inbox/[id]`, `api/reminders/[id]`, `/sequences`, `/inbox` |
| C12 | **Dashboards & pipeline** | Today view, stage board, watchlist | `domain/dashboard.ts`, `domain/watchlist.ts` | `opportunities`, `follow_up_tasks`, `watchlist_items` | `api/pipeline`, `api/opportunities/[id]/watch`, `/today`, `/pipeline` |
| C13 | **Audit & observability** | Agent runs, audit log, source/evidence inspection | `domain/workspace-activity.ts`, `ai/model-audit.ts` | `agent_runs`, `audit_logs`, `evidence` | `api/contacts/[id]/suppress`, `/audit`, `/contacts` |

### Dependency direction inside `core`

```text
domain/*  ──► security/*, tools/*, providers/*  ──► db
agents/*  ──► domain/*, security/quarantine, tools/*
```

A capability may call `security` and `tools`; it must never reach around them to
the network. `agents/*` orchestrate but hold no UI state.

---

## 3. UI component layer (`apps/web/src`)

### 3.1 Shared shell and primitives

| Component | File | Role |
|-----------|------|------|
| `AppShell` | `components/app-shell.tsx` | nav, keyboard shortcuts, sign-out chrome |
| `WorkspaceForm` | `components/workspace-form.tsx` | generic POST form → route handler |
| `ProviderHealthCards` | `components/provider-health-cards.tsx` | per-provider status ("Missing Key" / "MockAdapter") |
| `Badge`, `Button`, `Card`, `Input` | `components/ui/*` | design primitives |
| `lib/api.ts`, `lib/query-client.tsx`, `lib/workspace.ts`, `lib/utils.ts` | `lib/*` | fetch helpers, TanStack Query, actor guard, `cn` |

### 3.2 Feature components per route

| Route | Screen component | Composition today |
|-------|------------------|-------------------|
| `/today` | `today/page.tsx` (server) | stat grid + due tasks + top opportunities |
| `/discover` | `discover/page.tsx` (492 lines) | `discovery-search`, `discovery-results`, `opportunity-table`, `discovery-api` |
| `/pipeline` | `pipeline/page.tsx` | `pipeline-board` (stage columns) |
| `/contacts` | `contacts/page.tsx` | `linkedin-intake-section` (605 lines) |
| `/opportunities/[id]` | `opportunities/[id]/page.tsx` | `research-panel` (`DossierPanel`, `ResearchForm`, `EvidenceFact`), `people-search-panel`, `draft-panel`, header + fit card |
| `/sequences` | `sequences/page.tsx` | reminder list + create form |
| `/inbox` | `inbox/page.tsx` | thread list + reply intake form |
| `/settings` | `settings/page.tsx` | `user-profile-section`, `target-profiles-section` (650 lines), `provider-keys-section`, `provider-health-section`, `scoring-weights-field`, `form-fields` |
| `/audit` | `audit/page.tsx` | run/audit timeline, evidence sources |

### 3.3 Extraction targets (largest files → components)

These are the files that still mix data-fetching, form state, and markup. Each
split is mechanical and keeps the route file as a thin server page.

| File | Lines | Split into |
|------|-------|-----------|
| `settings/target-profiles-section.tsx` | 650 | `target-profile-list`, `target-profile-card`, `target-profile-form` (reuses `scoring-weights-field`), `use-target-profiles` hook |
| `contacts/linkedin-intake-section.tsx` | 605 | `linkedin-import-form`, `linkedin-contact-list`, `use-linkedin-import` hook (shares JSON helpers with discover) |
| `discover/page.tsx` | 492 | `discovery-import-panel`, `discovery-run-status`, `discovery-empty-state`, plus shared `lib/json-http.ts` |
| `settings/user-profile-section.tsx` | 445 | `user-profile-form`, `outreach-tone-fields` |
| `settings/provider-keys-section.tsx` | 363 | `provider-key-row`, `provider-key-form` |
| `opportunities/[id]/research-panel.tsx` | — | `dossier-summary`, `dossier-blockers`, `evidence-fact-list`, `contact-form` |

**Duplication to consolidate:** `isRecord`, `readJson`, `readErrorMessage`,
`asStringOrNull`, and `parseImportResult` currently exist in both
`discover/page.tsx` and `contacts/linkedin-intake-section.tsx`; they belong in
`lib/json-http.ts` plus a shared `ImportResult` type module.

### 3.4 Proposed folder shape

```text
apps/web/src/components/
├── ui/                 # primitives (unchanged)
├── shell/              # app-shell, nav, shortcuts
├── discovery/          # import, results, run status
├── contacts/           # linkedin intake, contact rows
├── opportunity/        # dossier, evidence, people-search, draft
├── settings/           # profile, targets, provider keys
└── shared/             # workspace-form, provider-health, json-http
apps/web/src/lib/hooks/ # query hooks per capability (C1–C13)
```

Route files keep only: parse params, load actor, call `core`, render a screen
component. Any `"use client"` boundary moves into the feature folder.

---

## 4. End-to-end flows between components

```text
Discover ─► Discovery run (worker)
             └─ fetch_page (SSRF + robots + rate limit) ─► quarantine ─► Zod JSON
                                                             └─► entity resolution ─► opportunities + evidence

Opportunity ─► Research (C7) ─► evidence + facts ─► dossier ─► send_gate (ready?)
                                                        └─► Drafting (C10) ─► approve ─► deliver ─► thread

Sequence (C11) ─► follow-up tasks ─► reply intake ─► stop sequence + suppress recipient

Watchlist (C12) ─► hourly cron ─► re-fetch listing ─► reconciliation ─► signals
```

Every arrow that carries untrusted text passes through **C6 quarantine**; every
arrow that sends mail passes through **C10 policy**.

---

## 5. Rules that keep the components separate

1. **One owner per rule.** `send_gate` lives in C10 only; scoring in C9 only.
2. **Route handlers are adapters.** No SQL, no prompt strings, no `fetch` of
   untrusted URLs inside `apps/web/src/app/api/**`.
3. **Untrusted → typed JSON at the boundary.** C6 is the only door in.
4. **Adapters, not branches.** Provider/mail/search differences hide behind
   `providers/registry.ts` and health statuses; call sites never switch on vendor.
5. **Shared primitives, not shared state.** Cross-feature reuse goes through
   `components/ui` or `lib/`, never by importing another route's internals.
6. **Everything workspace-scoped.** Any new table joins C1's scoping
   (`workspace_id`, `created_at`, `updated_at`).

---

## 6. Suggested order of work

1. `lib/json-http.ts` + shared import types (removes two copies of parsing code).
2. Split `discover/page.tsx` into import panel / status / results.
3. Split `linkedin-intake-section.tsx` into form + list + hook.
4. Split `target-profiles-section.tsx` into list / card / form.
5. Move `opportunity/[id]` panels into `components/opportunity/`.
6. Fold `today` + `pipeline` cards onto shared `ui` primitives.

Verification after each step: `pnpm typecheck && pnpm lint && pnpm test && pnpm build`.
