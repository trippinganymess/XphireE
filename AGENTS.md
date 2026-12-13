# AGENTS.md — Opportunity OS

## Setup & Commands
- **Prerequisites:** Node 22+, `pnpm` 10+, Docker (PostgreSQL 16 + `pgvector`)
- **Install:** `pnpm install`
- **Database:**
  - Start local DB: `docker compose up -d`
  - Generate migrations: `pnpm db:generate`
  - Run migrations: `pnpm db:migrate`
  - Seed demo data: `pnpm db:seed`
- **Development:** `pnpm dev` (starts `apps/web` + Inngest dev/worker hooks)
- **Verification Gates (must ALL pass at end of every phase):**
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test`
  - `pnpm build`
  - `pnpm test:e2e` (Playwright critical flows, Phase 1+ once E2E suite is wired)

## Workspace Structure
- `apps/web` — Next.js App Router UI & thin Route Handlers only
- `packages/db` — Drizzle ORM schema, versioned SQL migrations, connection & seed
- `packages/core` — Domain logic, security/SSRF/crypto, Quarantined Extractor, Tool Registry, Dossier, Scoring, Drafting, MailProvider
- `packages/workers` — Inngest state-machine workflows, scheduled monitors, isolated Playwright/Crawlee scraper

## Hard Architectural Anti-Patterns (Never Do These)
1. **No Raw Untrusted Text in Privileged Contexts:** Scraped HTML, PDFs, job descriptions, and inbound email bodies MUST enter `packages/core/src/security/quarantine.ts` first with zero tools/DB/secrets and exit only as Zod-validated JSON.
2. **No Bypassing `send_gate`:** Never approve, schedule, or send an email if `dossier.send_gate.ready === false`, `dossier` is expired, contact is suppressed, or deterministic QA checks fail.
3. **No Silent Stubs or Unlogged LLM Calls:** Missing API keys must surface explicit `Missing Key` / `MockAdapter` / `DisabledAdapter` health status. Every LLM call must use Zod structured output and log to `agent_runs`.
4. **No Domain Logic in Route Handlers:** Keep `apps/web/src/app/api/**` thin (auth, Zod parse, call `packages/core`, return JSON).
5. **No Unchecked Outbound Fetches:** All HTTP/browser fetches must pass SSRF private-IP/DNS checks, `robots.txt` checks, and per-domain rate limits.
6. **No Unprovenanced Claims:** Every dossier fact, score reason, and email sentence claim must reference real `evidence_id`s with all 7 provenance fields; missing attributes belong in `unknown`.
7. **No Duplicate Entities or Sends:** Enforce deterministic `canonical_domain`, `dedupe_key`, and outbound `idempotency_key` upserts.
8. **No Multi-Tenant Debt:** Every domain table requires `workspace_id`, `created_at`, and `updated_at`.

## Design system
- Follow DESIGN.md at the repository root for all UI work: layout, color, type, spacing and components.
- Use its tokens through the exported theme (Tailwind classes or CSS variables). Never hard-code hex, px or font values.
- Before finishing UI work, check the result against DESIGN.md.
