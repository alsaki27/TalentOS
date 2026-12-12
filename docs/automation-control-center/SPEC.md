# Automation Control Center: build spec

One page, `/automation`, where admins and managers control every AI Apply automation, everyone on the team sees status, and AEs give the answers the automation needs. Shared types: `src/lib/automationTypes.ts` (do not change its shapes without updating this spec).

## Non-negotiable rules

1. **Nothing currently live may change behaviour by default.** Every new control defaults to off, and a missing `automation_controls` table means "off" for new keys and "not paused". Existing environment-flag behaviour for features already live in production (`AI_APPLY_QUEUE_ENABLED`, `AI_APPLY_ROLLOUT`, `BROWSER_WORKER_QUEUE_ENABLED`, resume pipeline, Gmail sync, LinkedIn flows) must stay exactly as today.
2. **Environment is the hard ceiling, the database is the dial.** A control is effective only when its environment variable allows it **and** the database row is enabled **and** AI Apply is not paused. The page can turn things off at any time; it can only turn something on if the environment already allows it.
3. Final Apply is never clicked by anything. LinkedIn and Indeed stay excluded wherever they are today.
4. Every write is admin/manager only, needs a reason (3–300 characters), and is audited with `recordAuditEvent` (`src/server/repositories/aiAdminAuditRepository.ts`), action `automation_control_changed`, `automation_pause_changed` or `automation_pilot_changed`.
5. Every read must tolerate missing tables (return null for that section and list the table in `missing`).
6. No secrets, passwords, reset links, codes or email bodies are ever returned.

## Database: `sql/neon_fixes/182_automation_controls.sql` (idempotent, additive)

- `automation_controls(key text PRIMARY KEY CHECK (key IN (<the 7 AutomationControlKey values>)), enabled boolean NOT NULL DEFAULT false, reason text, updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now())`, seeded with all 7 keys at `enabled = false`, `ON CONFLICT (key) DO NOTHING`.
- `ai_apply_pilot_candidates(candidate_id uuid PRIMARY KEY REFERENCES candidates(id) ON DELETE CASCADE, active boolean NOT NULL DEFAULT true, note text, added_by uuid, added_at timestamptz NOT NULL DEFAULT now())`.

## Control keys

| Key | Label | Environment ceiling | Gates |
|---|---|---|---|
| `ai_apply_pause_all` | Pause all AI Apply automation | none | When enabled (paused): no new AI Apply claims by workers, no outbox dispatch, no new account recovery, no new routing of AI Apply tickets (routing returns a named blocked reason `automation_paused`). Existing in-flight work finishes or parks. |
| `ai_apply_ticket_events` | Ticket timeline events | `AI_APPLY_TICKET_EVENTS_ENABLED=true` | Existing event-emission gate (combine with its table probe) |
| `ai_apply_agent_dispatcher` | AI agent dispatcher | `AI_APPLY_AGENTS_ENABLED=true` | `/api/cron/ai-apply-agents` |
| `ae_live_handoff` | AE live browser help | `AE_LIVE_HANDOFF_ENABLED=true` | `browserHandoffService` enabled checks, AE desk live section, and `/api/cron/browser-handoffs` (return 200 with `{skipped:true}` when off, never 5xx) |
| `ats_preparation` | ATS form preparation | `AI_APPLY_ATS_PREPARATION_ENABLED=true` | Wherever that env var is read |
| `account_recovery` | Password reset and email verification bot | `ACCOUNT_RECOVERY_ENABLED=true` | Recovery broker gate |
| `ai_apply_db_pilot_enrollment` | Pilot candidates managed in TalentOS | `AI_APPLY_ROLLOUT=pilot` **and** `AI_APPLY_PILOT_SOURCE=database` | `aiApplyEnrollment.ts`: when effective, active rows of `ai_apply_pilot_candidates` add to the environment pilot (enrolled = today's env rule exactly as now, OR candidate in the active DB list for all of that candidate's eligible tickets). When not effective, enrollment behaves exactly as today. |

## Service: `src/server/services/automationControls.ts`

- `listAutomationControlStates(): Promise<AutomationControlState[]>` (labels, descriptions, env ceilings, DB rows, effective values).
- `isAutomationEffective(key): Promise<boolean>` with a 30-second in-process cache; `isAiApplyPaused(): Promise<boolean>`.
- `setAutomationControl(key, enabled, reason, actor)`; refuses `enabled=true` when the environment ceiling is off (error code `env_ceiling_off`, HTTP 409, message naming the variable).
- Missing table → every key not enabled, not paused, no throw.

## APIs (all `export const dynamic = "force-dynamic"`, JSON, `Cache-Control: no-store`)

| Method and path | Roles | Body / query | Returns |
|---|---|---|---|
| `GET /api/automation/overview` | admin, manager, application_engineer | none | `AutomationOverview` |
| `GET /api/automation/controls` | admin, manager | none | `{ controls: AutomationControlState[] }` |
| `PUT /api/automation/controls/[key]` | admin, manager | `{ enabled: boolean, reason: string }` | `{ control: AutomationControlState }`; 409 on env ceiling |
| `POST /api/automation/pause` | admin, manager | `{ paused: boolean, reason: string }` | `{ paused: boolean }` |
| `GET /api/automation/pilot-candidates` | admin, manager | none | `{ candidates: AutomationPilotCandidate[] }` |
| `POST /api/automation/pilot-candidates` | admin, manager | `{ candidateId: string, note?: string, reason: string }` | `{ candidate: AutomationPilotCandidate }` |
| `DELETE /api/automation/pilot-candidates/[candidateId]` | admin, manager | `{ reason: string }` | `{ removed: true }` |
| `GET /api/automation/activity` | admin, manager, application_engineer | `?applicationId=&candidateId=&limit=` (≤ 200) | `{ events: AutomationActivityEvent[] }` (empty when the table is missing) |

Existing APIs the page reuses (do not change their contracts): `GET/PATCH /api/admin/ai-apply-agents` (agent modes and caps), `GET /api/ae-assist` (answer tickets, live help, review tickets), `GET/POST /api/ae-assist/suggestions`, `GET/POST /api/applications/[id]/ai-apply-answer`, component `src/components/candidates/AiApplyTicketAnswer.tsx`.

Overview data sources (each tolerant): `browser_worker_queue_jobs` (AI Apply lane counts by status), `browser_handoff_tickets`, `browser_worker_queue_workers` (online = seen in the last 2 minutes; use whatever last-seen column exists), `ai_automations` + `ai_apply_agent_settings` + `ai_apply_agent_runs` (24 h) + `ai_apply_agent_suggestions` (proposed), `ai_apply_outbox`, `employer_account_recovery_requests`, answer-needed and review-ready counts (reuse the queries in `browserHandoffService.listAeAssist` logic, not the full desk), `ai_usage_events` cost for the `AI Apply Agents` group in 24 h.

## Page: `src/app/automation/page.tsx` (client component) + `page.module.css`

Tabs: **Overview · Needs you · Controls · Agents · Lab PCs · Activity**. Refresh every 15 seconds (pause refresh while a form is open).

- **Header**: status pill (Running / Paused / Off), last refreshed time, and for admin/manager a large red **Pause all AI Apply** button (or green **Resume**) that asks for a reason.
- **Overview**: cards for queue by status, open and parked help tickets, answers needed, review ready, outbox health, recovery, agent errors, 24 h cost; a "Not installed" note listing `missing` tables.
- **Needs you**: answer-needed tickets (render `AiApplyTicketAnswer` per ticket as the AE desk does), agent suggestions with Accept / Reject (existing suggestions API), live help and parked CAPTCHA tickets with a link to `/ae-assist` for claim and resume, and review-ready tickets with links to the application.
- **Controls** (admin/manager): one row per control: label, description, environment ceiling (with a lock and "Turn on `<VAR>` in Cloudflare first" when off), toggle (asks for a reason), last change. Pilot candidates section: list, add by candidate ID, remove, with reasons.
- **Agents** (admin/manager edit, others read): table of agents with mode dropdown (off, shadow, suggest, auto), hourly cap, 24 h runs/ok/errors, pending suggestions.
- **Lab PCs**: workers with online status, last seen, advertised candidates, current ticket.
- **Activity**: latest timeline events with filters by ticket or candidate.

Add a NavBar link "Automation" in `src/app/NavBar.tsx` next to "AI Apply Queue", visible under the same condition, for admin, manager and application_engineer.

Accessibility: real buttons and labels, `role="status"` for notices, `role="alert"` for errors, no colour-only meaning (always text with colour).

## Tests

- Migration 182 applied twice on a loopback PostgreSQL (no-op second time).
- Service: env ceiling refusal, cache, missing table → all off and not paused, pause blocks every key.
- Gates: each wired gate off by default; on only when env and DB allow; pause blocks claims, dispatch, recovery and routing; `ae_live_handoff` cron returns skipped when off.
- Enrollment: unchanged behaviour unless `ai_apply_db_pilot_enrollment` is effective; when effective, env-listed candidates stay enrolled as today and active DB pilot candidates are added; an empty or malformed env list never widens anything on its own; never widens beyond the environment's rollout mode.
- APIs: role checks (403 for AE on writes), reason validation, audit row written, overview tolerant of every missing table.
- Page: renders each tab from fixture data (server-render test like `src/test/components/aiApplyTicketAnswer.test.tsx`), the pause button only for admin/manager, controls locked when env ceiling is off.
- Full `npm run typecheck`, `npm run lint`, and the new tests must pass; the existing full `npx vitest run` must still pass.
