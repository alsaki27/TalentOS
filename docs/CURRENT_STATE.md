# TalentOS current state

For local validation of AE routing and worker handoff, see [Run the handoff tests on Windows](ai-auto-apply/CONTEXT.md#run-the-handoff-tests-on-windows). These tests use synthetic records in a disposable database.

Checked 24 December 2026 against `neon-cloudflare-migration` at `cbe4ae1d`. Sources: the code, `wrangler.toml`, `sql/neon_fixes/`, GitHub Actions run history and the written records linked below. The production database and Cloudflare settings were not read.

This page separates four things:

- **Built**: the code is in the production branch.
- **Configured**: `wrangler.toml` allows it. A database switch or approval may still be needed.
- **Schema recorded**: a workflow run or written record shows the migration was applied to production.
- **Proven**: a written record shows it working on a real portal.

Update this page when one of these changes. Dated plans and reports elsewhere in the repository are history.

## Platform

| Part | Current |
|---|---|
| Production branch | `neon-cloudflare-migration` (`main` is stale) |
| App | Next.js 14, built with OpenNext, Cloudflare Worker `skarion-talent-os`, `https://talent.skarion.com` |
| Database | Self-hosted PostgreSQL, reached through Cloudflare Hyperdrive. `src/server/db/neon.ts` picks the driver from the connection string; the name is historical |
| Files | R2 or SharePoint (`RESUME_STORAGE_PROVIDER`). Approved résumé PDFs are also staged in the `RESUME_PDF_STAGING` R2 binding |
| Sign-in | TalentOS session cookies. Staff and candidates use email and password or Google |
| Supabase | Leftover client in `src/lib/supabase.ts` and a few scripts. It is not the application database |
| Scheduled work | Worker cron triggers (`wrangler.toml`, `worker-entry.mjs`) and `.github/workflows/scheduled-jobs.yml`. The crons in `vercel.json` belong to the retired Vercel setup |

## Release

- CI (`.github/workflows/ci.yml`) runs on pull requests and on pushes to `main` and the production branch: config and type checks, typecheck, lint, tests, some PostgreSQL suites, recorder extension tests and both builds. Browser E2E tests are turned off. Database tests without a configured test database skip.
- `.github/workflows/deploy.yml` deploys after CI succeeds on the production branch. A merge is therefore a production release. A commit that is no longer the branch head is skipped.
- Automatic deploys run no SQL. Migrations are applied by a manual dispatch or a one-off workflow.
- Last deploy checked: run `51648248204` for `cbe4ae1d` (24 December).

## Scheduled jobs known to fail

On 24 December, `Scheduled Jobs` history showed the AI digest (HTTP 502 or 500) and backup (HTTP 503) steps failing on every run sampled. **Do not rely on `/api/cron/backup` for backups.** Job categorization had been timing out; a time limit was added on 24 December and has not yet been seen to pass a scheduled run.

## Production schema record

| Migrations | Record of application |
|---|---|
| 163–182 | Deploy run `49030134499` (12 December) |
| 183 | Deploy run `49056772888` (13 December) |
| 184, 185 | Workflow runs `49077479780`, `49104685868` |
| 186 | [Main database record](../talentos-docs/MAIN_DB_M186_2026-12-14.md) |
| 188 | Run `49880870959` (16 December) |
| 189–192 | **No record found**, although configured features depend on portal coverage and application routes. Check the database catalog |
| 193–198 | One-off workflow runs, 18–19 December |
| 199 | **No record found** |
| 200 | No apply run. The 201 workflow read its columns before applying 201 |
| 201 | Run `50651647014` (20 December) |
| 202–216 | **No record found.** See [the file inventory](ai-auto-apply/RELEASE_202_216.md). `scripts/release/apply-ai-apply-schema.sh` stops at 182 |
| 223 | Sign-in attempt limit. Run the manual workflow `add-login-throttle.yml` after merge; until then the limit is not enforced |

There is no numbered 187 file. A missing record does not prove a migration is absent.

## AI Apply

- Freefall learned rules: a recovery with 90% of at least 20 results on a portal, or all of at least 3 on one employer's board, is chosen without a model call (recorded as `freefall-learned-v1`). On since 25 December 2026 through `AI_APPLY_FREEFALL_LEARNED` in `wrangler.toml`; removing it restores model-only advice. It rarely acts until about two weeks of recoveries are recorded. Compare it with the model then, using `scripts/replay-freefall-history.ts`.
- Gap Finder (`ai_apply_gap_finder`): needs `sql/neon_fixes/221_ai_apply_gap_finder.sql` and its register workflow. It starts in Shadow. The manual workflow `switch-on-agent-upgrades.yml` moves this agent, the Answer Auditor and the Question Normaliser to Suggest, one at a time. Once a day it sorts stops that hit three or more tickets in a week into a kind of fix; in Suggest, admins and managers see the briefs under Automation → Agents.
- Answer Auditor (`ai_apply_answer_auditor`): needs `sql/neon_fixes/220_ai_apply_answer_auditor.sql` and its register workflow, neither run by the merge. It starts in Shadow. In Suggest it flags saved answers for staff to keep or retire, and both sides of an open contradiction are withheld from forms.
- Question Normaliser (`ai_apply_question_normaliser`, GLM 5.3 Flash with Qwen 3.7 Plus checking every match): needs `sql/neon_fixes/219_ai_apply_question_normaliser.sql` and its register workflow, neither run by the merge. It starts in Shadow. It proposes that a new wording means one of the standard declarations; a person accepts once, and revoking the `ai_apply_question_aliases` row (`revoked_at`) undoes it.

TalentOS decides which tickets are eligible and hands them to the Windows worker in the separate `talent-os-ai` repository. The worker prepares the form and stops at Review. Staff submit. Worker settings and versions are not covered by this page.

### Switches

An automation works only when the environment allows it, its database switch in `/automation` is on, and **Pause all** is off. Agent modes are also set in the database.

The last written record of the database switches is [14 December](../talentos-docs/RELEASE_VERIFICATION_2026-12-14.md): features off and Pause all on. **Their current values are unknown here**; read them in `/automation`.

### Configured in `wrangler.toml`

| Capability | Setting | Limits |
|---|---|---|
| Ticket events, agents, live AE help, ATS preparation | `AI_APPLY_TICKET_EVENTS_ENABLED`, `AI_APPLY_AGENTS_ENABLED`, `AE_LIVE_HANDOFF_ENABLED`, `AI_APPLY_ATS_PREPARATION_ENABLED` = true | Database switches apply |
| Approved destinations | `AI_APPLY_ATS_PREPARATION_SITES` | Greenhouse, Lever, Ashby and LinkedIn origins; exact posting paths for listed Workday and EU Greenhouse jobs |
| Public HTTPS job forms | `AI_APPLY_PUBLIC_HTTPS_PREPARATION` = true | Form discovery only (no facts or résumé, except approved embedded Greenhouse), with a PC that advertises it; not for tickets with a verified route |
| Application routes | `JOB_APPLICATION_ROUTES_ENABLED` = `verified-external` | Only existing verified external routes |
| Portal playbooks | `AI_APPLY_PORTAL_PLAYBOOKS_ENABLED` = true | Approved playbook and capture per route; the PC opts in too |
| Reviewed generic forms | `AI_APPLY_GENERIC_FORMS_V1`, `AI_APPLY_REVIEWED_GENERIC_FORMS_V1` = true | Inert as configured: no `generic` origin is listed. Also needs an exact grant and migrations 203, 204 and 207 |
| LinkedIn employer link | `AI_APPLY_LINKEDIN_EMPLOYER_HANDOFF` = `lab1-reviewed-v1` | A fixed set of reviewed tickets on one lab PC |
| Field matching | build values `TALENTOS_MATCHING_POLICY` = `suggest-3x5`, `TALENTOS_OUTBOX_POLICY` = `answers` | At most 3 rounds in 5 minutes. Queued work goes only to the four answer and review agents, the Posting Screener, the Question Normaliser and the Destination Resolver |
| Pilot list | `AI_APPLY_PILOT_SOURCE` = `database` | Needs `AI_APPLY_ROLLOUT=pilot` |
| Alert backup owner | `AI_APPLY_FALLBACK_MANAGER_ID` | Used when a ticket has no eligible team or owner |

### Account handling

| Setting | Value |
|---|---|
| `ACCOUNT_RECOVERY_ENABLED` (password reset, email verification) | true, for the origins in `ACCOUNT_RECOVERY_ORIGINS`; the database switch also applies |
| `ACCOUNT_RECOVERY_VERIFICATION_LINKS_ENABLED` | true |
| `EXTENSION_TICKETLESS_CREDENTIALS_ENABLED` | true |
| `AI_APPLY_BOT_TERMS_ACCEPTANCE_ENABLED` | true; each candidate still needs a recorded authorization |
| `LAB_SIGNUP_VERIFICATION` | the one-time grant in `wrangler.toml` expired on 21 December |
| `AI_APPLY_WORKDAY_ACCOUNTS_ENABLED` | true |

#### Workday accounts without an AE

With `AI_APPLY_WORKDAY_ACCOUNTS_ENABLED` = `true`, mail recovery configured and the `account_recovery` database switch effective, the worker holding an AI Apply ticket on an exact `https://<tenant>.wd<n>.myworkdayjobs.com` origin may create the candidate's account, verify it from the shared inbox, sign in and reset a rejected password. The facts response carries `workdayAccountAutomation: true`; `ACCOUNT_RECOVERY_ORIGINS` need not list the tenant, and a mail link must be on that same origin. Tickets with a reviewed playbook or a tenant portal grant keep their own account policy. Terms still need `AI_APPLY_BOT_TERMS_ACCEPTANCE_ENABLED` and the candidate's authorization. CAPTCHA, SMS and authenticator screens go to a person, and nothing submits an application. The worker must run with `TALENTOS_ACCOUNT_RECOVERY_ENABLED=true`.

No real account has been created yet. Mail is matched only from `otp.workday.com` and `myworkday.com`, with the subjects in `employerAccountRecoveryEmailLocator.ts`; check the first real verification message before running many tickets.

### Set outside the repository

Worker secrets are not visible here. The deploy workflow keeps any it does not set.

- `AI_APPLY_ROLLOUT` was a secret on [14 December](../talentos-docs/C0.3_DEPLOYED_CEILINGS_2026-12-14.json); its value was not read.
- `AI_APPLY_QUEUE_ENABLED` and `BROWSER_WORKER_QUEUE_ENABLED` are needed for the queue. The [Automation spec](automation-control-center/SPEC.md) describes them as live.
- `AI_APPLY_SUBMISSION_ENABLED`, `AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED` and `AI_APPLY_AUTOMATED_FINAL_ACTION_ENABLED` control older submission paths that are still in the code. They are not in `wrangler.toml`; whether any is set cannot be checked from the repository.
- `AI_APPLY_FREEFALL_SHADOW_POLICY` and `AI_APPLY_FREEFALL_RECOVERY_POLICY` are expiring policies for the form-reading pilot. Without a valid value the pilot is off.

### Built, not enabled in `wrangler.toml`

| Capability | Switch | Guide |
|---|---|---|
| Scoped employer permissions for all claims | `AI_APPLY_PORTAL_ACCESS_V1` | [Scoped preparation](ai-auto-apply/SCOPED_EMPLOYER_PREPARATION.md) |
| Manual packets, handoff view, submission proof | `AI_APPLY_MANUAL_PACKETS`, `AI_APPLY_HANDOFF_VIEW_V1`, `AI_APPLY_HUMAN_PROOF_V1` | [Manual assistance](ai-auto-apply/MANUAL_ASSISTANCE.md), [proof](ai-auto-apply/HUMAN_SUBMISSION_EVIDENCE.md) |
| Isolated employer inspection | `AI_APPLY_PORTAL_INSPECTION_V1` | [Inspection](ai-auto-apply/ISOLATED_DISCOVERY.md) |
| Visual recovery, its cases, controls and reports | `AI_APPLY_VISUAL_*` | [Visual recovery](ai-auto-apply/VISUAL_RECOVERY.md) |
| Question groups, preflight, case release | `AI_APPLY_QUESTION_GROUPS_V1`, `AI_APPLY_QUESTION_PREFLIGHT_V1`, `AI_APPLY_CASE_RELEASE_V1` | — |
| Staff time measurement | `AI_APPLY_STAFF_TIME_ENABLED`, `NEXT_PUBLIC_AI_APPLY_STAFF_TIME` | [Staff time](ai-auto-apply/STAFF_TIME.md) |

### Muse-stuck tickets and the AE Queue

The stored stages `ready_for_application` (screens used to call it Ready for AE Application) and `grunter_apply` are both shown as **AE Queue**. A tag says why a ticket needs attention: `Muse stuck` (its latest stage history moved it between `ready_for_muse` and `grunter_apply`), `Easy Apply`, or `waiting for lab worker`. The database values did not change.

The AE Queue (`/ai-apply-queue/ae`) uses the same ticket list as the AI Apply Queue. Muse-stuck tickets can be sent to the lab worker by hand. Automatic handover (`AI_APPLY_MUSE_STUCK_HANDOVER`) is on since 29 December 2026. See [the handover notes](MUSE_STUCK_HANDOVER.md).

### Also in the code

These have no `wrangler.toml` switch of their own and run when the queue does: live staff alerts, answer reuse and priority restarts, ticket-limited reruns, lost Review draft recovery, per-PC concurrency (1–5, reported by the worker) and the Workers tab for pausing PCs and candidates. Behaviour notes are in [the change notes](ai-auto-apply/CONTEXT.md).

### Proven on real portals

No written record was found in this repository of a ticket prepared to Review on a real employer portal, or of a completed account action there. Tests use synthetic fixtures. The 14 December browser qualification completed no jobs.

## Agent golden cases and prompt replay

`npx tsx scripts/eval-ai-apply-agents.ts` checks every guard against the golden cases and runs in CI. To try a new prompt, add it under `versions` in `src/lib/ai/ai-apply-agents/promptCatalog.ts` and run the manual workflow "Replay an AI Apply agent" with the agent id and that version. It fails if the new prompt is lower than the live one in any category or misses a safety case. It sends only the invented fixtures and records nothing.

## Where to read next

- [Environment template](../.env.example) for local settings
- [Deploy workflow](../.github/workflows/deploy.yml) and [SQL rules](../sql/neon_fixes/README.md)
- [Public API](public-api.md), [integrations](integrations.md)
