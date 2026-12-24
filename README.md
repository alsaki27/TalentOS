# TalentOS (Skarion Tracker) — Candidate Placement Dashboard

The internal system of record for candidates, the jobs they target and every application in between: job sourcing, résumé tailoring, the application engineers' queue, AI Apply preparation, follow-ups, inbox triage and a candidate portal.

**How it runs today** (production branch, deploy, database, switches): [docs/CURRENT_STATE.md](docs/CURRENT_STATE.md).

The production branch is `neon-cloudflare-migration`. Merging to it deploys to production once CI passes. `main` is stale.

## Local setup

1. `npm ci`
2. Copy `.env.example` to `.env.local`. At minimum set `DATABASE_URL` (a development or disposable PostgreSQL, never production), `JWT_SECRET` and `AI_KEYS_ENCRYPTION_SECRET`. Integrations you leave blank do not work, but the rest of the app does.
3. Prepare the database. Schema patches are in `sql/neon_fixes/` ([rules](sql/neon_fixes/README.md)); the earliest schema is in `neon/migrations/`. A from-empty bootstrap has not been verified.
4. `npm run dev`, then open `http://localhost:3000/api/health` and `/login`.

`npm run setup:check` and `npm run seed:admin` still target the retired Supabase setup. To create the first admin, set `ADMIN_EMAIL` and sign in with that verified Google account while it has no profile. Later accounts are created on the Team page; there is no public signup.

## Checks

```sh
npm run typecheck
npm run lint
npm test            # Vitest; database suites skip unless a disposable test database is configured
npm run build
npm run cf:verify   # Cloudflare wiring
```

Never point tests at a shared or production database.

## Main areas

| Route | Purpose |
|---|---|
| `/candidates`, `/candidate-dashboard` | Candidate records, résumés, answers, applications |
| `/jobs`, `/companies`, `/import-sources` | Job masterlist, imports and saved sources |
| `/job-ceo`, `/job-agent` | Automated job sourcing |
| `/candidate-job-review`, `/candidate-job-matches` | Matching review |
| `/application-queue` | Application engineers' tickets |
| `/ai-apply-queue`, `/automation`, `/ae-assist` | AI Apply work, switches and staff questions |
| `/follow-ups`, `/interviews`, `/inbox`, `/communications` | Follow-up and mail |
| `/analytics`, `/chat`, `/falood`, `/ats-score` | Reporting, read-only data assistant, résumé tools |
| `/team`, `/audit`, `/ops`, `/admin/ai` | Administration, health, backups, AI providers |
| `/portal` | Candidate portal (sign-in and invite links) |

## Imports

- **Files (CSV, TSV, JSON):** "Import file" on `/jobs` detects columns, lets you correct the mapping and deduplicates (`src/lib/normalizer/`). Only `title` is required. Basic CSV header: `title,company,location,role_tier,salary_range,source_url,notes`.
- **Greenhouse, Lever, Ashby, USAJobs:** "Import from ATS" on `/jobs`. USAJobs needs `USAJOBS_API_KEY` and `USAJOBS_USER_AGENT`.
- **LinkedIn scraper JSON:** `POST /api/import/linkedin`.
- **External crawler:** `POST /api/integrations/crawler/jobs` and `/heartbeat` with `Authorization: Bearer $CRAWLER_API_KEY`.

## Scheduled work

Cloudflare cron triggers (`wrangler.toml`, `worker-entry.mjs`) and GitHub Actions (`.github/workflows/scheduled-jobs.yml` and the ingest workflows) call `/api/cron/*` with `CRON_SECRET`. Without the secret those calls are refused.

## Backups

The scheduled workflow calls `/api/cron/backup` daily, which stores a JSON snapshot of the core tables in file storage. `/ops` lists backups, downloads one on demand and can restore one (admin only, confirmation phrase required). A restore upserts records; it is not a point-in-time database recovery.

## Architecture notes

- Next.js 14 App Router on Cloudflare Workers through OpenNext.
- Server code queries PostgreSQL through `src/server/db/neon.ts`.
- Authorization is enforced in the application: `src/middleware.ts` requires a session except on its listed public and machine-authenticated paths, and routes check roles.
- AI providers, models and keys are managed in `/admin/ai` and stored encrypted in the database.

## More documents

- [Public API](docs/public-api.md)
- [Integrations](docs/integrations.md)
- [AI Apply change notes](docs/ai-auto-apply/CONTEXT.md)
- [QA checklist](QA_CHECKLIST.md)
- [Roadmap](ROADMAP.md) (historical reasoning)

`HANDOVER.md` and other dated plans and reports are historical records.
