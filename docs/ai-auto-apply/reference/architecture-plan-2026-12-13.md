# TalentOS AI Auto Apply — Architecture and Chunked Implementation Plan

> A planning file for AI implementers and the owner. Every fact has a source. Anything that is not verified is marked. Nothing here is built unless it is tagged **[V]**.

| | |
|---|---|
| Date | 2026-12-13 |
| Status | Draft for owner review. Planning only. No code, switch, stage, env var or database was changed. |
| Input plan | The owner's Day 1–4 AI Auto Apply plan (chat, 2026-12-13) |
| Code baseline | TalentOS `1ad52ad` — "Merge PR #173: AI Apply M3 candidate question loop, fixtures and verification" (2026-12-12). Production deploys from branch `neon-cloudflare-migration`; `main` is stale. Worker repo `talent-os-ai` `0a92e89` — "Merge worker PR #10: M3 lab guards (#9) + real network for BraveLab pilot launches" (2026-12-12). |
| Method | **BMAD-METHOD** (epics → stories, EARS requirements, verification tables, `after:` / `hitl` flags) · **OpenSpec** (SHALL requirements with GIVEN/WHEN/THEN scenarios; proposal / design / tasks split) · **superpowers** (writing-plans: files, TDD steps, Review Focus; verification-before-completion). Repos read at BMAD `466d382`, OpenSpec `2881824`, superpowers `522986d`. **Not installed** — see OD-14 and Appendix G. |
| Diagrams | Separate files in this folder: `TalentOS AI Auto Apply - Workflow Diagrams (2026-12-13).md` (Mermaid) and `.pdf` |

## Contents

0. How an AI implementer uses this file
1. Sources
2. Goal and scope
3. Rules that must never break
4. Current architecture (verified)
5. Gap matrix: owner plan vs. what exists
6. Owner decisions (blocking)
7. Invariants
8. Edge-case catalogue (first to last)
9. Epics and chunks
10. Dependency order and Day 1–4 mapping
11. Risks
12. Test strategy, gate commands and Review Focus
13. Traceability matrix
14. Self-review record
- Appendices A–G: reason codes, env vars, migrations, routes, method mapping, owner decision log, framework install

---

## 0. How an AI implementer uses this file

1. **Pick a chunk.** Take the first chunk in §10 order whose `after:` chunks are merged and whose `blocked_by:` decisions are answered in §6. Never start a blocked chunk.
2. **One chunk = one session.** Start a fresh chat per chunk. Keep the diff near 500 changed lines or less, tests excluded. If it grows, split it and record the split in the chunk's Notes.
3. **Read first.** Open every "Read first" file at the current head. Paths are verified at `1ad52ad` / `0a92e89`. If a path moved, find it with `git grep` and write the new path in the PR.
4. **Test first.** For each scenario: write the failing test → run it and see it FAIL → write the smallest change → run it and see it PASS → run the chunk's gate commands → commit.
5. **Prove "done".** Paste fresh output of every gate command in the PR. Do not say "done", "fixed" or "passing" without that output.
6. **Rules win.** §3 rules and §7 invariants override any chunk text. If a chunk cannot be done without breaking one, stop, write the conflict in `talentos-docs/BLOCKERS.md`, and ask the owner.
7. **Names tagged [P] are proposals.** Once you choose a proposed name (reason code, file, route), use the same name in every later chunk and add it to Appendix A.2.
8. **Secrets.** Never print, log, commit or paste credentials, worker keys, reset links, codes, DB URLs or the shared mailbox address. `npm run cf:verify` scans for secrets (rule R5).
9. **Local DB tests** run only against a throwaway PostgreSQL (`AI_APPLY_TICKET_TEST_DB`, `RUN_LOCAL_HANDOFF_DB_TESTS`). Never point them at production.
10. **Worker lint edits files.** In the worker repo, `npm run lint` runs `eslint … --fix` [V `W:package.json`]. Run it before the final diff review.

**Evidence tags**

| Tag | Meaning |
|---|---|
| **[V]** | Verified. Source is a `file:line` at the stated commit, or a handover file. |
| **[P]** | Proposed by this plan. Not built. The owner can change it. |
| **[U]** | Unknown. Verify before you rely on it. The chunk says how. |
| **[OD-n]** | Needs an owner decision (§6). |
| **[C]** | Sources conflict. The conflict is stated; this plan does not pick a side. |

**Path prefixes:** `T:` = TalentOS repo at `1ad52ad`. `W:` = worker repo `talent-os-ai` at `0a92e89`. `H:` = handover folder `D:\Shohan\Skarion\TalentOS_AI_Apply_Handover_2026-12-13\`.

---

## 1. Sources

| ID | Source | Used for |
|---|---|---|
| S-1 | Owner's Day 1–4 plan (chat, 2026-12-13) | Goals and requested behaviour |
| S-2 | `H:HANDOVER.md` | Rules 1–9, code map, open work (lines 276–291), risks (lines 293–299) |
| S-3 | `H:talentos-docs/SPEC.md` | Control Center: switches, pause, audit, APIs |
| S-4 | `H:talentos-docs/AE_LIVE_BROWSER_HANDOFF_PLAN.md` | Live handoff states, categories, failure rules |
| S-5 | `H:talentos-docs/W8_ATS_COUNTS_2026-12-12.md` | Ticket supply by ATS family |
| S-6 | `H:talentos-docs/PROGRESS.md`, `BLOCKERS.md` | Test baseline, blockers |
| S-7 | `H:codex-instructions/CODEX_WORK_ORDERS_2026-12-12.md` | Decisions D1–D8, work orders WO-1 … WO-8 |
| S-8 | `H:codex-instructions/AI_AGENTS_GLM_5_3_FLASH_HANDOVER_2026-12-12.md` | Agents A1–A11, modes, reset bot design, consent |
| S-9 | `H:codex-instructions/CODEX_MASTER_PLAN_2026-12-12.md`, `CODEX_GOAL_M1_M2_2026-12-12.md`, `CODEX_GOAL_M3_2026-12-12.md` | Milestones M3–M7, test IDs T1–T17, K1–K7 |
| S-10 | `H:codex-instructions/CODEX_LOCAL_LAB_TEST_INSTRUCTIONS_2026-12-12.md` | Scenarios S1–S14 |
| S-11 | `H:codex-instructions/CODEX_AGENT_SYSTEM_V2_2026-12-12.md`, `CODEX_NEXT_STEPS_AI_AGENTS_2026-12-12.md`, `CODEX_FIXES_ROUND3_2026-12-12.md` | S15–S21, phase-2 agents, sender→portal mapping |
| S-12 | `H:codex-instructions/CODEX_RELEASE_AND_PILOT_2026-12-12.md`, `CODEX_STATUS_AFTER_RELEASE_2026-12-12.md`, `CODEX_LAB_PILOT_*_2026-12-12.md` | Turn-on order, pilot rules |
| S-13 | `H:worker-docs/TALENTOS_AI_APPLY_GUIDE.md`, `AE_PC_HELPER.md`, `BRAVE_LAB_PC.md` | Worker behaviour, tab colours, AE PC helper |
| S-14 | Code at `T:1ad52ad` and `W:0a92e89`, read with `git show` / `git grep` on 2026-12-13 | Every `file:line` citation |
| S-15 | `Planning MD Files/TalentOS Easy Apply Tagging and Brave Worker Plan (2026-12-06).md` | Older LinkedIn Easy Apply posture (rule R3 now excludes LinkedIn from new automation) |
| S-16 | `Chat History/` search (AE handover, Pause all, phone verification, 3 labs) | No earlier decision exists on the new Day 1–4 items |

---

## 2. Goal and scope

**Goal (from S-1).** A reviewed ticket in **Ready for AE Application** is prepared by AI on a lab PC, in the candidate's Brave profile. The AI fills the form from approved facts, tries a bounded self-fix ladder, and **never clicks the final Apply**. Every stop gets a reason code, an AE ticket, a tab colour and an in-app notice, and the PC is freed. Email verification uses the shared mailbox. Phone verification goes to an AE. The AE clicks the final Apply and the ticket becomes **AE Applied**. On/off switches and a **Pause all** button on `/automation` control the automation, all off by default.

**In scope:** chunks C0.1 – C8.3 (§9).

**Out of scope, and why**

| Item | Why |
|---|---|
| Any automated click on a final Apply/Submit control | Rule R2 |
| LinkedIn/Indeed in new automations (ATS prep, account recovery, bot resets, navigator) | Rule R3; only OD-11 can change it |
| Automated CAPTCHA solving; reading SMS or authenticator codes | Rule R4 |
| Changing the recruiting workflow before Ready | Rule R1 |
| Scaling past the M6 pilot gate without owner approval | S-9 (M6 → M7 gate) |
| Effort estimates | No source gives them. The Day 1–4 dates are the owner's; §10 and §11 show what can block them. |

---

## 3. Rules that must never break

From `H:HANDOVER.md` "Rules that must never break" [V] and the pilot rules in S-12 [V].

| ID | Rule | Enforced by (verified) |
|---|---|---|
| R1 | The recruiting workflow is unchanged until Ready. Only a ticket that passes the READY gate enters AI Apply. | `T:src/server/services/browserWorkerQueueService.ts:143-148`; tests `T:src/test/automation/entryGate.static.test.ts`, `entryGate.localDb.test.ts` |
| R2 | Automation never clicks the final Apply/Submit. | `W:scripts/ats-preparation.cjs:9-11` (preparation never clicks Apply/Submit); `W:scripts/form-navigator.cjs:4,87` (`SUBMIT_LIKE` refusal); worker check K4 |
| R3 | No LinkedIn/Indeed in the new automations (ATS prep, account recovery, bot resets). | `T:src/lib/ai/ai-apply-agents/recoveryLinkSelector.ts:41-44`; `T:src/server/services/accountRecoveryBroker.ts:49,281`; worker `TALENTOS_BROWSER_SUBMIT_ORIGINS` without LinkedIn/Indeed |
| R4 | CAPTCHA, SMS and authenticator codes go to a human through browser help. | `W:scripts/dedicated-preparation.cjs:313-314,396,469-470` |
| R5 | No secrets in logs, commits, API responses or tickets. | `npm run cf:verify`; `recoveryLinkSelector.ts:46-49` (the raw reset URL never enters a prompt or result) |
| R6 | A switch is on only when env ceiling + DB switch + not paused all agree. Nothing skips `isAutomationEffective`. | `T:src/server/services/automationControls.ts:157-158` |
| R7 | The AE review-before-submit gate is env-only (`AE_REVIEW_BEFORE_SUBMIT_ENABLED`, `AE_REVIEW_BEFORE_SUBMIT_WORKER_IDS`). | S-2 |
| R8 | Gmail: receipt events only for the `ai_apply` lane; triage commits even if the AI Apply event fails. | S-2 (`gmailSyncService.ts`) |
| R9 | Destination accept only for a ready, active ticket. It rewrites the shared `jobs.apply_url` for every candidate on that job and keeps the original in `source_url`. | S-2 (`aiApplySuggestionDesk.ts`); `H:HANDOVER.md:298` |
| P1 | Pilot: never click Submit/Apply. | S-12 |
| P2 | Pilot: no LinkedIn/Indeed origins on the PC. | S-12 |
| P3 | Pilot: only Ready tickets; **do not move any ticket's stage**. | S-12 |
| P4 | Pilot: retry a ticket at most twice. | S-12 |
| P5 | Pilot: log each ticket in `LAB_PILOT_LOG_2026-12-12.md`. | S-12 |
| P6 | Never set `TALENTOS_LOCAL_LAB_MODE` on a pilot PC. | S-13 |
| P7 | Keep the fail-open design: if AI Apply tables or controls are missing, core routing and worker results keep working, and new features read as off. | `H:HANDOVER.md:299`; S-3 (missing table = off, not paused) |

---

## 4. Current architecture (verified)

### 4.1 Parts

| Part | Where | Role | Source |
|---|---|---|---|
| TalentOS app + API | `T:` Next.js, built for Cloudflare (`cf:build` = OpenNext) | Queue, AE desks, switches, agents, crons | `T:package.json` [V] |
| Database | PostgreSQL (Neon); migrations in `T:sql/neon_fixes/` | Tickets, queue, accounts, handoffs, switches | S-2 [V] |
| Worker PC | Windows PC with Brave profiles; `W:scripts/run-dedicated-worker.ps1` → `run-dedicated-worker.cjs` | Polls for work; prepares applications | [V] |
| Shared mailbox | Gmail, connected to TalentOS | Receipts (`ai_apply` lane); recovery emails | R8; `accountRecoveryBroker.ts:208-209` [V] |
| AE desk pages | `/ai-apply-queue`, `/ae-assist`, `/automation`, `/automation/tickets/[applicationId]` | AE work, live help, switches, ticket journey | `T:src/app/…` [V] |
| AE PC helper | `W:desktop-helper/AEFocusHelper.cs` (single instance; mutex at line 487) | Windows tray app: starts and stops the worker, shows readiness and the live-help status, opens the AI Apply Queue. The worker itself brings the tab to the front when the AE opens it (`W:scripts/run-dedicated-worker.cjs:337-343`) | [V] |
| Crons | `/api/cron/ai-apply-agents`, `/api/cron/browser-handoffs`, `/api/cron/account-recovery` | Agent outbox, handoff expiry, recovery expiry | `T:src/app/api/cron/*/route.ts` [V] |

**Direction of calls** [V S-2, S-13]: TalentOS never connects into a PC. The worker polls `/api/browser-worker/v3/claims` with its worker key every 5 s and advertises its profiles, submit origins and ATS-prep origins. No work returns HTTP 204.

### 4.2 Ticket path today: Ready → AE Applied

1. **Ready.** The normal recruiting flow sets stage `ready_for_application` (UI: "Ready for AE Application", `T:src/lib/aiApplyQueueDisplay.ts:70`). [V]
2. **READY gate** (`T:src/server/services/browserWorkerQueueService.ts:143-148`) [V]. All must hold: stage `ready_for_application`; application status `assigned`, `in_progress` or `stacked`; `applied_at` and `ae_applied_at` empty; review `approved` or `not_required`; candidate `active` with pipeline stage `applying`; job active; approved resume version; company name 1–160 bytes with no control characters. Manual-ready also needs a job URL (`:149`). A bound job must match the claim's candidate and job (`:151-152`).
3. **Enrollment.** A queued job for a candidate who is not enrolled shows `pilot_paused` / `pilot_enrollment_paused` (`T:src/server/repositories/aiApplyQueueProjection.ts:13,22`). The DB pilot list only adds to the env pilot list (S-3). `AI_APPLY_ROLLOUT` is set in the Cloudflare dashboard; its value is **[U]** (OD-10).
4. **Routing.** `aiApplyRoutingService.ts` and `aiApplyBacklogService.ts` create the queue job. A ticket with a `manual_takeover` routing event is not routed again (`aiApplyBacklogService.ts:60`). [V]
5. **Claim.** A PC claims the job (lease 5 min, S-13). If no PC claims it 15 min after its pickup time, it shows `needs_human` / `worker_pickup_timed_out` (`aiApplyQueueProjection.ts:18,30`). An expired lease shows `worker_lease_expired` (`:16,29`). [V]
6. **Open.** The worker opens the posting in the candidate's Brave profile. One worker process per registry per PC (mutex, `W:scripts/run-dedicated-worker.ps1:133`). [V]
7. **Detect the ATS** (`W:scripts/ats-preparation.cjs:12-19,27-37`) [V]: greenhouse, lever, ashby, workday, paycom, paylocity; https only, with no user/password and no `#` in the URL. Workday stops with `unsupported_portal_step`; an unverifiable form stops with `ats_form_unverified` (`:115,410`). Only one unmistakable application form is accepted (`:45-48`). The page must stay on the same posting with no new tab (`:39-43`).
8. **Account.** Sign-in, sign-up, password reset and email verification use the credential ledger and the recovery broker, behind switches (§4.6). [V]
9. **Fill.** Answers come from approved candidate facts and the global answer bank (migration 169). A missing required answer stops the run with `missing_required_answers` and the question list; the PC is free for other work. After an approval that is newer than the stop report, `resumeAnsweredAiRuns` queues the run again (`T:src/server/services/aiApplyStaffRecovery.ts:57-78`). [V]
10. **Navigator (LLM).** It runs only on unsupported/unverified-form stops, and only when the PC sets `TALENTOS_FORM_NAVIGATOR_ENABLED=true` and the claim allows it (`W:scripts/run-dedicated-worker.cjs:494`; `ats-preparation.cjs:345-356`). It records a **shadow proposal only**; zero actions run (`W:scripts/form-navigator.cjs:147-155`, `executionCount:0`). [V]
11. **Gates.** CAPTCHA → parked, reason `captcha_required` (`W:scripts/dedicated-preparation.cjs:469-470`). Email verification → recovery broker if enabled (`:446`), else a human. Two-factor or security-code text → `mfa_required` → a human (`:314,396`). [V]
12. **Review reached.** The worker stops before the final Apply. Tab: "Ready for your Apply click" (blue, S-13). Reason `manual_final_review_ready` (`aiApplyQueueProjection.ts:25`). [V]
13. **AE Applied.** The AE clicks the final Apply. The ticket moves to stage `applied` (label "✅ AE Applied", `T:src/app/application-queue/page.tsx:159`) through the verified-receipt path (`T:src/app/ai-apply-queue/SubmissionProof.tsx:88,109`; `AiApplyActivity.tsx:275`) or a manual stage change (`T:src/app/api/applications/[id]/route.ts:216`). [V]

### 4.3 State vocabularies [V]

- **Application stages** (`T:src/lib/applicationStages.ts`): `in_ai_pipeline, ready_for_review, ready_for_application, applied, screening, interview, offer, rejected, withdrawn, on_hold, closed`. The legacy `ae_stage` column is read through `COALESCE(application_stage, ae_stage)`. **No `ae_handover` stage exists:** 0 files at `T:1ad52ad` contain `ae_handover` or "ae handover"; 66 files contain `ready_for_application`.
- **AI run display status** (`aiApplyQueueProjection.ts:10-19`): `submitting`, `pilot_paused`, `needs_human`, `scheduled`; otherwise the raw job status (`queued`, `leased`, `prepared`, `parked`, …).
- **Needs attention** (`aiApplyQueueProjection.ts:67-69`): status `submission_unknown` or `receipt_sync_pending`; or `needs_human` / `routing_blocked` / `failed` while not applied and still Ready; reasons `review_handoff_pending` and `manual_takeover` excluded. Shown as the "Needs attention" tab on `/ai-apply-queue` (`T:src/app/ai-apply-queue/page.tsx:18`).
- **Staff handoff category** (`T:src/lib/aiApplyStaffHandoff.ts`): `answers` (`missing_required_answers`, `missing_verified_contact`); `sign_in`; `prerequisite` (profile, PC, PDF and CAPTCHA problems); `manual` (28 listed reasons, including `human_verification_required`, `email_verification_required`, `mfa_required`, `password_reset_required`, `account_creation_required`, `unsupported_*`, `step_did_not_advance`, `step_validation_blocked`, plus any `external_apply_*`). `references_required` has no category and cannot be taken over (`:21,27`). Take-over is refused for lease, receipt, submit, reservation, grant, confirmation and partner reasons (`:23`).
- **Live handoff ticket** (code: migrations 165 and 170; `T:src/server/services/browserHandoffService.ts`; buttons `T:src/app/ae-assist/page.tsx:357-364`). Live path, where the PC keeps its lease and the tab: `queued → claimed → focus_requested → focused → resume_requested → resolved`. "Claim & open live tab" sends claim, then focus; the worker reports `focused` when the tab is in front; "Done, verify & resume" asks the worker to check the page; still blocked → `verification_failed` → back to `focused` (`W:scripts/run-dedicated-worker.cjs:337-364`). Release, or a lapsed 2-minute AE claim (renewed by a heartbeat), returns the ticket to `queued`. Ends: `unresolved` ("Cannot resolve", or the worker closed it) and `expired` (past the deadline, 20 min by default, or the PC's lease lapsed). CAPTCHA path (migration 170): `parked` (the PC's lease is released; the tab is kept) → `resumed` ("Challenge done, resume ticket"; the job is queued again and the next claim reattaches to the same tab), or `unresolved` ("Mark unresolved", "Move to manual application"), or `expired`. The ticket reason is the worker's gate: `captcha_required`, `employer_sign_in_required`, `human_verification_required`, `email_verification_required`, `mfa_required`, `account_creation_required`, `password_reset_required` (`W:scripts/dedicated-preparation.cjs:300-327`). With live help off, the gate is a normal stop with that reason (`:481-484`). The S-4 design names are **not** handoff states in code: `human_in_control`, `verification_pending`, `worker_resuming`, `cancelled`, `browser_lost`, `reconciliation_required`, and the categories `login` and `unexpected_portal_state` (`detected` exists only as an event name). It does not change the recruiting stage.
- **Parked limits** (`T:src/server/services/browserHandoffService.ts:39-57,165`): a parked ticket is exhausted after 48 h or 3 parks → `parked_gate_exhausted`; else, past its deadline → `parked_gate_expired`. Deadline = the earlier of created + 48 h and now + 24 h.
- **Tab colours** (S-13): green = Working · blue = Ready for your Apply click · amber = Answer needed · red = Needs AE at browser · red = Parked CAPTCHA · grey = Idle. Values found in worker code: `working`, `help`, `parked` (`W:scripts/dedicated-preparation.cjs`). Other values: **[U]**.

### 4.4 Switches (Control Center) [V S-3, `automationControls.ts`]

| Key | Env ceiling | What it allows |
|---|---|---|
| `ai_apply_pause_all` | none | Pause. Blocks new claims, outbox dispatch, new recovery and routing (named reason `automation_paused`) |
| `ai_apply_ticket_events` | `AI_APPLY_TICKET_EVENTS_ENABLED` | Ticket timeline events |
| `ai_apply_agent_dispatcher` | `AI_APPLY_AGENTS_ENABLED` | Agent outbox dispatch |
| `ae_live_handoff` | `AE_LIVE_HANDOFF_ENABLED` | Live browser help |
| `ats_preparation` | `AI_APPLY_ATS_PREPARATION_ENABLED` + `AI_APPLY_ATS_PREPARATION_SITES` | ATS form preparation |
| `account_recovery` | `ACCOUNT_RECOVERY_ENABLED` + `ACCOUNT_RECOVERY_ORIGINS` | Reset and email-verification bot |
| `ai_apply_db_pilot_enrollment` | `AI_APPLY_ROLLOUT=pilot` and `AI_APPLY_PILOT_SOURCE=database` | DB pilot candidate list |

- Effective = env allows AND DB on AND not paused. The pause key is effective when its DB row is on (`automationControls.ts:157-158`). Table `automation_controls` (migration 182) is seeded off. A missing table = off and not paused. Cache: 30 s.
- Writes: admin or manager only; reason of 3–300 characters; audited as `automation_control_changed`, `automation_pause_changed` or `automation_pilot_changed` (`T:src/app/api/automation/controls/[key]/route.ts:29`). DB on with env off → HTTP 409 `env_ceiling_off`.
- When paused, in-flight work finishes or parks. Recovery: pause stops new recovery only; leased recoveries finish (`accountRecoveryBroker.ts:45-48`).
- Hard kill: set the env ceiling to `false` in `wrangler.toml` and merge (S-3).
- Turn-on order (`H:HANDOVER.md:284`): pilot candidates → ticket events → ATS preparation → AE live help → agent dispatcher → account recovery (last, after the first clean ticket, S-12).

### 4.5 Agents [V file presence; live callers U]

- Definitions in `T:src/lib/ai/ai-apply-agents/`: answerDrafter, answerMatcher, blockerTriage, destinationResolver, excludedPortals, factReplyParser, factRequestWriter, formNavigator, labDigest, navigationGuard, postingScreener, receiptMatcher, recoveryLinkSelector, reviewChecker, runAiApplyAgent.
- Services in `T:src/server/services/aiApplyAgents/`: aiApplyAgentSettings, aiApplyOutboxDispatcher, aiApplySuggestionDesk, aiApplySuggestions, answerMatcherBatch, blockerTriageService, candidateQuestionLoop, candidateQuestionRequest, destinationResolverService, eventSourceContracts, factReplyParserService, factRequestWriterService, formNavigatorService, labDigestService, postingScreenerService, receiptMatcherService, recoveryLinkSelectorService, reviewCheckerService, subscriptions, ticketContext, ticketEvents.
- Rules (S-8): modes `off` / `shadow` / `suggest` / `auto`; `max_attempts` 2; a parse error is retried once; per-agent hourly cap (migration 176). The answer matcher may auto-apply only at confidence ≥ 0.92 and never for identity, eligibility, EEO or salary. The drafter never auto-applies. The receipt matcher records evidence only. Promotion: at least 3 days in shadow; `auto` only for auto-allowed agents with ≥ 95 % acceptance over ≥ 100 decisions, plus owner approval.
- Which agents have live callers at `1ad52ad`: **[U]**. Run `node scripts/check-ai-apply-agent-wiring.mjs` (exists in `T:scripts/`) in C0.1.

### 4.6 Accounts, credentials and recovery [V]

- Credential sources (CHECK in migration 177, line 9): `worker_signup`, `worker_reset`, `ae_signup`, `ae_reset`, `ae_login`. States: pending / confirmed / invalid / superseded (S-7 WO-4). A pending `ae_*` credential can be used to sign in; the first success promotes it; a failed sign-in marks it invalid and raises an AE handoff `stored_password_failed` (S-7 line 103).
- Recovery kinds: `password_reset`, `email_verification` (`accountRecoveryBroker.ts:73-74`).
- Recovery gate (`accountRecoveryBroker.ts`): `ACCOUNT_RECOVERY_ENABLED=true` and the switch effective for new work (`:46-48`); origin in `ACCOUNT_RECOVERY_ORIGINS` and not LinkedIn/Indeed (`:49`); encryption available (`:52`); candidate active with an approved login email (`:60-67`); at most 2 recoveries per candidate + portal per 24 h (`:69,103`); shared mailbox active (`:208-209`).
- Reset links: with more than one candidate link, the A11 selector must return `auto` + `ok`, else `ambiguous_link` → human (`:219-230`). The model sees only opaque keys, hosts, anchor text and times, never the raw URL (`T:src/lib/ai/ai-apply-agents/recoveryLinkSelector.ts:47-48,80-81`). Email codes: an ambiguous code → `ambiguous_code` → human (`:238-243`). The kill switch is checked again before the secret is stored (`:247-248`) and again before it is given to the worker (`:277-278`). The secret is stored encrypted with a 10-minute expiry and can be fetched once (`:173-185,256-275`). When it is handed over, the link must be https on the portal origin and not LinkedIn/Indeed (`:281`). Stale requests (older than 30 min, or whose secret lapsed) expire with `ttl_expired`; a pending worker password becomes `invalid` and the account goes to `blocked_human` (`:376-392`).
- Worker side: the recovery client exists only when `TALENTOS_ACCOUNT_RECOVERY_ENABLED=true` (`W:scripts/run-dedicated-worker.cjs:499`). Email-code flow: `W:scripts/employer-account-adapter.cjs:270-289` (stop reasons `email_verification_form_unverified`, `email_verification_code_unavailable`). Account pages that show a CAPTCHA, a one-time-code field, an OTP/MFA field or a phone field (`input[type="tel"]`) are treated as risk (`:174`).
- **[C] Consent.** The design requires candidate consent before a reset (`candidates.account_recovery_consent`, default false; S-8 lines 112 and 522). No recovery-consent reference exists in `T:src/server` or `T:sql/neon_fixes` at `1ad52ad` (grep). → OD-6.

### 4.7 Ticket supply (W8 snapshot, 2026-12-12 19:12 UTC, last 90 days, provisional) [V S-5]

| Family | Tickets | Ready now | Note |
|---|---:|---:|---|
| LinkedIn | 6,636 | 93 | Excluded (R3) |
| Indeed | 2,626 | 4 | Excluded (R3) |
| Other | 1,624 | 6 | 1,424 HiringCafe; resolver sample 0/200 resolved |
| No URL | 54 | 9 | Cannot be prepared |
| Workday / UKG / SmartRecruiters | 50 / 26 / 18 | 0 / 0 / 0 | Not supported or partly supported |
| **Greenhouse / Lever / Ashby** | **18 / 15 / 7** | **0 / 0 / 0** | **The supported pilot families had zero ready tickets** |
| Paycom / Paylocity / iCIMS / BambooHR / Aggregator | 10 / 7 / 5 / 4 / 1 | 0 / 0 / 0 / 0 / 1 | |

The family sum is 11,103 against 11,102 reported; not yet reconciled (`H:HANDOVER.md:287`).

### 4.8 How form fields are detected (what the code shows) [V, partial]

The owner noted that field detection is not explained (S-1). The code shows this much:
- The worker accepts only a single, unmistakable application form; account and newsletter forms never receive candidate data (`W:scripts/ats-preparation.cjs:45-48`).
- Text entry is allowed only for input types `text, email, tel, url, number, date, month, textarea` (`:25`).
- CAPTCHA widgets are detected by selectors for reCAPTCHA, hCaptcha, Turnstile and `data-sitekey` (`:24`). Reference-contact questions are detected by a pattern (`:23`) and stop with `references_required`.
- Values come from parsed approved facts (`parseFacts`, `:4`) and screening answers (`resolveScreeningAnswers`, `:345`).
- Label-to-fact matching rules and per-ATS control handling: **[U]**. C0.4 lists every stop reason; a deeper field-mapping note is out of scope until the owner asks.

### 4.9 Open work and blockers at handover [V S-2 lines 276–291, S-6, S-7]

- Lab PC SSH host-key check at the console: **Blocked.** It blocks the lab run and M3 T16.
- Lab PC clean-up to the two pilot profiles, with LinkedIn/Indeed origins removed: Blocked (needs SSH).
- Confirm `AI_APPLY_ROLLOUT=pilot` in the Cloudflare dashboard: Not started. Without it the pilot switch stays locked.
- Add the pilot candidates; turn the switches on in order; run real tickets to Review: Not started.
- M3 S1–S21 / T16 lab evidence: In progress (waits on SSH).
- M4 HiringCafe resolver sample: In progress.
- Review agent shadow runs, then move good agents to `suggest`: Not started.
- Add exact Workday tenant origins per pilot ticket to the ATS and recovery origin lists in `wrangler.toml`: Not started.
- Lab-only bug: `employerAccountRecoveryEmailLocator.ts` calls `localFakeGmailFetch(path, token, init)`, but that function takes `(path, init)`: Not started.
- Tailscale SSH to the lab PC: Not verified.
- The rest of the 19 profiles initialized: Open (S-7 line 239).
- Remote access tool (D3): Open (S-7 line 26).
- WO-2 non-blocking tab status: `TALENTOS_TAB_STATUS_REQUIRED` and `degraded` were not found in `W:scripts` or `W:src` at `0a92e89` (grep).
- Test baseline (S-6, `PROGRESS.md:16`): full Vitest 2,743 passed / 303 skipped with DB URLs cleared; 12 loopback DB suites 200/200 with zero skips, including migrations 173–183.

---

## 5. Gap matrix: owner plan vs. what exists

| ID | Owner plan item (S-1) | Status | Evidence | Chunks |
|---|---|---|---|---|
| G1 | Jobs pulled, logged, reviewed; an AM and an AE assigned | Done (owner) | Outside AI Apply; not re-checked in code | — |
| G2 | Send reviewed jobs to the AI Apply queue, only "Ready for AE Application" | **Exists** (behind enrollment and switches) | READY gate (§4.2 step 2); entry-gate tests | C0.2 |
| G3 | 3 labs × 5 Brave profiles; one job at a time per PC | **Partial** | Registry supports 1–100 mappings and the live-help design caps a pilot PC at 10 profiles, one active attempt per PC (S-4, S-13); one worker per registry per PC (`run-dedicated-worker.ps1:133`); 1 of 19 profiles initialized (S-7); SSH blocked. **[C]** M6 gate = 1 PC, 2–3 candidates (S-9) | C1.2, C1.3, C8.3 · OD-4 |
| G4 | Ladder step 1: approved facts and answer bank | **Exists** | Approved facts; `global_application_answers` (migration 169); answer matcher | C2.1 |
| G5 | Ladder step 2: LLM reads a cleaned page summary and suggests ≤ 12 actions; the worker runs only next / continue / save and continue / review and checks that the page changed | **Partial — proposals only** | Page model, ≤ 12 actions, `SAFE_CONTINUE`, `SUBMIT_LIKE` exist (`form-navigator.cjs:3-4,71,87`); execution does not exist (`:147-155`) | C3.1 – C3.4 · OD-3 |
| G6 | Ladder step 3: LLM may only point to an approved fact or draft an answer (AE approval needed) | **Partial** | `answerMatcher.ts`, `answerDrafter.ts`, suggestion desk exist; live callers [U] | C3.5 |
| G7 | Ladder step 4: after N tries / X minutes / low confidence → "Needs AE attention" with notes | **Partial** | Needs-attention rule and tab exist; N, X and the threshold are undefined | C3.4, C6.4 · OD-3 |
| G8 | Question found → stop, free the PC, re-queue after the AE answers, restart from the claim | **Exists** | `missing_required_answers` + `resumeAnsweredAiRuns` (`aiApplyStaffRecovery.ts:57-78`); candidate question loop (migrations 179, 183) | C2.1 |
| G9 | TalentOS saves accounts and passwords for all job portals | **Partial** | Ledger and versions (migrations 163, 168, 171, 177); the worker acts only on allowlisted origins; LinkedIn/Indeed excluded. **[C]** "all portals" | C4.1 – C4.3 · OD-8 |
| G10 | On/off switches and a "Pause all" button on `/automation`, all off by default | **Exists** | §4.4 | C0.3 (verify only) |
| G11 | Email verification through the shared mailbox; on failure, pause and ask the AE | **Exists, switched off** | §4.6. **[C]** consent gap | C5.1 – C5.3 · OD-6, OD-7 |
| G12 | Phone verification → back to the queue with a new stage "ae handover" | **Partial; stage missing [C]** | MFA / security-code text → `mfa_required` → human (`dedicated-preparation.cjs:314`); phone fields are a risk signal on account pages (`employer-account-adapter.cjs:174`); no `ae_handover` stage; pilot rule P3 forbids stage moves | C6.1, C6.2 · OD-1, OD-2 |
| G13 | Worker cannot continue → reason code; ticket on `/ae-assist` as "Needs AE attention"; yellow/red tab; in-app notice | **Partial** | Reason codes and categories exist; `/ae-assist` shows live-help tickets and answer approvals; the "Needs attention" tab is on `/ai-apply-queue`; notices exist (`aiApplyStaffNotifications.ts`); tab values in code: working, help, parked | C0.4, C6.4, C7.3 · OD-12 |
| G14 | AI stops after filling; the AE submits and marks "AE Applied" | **Exists** | Rule R2; §4.2 steps 12–13 | C7.1 · OD-9 |
| G15 | If the worker stops, its pending jobs go back to the queue as "ae handover" | **Partial** | Pickup timeout and lease expiry → `needs_human`; reset routes `T:src/app/api/ai-apply-queue/[id]/reset`, `reset-all`; no `ae_handover` stage | C2.2, C6.3 · OD-1 |
| G16 | AE instructions: which lab, which Brave tab | **Partial** | `/ae-assist` shows PC label, portal origin, waiting time and expiry (`T:src/app/ae-assist/page.tsx:352`) and "Focus requested on <PC>" (`:233`); the Brave profile name is not on that line [U elsewhere]; remote tool D3 open | C7.2 · OD-5 |
| G17 | Owner note: field detection is not explained; bugs may reshape the plan | **Acknowledged** | §4.8 | C0.4, E3 |

---

## 6. Owner decisions (blocking)

Each decision lists the question, the options with their effects, and the evidence. A blocked chunk keeps today's behaviour until the owner answers. **This plan does not choose.**

**OD-1 — "AE handover": a new stage, or a lane?**
- Option A: keep the stage at `ready_for_application`. Show "AE handover" as a queue lane/filter built from existing states (`needs_human`, staff categories, worker-stop reasons). Keeps R1 and P3. Stage reports do not show it.
- Option B: add stage `ae_handover`. Define its transitions; keep it out of the READY gate so no PC claims it; update stage history, reports and every stage list (66 files reference `ready_for_application`). The owner must amend pilot rule P3. A DB constraint on stage values was not found by grep in `T:sql/` [U column type].
- Evidence: S-1 asks for a stage; S-4 (live help does not change the stage); P3; `applicationStages.ts`.
- Blocks: C6.1, C6.3.

**OD-2 — Phone/SMS verification route.**
- Option A: live browser help. The PC holds the tab; the AE solves it at the PC (today's R4 path, red tab).
- Option B: release the PC; the ticket goes to the AE handover lane/stage; the AE finishes the application by hand.
- Evidence: R4; S-1 Day 3.
- Blocks: C6.2.

**OD-3 — Self-fix ladder budget.** Values for N (tries), X (minutes), the confidence threshold, and the navigator mode for the pilot (`shadow`, `suggest` or `auto`).
- Existing bounds to respect: ≤ 12 actions per proposal; `max_attempts` 2; pilot ≤ 2 retries; lease 5 min; pickup timeout 15 min; agent promotion rule (§4.5).
- Blocks: C3.4, and any non-shadow execution in C3.2.

**OD-4 — Lab scale timing.** "3 labs × 5 profiles" on Day 1–2 (S-1) against the M6 gate: 1 PC, 2–3 candidates, 10 consecutive clean tickets before M7 scale (S-9).
- Blocks: the scale step of C1.3; C8.3.

**OD-5 — Remote access tool (D3).** Open. The work orders recommend Tailscale plus a console-attached viewer (RustDesk, AnyDesk or Chrome Remote Desktop), not plain Windows RDP (S-7 line 26). The live-help plan names Chrome Remote Desktop (S-4).
- Blocks: the remote part of C1.2; the remote steps of C7.2; live help in C8.2.

**OD-6 — Consent for resets and email verification.** Design: per-candidate `account_recovery_consent`, default false, with an org-wide default set by the owner (S-8 line 112). Code: no consent check found (§4.6).
- Option A: build the consent column and gate (migration 184) before enabling.
- Option B: the owner states where consent is already covered (name the document); record it.
- Option C: keep `account_recovery` off.
- Blocks: C5.1, C5.3.

**OD-7 — Automated email-code reading in the pilot.** Built (`email_verification` kind). Decide: enable it for the pilot origins, yes or no; require S21 evidence first, yes or no.
- Blocks: C5.3.

**OD-8 — Credential scope.** "Passwords for all job portals" (S-1) against allowlisted origins and the LinkedIn/Indeed exclusion (R3). Decide: on which portals the worker may sign in or sign up; whether AEs may store credentials for other portals (`ae_*` sources).
- Blocks: C4.3.

**OD-9 — Which record makes a ticket "AE Applied".** Verified receipt (`SubmissionProof`) or the AE's manual mark. The receipt matcher records evidence only. Decide: which one wins when they disagree; what the AE does when no receipt arrives within a time limit (give the value).
- Blocks: the code part of C7.1.

**OD-10 — `AI_APPLY_ROLLOUT` value.** It lives in the Cloudflare dashboard; `all` enrolls every candidate (`H:HANDOVER.md:296`). The owner reads it and records it. It must be `pilot` before the pilot (`H:HANDOVER.md:282`).
- Blocks: C0.3, C8.2.

**OD-11 — LinkedIn (D2).** 93 ready LinkedIn tickets (S-5), but R3 excludes LinkedIn from new automation. Out of scope unless the owner changes R3.
- Blocks: nothing in this plan.

**OD-12 — Where AEs see stopped tickets.** `/ae-assist` (S-1), the existing "Needs attention" tab on `/ai-apply-queue`, or both.
- Blocks: C6.4.

**OD-13 — Pilot supply.** The supported families (Greenhouse, Lever, Ashby) had 0 ready tickets at the W8 snapshot. Options: wait and re-count; add exact Workday tenant origins per ticket (open work item); support more families (M4); choose pilot candidates by supply.
- Blocks: C8.2.

**OD-14 — Install BMAD / OpenSpec / superpowers?** Not installed. BMAD writes `_bmad/` and skill files into a project. `openspec init` writes an `openspec/` folder and sends telemetry unless it is turned off. superpowers is a Claude Code plugin with a session-start hook. Decide: which repo (TalentOS, worker, or this planning folder) and whether a global plugin hook is acceptable. Commands: Appendix G.
- Blocks: nothing. This plan already uses their formats.

---

## 7. Invariants (must hold after every chunk)

| ID | Invariant | Proven by |
|---|---|---|
| INV-1 | No automation activates a control whose label matches `SUBMIT_LIKE` (`submit, apply, send, finish, complete, confirm`). | Worker check K4; T10; C3.2 tests |
| INV-2 | No new automation acts on a LinkedIn or Indeed host. | `isExcludedRecoveryPortal` tests; S18; C3.2 and C4.3 tests |
| INV-3 | The worker acts only in the profile bound to the claim's candidate, job and profile version. | BOUND (`browserWorkerQueueService.ts:151-152`); grant recovery (`aiApplyStaffRecovery.ts:85-95`); C2.2 tests |
| INV-4 | Every stop records exactly one named, non-empty reason. That reason has AE text and one staff path: a handoff category, live help, or a written "no handoff" rule. | C0.4 map test |
| INV-5 | No password, reset link, code, worker key or DB URL appears in logs, API responses, ticket text, notices or LLM input. | `npm run cf:verify`; C3.3, C5.2, C6.4 tests |
| INV-6 | New work starts only when `isAutomationEffective` is true for its switch. | `automationControls` tests; every new path gets a pause test |
| INV-7 | No automation sets stage `applied`. Stage changes use only the existing stage paths (plus the OD-1 option B rules, if chosen). | C6.1, C7.1 tests |
| INV-8 | One active attempt per ticket. One active attempt and at most one interactive AE per PC. | S10; live-help tests |
| INV-9 | Pause stops new work. In-flight work finishes or parks. No ticket is lost or duplicated. | S-3 tests; C2.2 |
| INV-10 | Every LLM output is checked against a closed schema before use. An invalid output stops the step with a named reason. | `validateNavigatorProposal`; agent outcome `guard_rejected`; C3.x tests |
| INV-11 | Form values come only from approved facts and approved answers. LLM drafts need AE approval. No auto-apply for identity, eligibility, EEO or salary. | S-8 rules; C3.5 tests |
| INV-12 | Replaying a worker report, event or notice does not apply it twice. | Idempotency (migration 180); notice key (`aiApplyStaffNotifications.ts:36-37`) |
| INV-13 | Missing AI Apply tables or switches never break core routing; new features read as off (P7). | Fail-open behaviour (S-2); C0.1 records the test that proves it [U test name] |

---

## 8. Edge-case catalogue (first to last)

"Covered now" cites a scenario (S1–S21), a test or a code line. A dash means no coverage was found; the chunk must add the test (and code, if needed).

### 8.1 Entry and queue

| ID | When | Then (required) | Covered now | Chunk |
|---|---|---|---|---|
| EC-01 | Stage is not `ready_for_application` | Never routed or claimed | READY gate; entry-gate tests | C0.2 |
| EC-02 | `applied_at` or `ae_applied_at` is set | Not claimable | READY `:144` | C0.2 |
| EC-03 | Review is not `approved` or `not_required` | Not claimable | READY `:145` | C0.2 |
| EC-04 | Candidate not `active`, or pipeline stage not `applying` | Not claimable | READY `:146` | C0.2 |
| EC-05 | Job inactive, or no approved resume version | Not claimable | READY `:147` | C0.2 |
| EC-06 | Company name empty, over 160 bytes, or with control characters | Not claimable | READY `:148` | C0.2 |
| EC-07 | No job URL (W8: 54 tickets) | Not manual-ready; stays with the AE | READY `:149` | C0.2, C1.1 |
| EC-08 | LinkedIn or Indeed URL | Not claimed by the AI Apply PC; the AE applies by hand; an "unavailable" routing note may show | `H:HANDOVER.md:295`; S18 | C0.2 |
| EC-09 | Aggregator URL (e.g. HiringCafe) | Destination resolver; unresolved stays manual; accepting a destination rewrites `jobs.apply_url` for all candidates (R9) | W8: 0/200 resolved | C1.1 |
| EC-10 | Candidate not enrolled | `pilot_paused` / `pilot_enrollment_paused`; no claim | Projection `:13,22` | C0.3 |
| EC-11 | `AI_APPLY_ROLLOUT=all` | Every candidate is enrolled; owner-only change | `H:HANDOVER.md:296` | C0.3 · OD-10 |
| EC-12 | Same ticket dispatched twice | One active job | S10 | C2.2 |
| EC-13 | The AE took the ticket over by hand | The backlog never routes it again | `aiApplyBacklogService.ts:60` | C2.2 |
| EC-14 | Stage leaves Ready while a job is queued or leased | The job is no longer BOUND; the worker result must not change the stage [U exact behaviour] | BOUND `:151` | C2.2 |

### 8.2 Claim, lease, PC and profile

| ID | When | Then (required) | Covered now | Chunk |
|---|---|---|---|---|
| EC-15 | No PC claims the job within 15 min of pickup time | `needs_human` / `worker_pickup_timed_out`; AE text exists (`aiApplyQueueDisplay.ts:195`); not take-over eligible (`aiApplyStaffHandoff.ts:22`) | Projection `:18,30` | C2.2, C6.3 |
| EC-16 | Worker crashes or is killed mid-run | Lease expires → `needs_human` / `worker_lease_expired` | S11; projection `:16,29` | C2.2, C6.3 |
| EC-17 | A second worker starts with the same registry on one PC | The second start fails on the mutex | `run-dedicated-worker.ps1:133` | C1.3, C1.4 |
| EC-18 | Candidate profile busy, not active, or not registered | `candidate_profile_busy` / `chrome_profile_not_active` / `candidate_profile_not_registered` → prerequisite | `aiApplyStaffHandoff.ts:42-44` | C0.4 |
| EC-19 | Brave is already in use by a person | `brave_in_use` | S-13 | C0.4 |
| EC-20 | Profile version changed after the claim | Grant recovery matches `profileVersion`; a mismatch never resumes | `aiApplyStaffRecovery.ts:85-95` | C2.2 |
| EC-21 | Worker offline for more than 10 min | Lab digest flags it (when that agent is on) | S-8 A10 | C6.3 |
| EC-22 | PC reboots during live help | S-4 design: `browser_lost` → reconcile [P] | Code today: the PC's lease lapses → the ticket ends `expired` (`browserHandoffService.ts:65-71`); there is no `browser_lost` state | C2.2 |
| EC-23 | Pause is pressed while a job is leased | No new claims; the leased job finishes or parks | S-3 | C0.3 |
| EC-24 | An env ceiling is set to false mid-run | New work stops; recovery checks again before it stores a secret | `accountRecoveryBroker.ts:247-248`; other paths [U] | C0.3 |
| EC-25 | Worker key is invalid or revoked | Claims are refused [U status code] | — | C1.4 |
| EC-26 | Approved PDF missing, larger than 1,999,999 bytes, or SHA-256 / length mismatch | `resume_download_or_verification_failed` / `approved_pdf_unavailable` | S-13; `aiApplyStaffHandoff.ts:47` | C0.4 |

### 8.3 Page and ATS

| ID | When | Then (required) | Covered now | Chunk |
|---|---|---|---|---|
| EC-27 | Host is not in the supported ATS map | Stop; manual | `ats-preparation.cjs:12-19` | C0.4 |
| EC-28 | Workday | `unsupported_portal_step` | `:115` | C0.4 |
| EC-29 | URL is not https, or has user/password or `#` | Not detected as an ATS | `:30` | C0.4 |
| EC-30 | More than one form, or only an account/newsletter form | Refuse; `ats_form_unverified` | `:45-48,410` | C0.4 |
| EC-31 | Page leaves the posting URL or opens a new tab | Stop [U reason name] | `:39-43` | C0.4 |
| EC-32 | Apply control missing, disabled, ambiguous or unstable | `apply_control_*` → manual | `aiApplyStaffHandoff.ts:12-13` | C0.4 |
| EC-33 | Posting closed | S9; triage lane `close_posting` | S9; S-8 A6 | C0.4 |
| EC-34 | Continue clicked, page unchanged | `step_did_not_advance` | `aiApplyStaffHandoff.ts:14` | C0.4, C3.2 |
| EC-35 | Validation errors after continue | `step_validation_blocked` | `:14` | C0.4 |
| EC-36 | Controls change between read and act | `step_controls_changed` | `ats-preparation.cjs:304,311` | C0.4 |
| EC-37 | Paylocity multi-step form | `paylocity_multistep_unverified` | `aiApplyStaffHandoff.ts:11` | C0.4 |
| EC-38 | Reference-contact questions | `references_required` (no handoff category; not take-over eligible) | `aiApplyStaffHandoff.ts:21,27` | C0.4 |
| EC-39 | Unsupported question control | `unsupported_question_control` → navigator shadow proposal (if on) → manual | `ats-preparation.cjs:345-356` | C3.2 |

### 8.4 Employer account

| ID | When | Then (required) | Covered now | Chunk |
|---|---|---|---|---|
| EC-40 | No account on the portal | Sign up; credential `worker_signup` pending → confirmed after a verified sign-in | S1 | C4.1 |
| EC-41 | Stored credential works | Reuse it | S2 | C4.1 |
| EC-42 | Stored password rejected on an explicit rejection page | Version invalid → AE ticket `stored_password_failed`; a CAPTCHA or timeout does not invalidate it | S7; S-7 line 103 | C4.2 |
| EC-43 | Reset email never arrives | Request waits, then expires `ttl_expired` → human | `accountRecoveryBroker.ts:378` | C5.2 |
| EC-44 | Several reset links in the email | A11 selector `auto` + `ok`, else `ambiguous_link` → human | `:219-230` | C5.2 |
| EC-45 | Link host is not the portal origin, or is LinkedIn/Indeed | Rejected | `:281` | C5.2 |
| EC-46 | Third recovery in 24 h for the same candidate and portal | Refused | `:103` | C5.2 |
| EC-47 | Encryption unavailable, or shared mailbox inactive | HTTP 503; no recovery | `:52,208-209` | C5.2 |
| EC-48 | Candidate has no approved login email | HTTP 422 | `:65` | C5.2 |
| EC-49 | Forwarded or spoofed recovery mail | Header checks + per-ATS sender allowlist; sender→portal mapping | Code: DMARC/DKIM checks, an exact sender-domain allowlist, a forwarded-sender → portal map, the right recipient and a 30-min window (`T:src/server/services/employerAccountRecoveryEmailLocator.ts:29-175`); S-8 §5.6; S-11 (FIXES_ROUND3); T8 | C5.2 |
| EC-50 | New password set, sign-in not verified | Stays pending (S-8 names this stop `account_recovery_unverified`; that name is not in code) | Code: saved `pending` before the reset form is sent; only a `verified` outcome makes it `confirmed`; `rejected` → `invalid`; expiry → `invalid` (`accountRecoveryBroker.ts:290-345,384-386`) | C5.2 |
| EC-51 | Account reasons `employer_account_not_found`, `…_credential_missing`, `…_history_requires_review`, `…_verification_required`, `…_sign_in_required` | Each creates an AE ticket | S-7 WO-4 | C4.2 |
| EC-52 | Switch turned off between the mail lookup and storing the secret | The second check refuses; nothing is stored | `:247-248` | C5.2 |

### 8.5 Verification gates

| ID | When | Then (required) | Covered now | Chunk |
|---|---|---|---|---|
| EC-53 | CAPTCHA | Park; red tab; at most 3 parks or 48 h, then `parked_gate_exhausted` | S5, S13; `browserHandoffService.ts:39-57` | C2.2 |
| EC-54 | Email verification code | Recovery `email_verification` when enabled; ambiguous → human; unavailable → `email_verification_code_unavailable` | `employer-account-adapter.cjs:270-289` | C5.3 |
| EC-55 | Email verification by link (not a code) | [U] whether handled; otherwise a human | — | C5.2 |
| EC-56 | SMS, phone or authenticator code | Human (R4); route per OD-2 | `dedicated-preparation.cjs:314` | C6.2 |
| EC-57 | Phone-verification text that does not match the MFA pattern | Gap: may end as a generic stop; add detection [P] | `:314` pattern | C6.2 |
| EC-58 | A second challenge after the AE solved the first | New gate, new handoff | S-4 | C2.2 |

### 8.6 Questions and answers

| ID | When | Then (required) | Covered now | Chunk |
|---|---|---|---|---|
| EC-59 | Required question with an approved answer | Fill it | S1 | C2.1 |
| EC-60 | Required question with no approved answer | Stop `missing_required_answers`; free the PC; question loop | S3 | C2.1 |
| EC-61 | Same question answered in the global bank | Use the global answer | S4 | C2.1 |
| EC-62 | Approval older than the stop report | No resume (needs `reviewed_at > completed_at`) | `aiApplyStaffRecovery.ts:67-68` | C2.1 |
| EC-63 | Several held runs for one candidate | Resumed in report order; one per worker when a worker asks | `:69-75` | C2.1 |
| EC-64 | Matcher confidence < 0.92, or a sensitive class | Never auto; the AE decides | S-8 | C3.5 |
| EC-65 | Contact email/phone not verified | `missing_verified_contact` → answers | `aiApplyStaffHandoff.ts:31` | C2.1 |
| EC-66 | Candidate never replies | Ticket stays in Needs attention; reminder/expiry [U] | — | C2.1 |
| EC-67 | Candidate reply is ambiguous | Fact reply parser → AE review [U exact rule] | S-8 | C2.1 |

### 8.7 Navigator (planned execution)

| ID | When | Then (required) | Covered now | Chunk |
|---|---|---|---|---|
| EC-68 | Proposal fails the schema, has more than 12 actions, or names an unknown control | Reject; keep the original stop reason | `form-navigator.cjs:71` | C3.2 |
| EC-69 | Action on a submit-like control | Refuse | `:87` | C3.2 |
| EC-70 | Continue label not in `SAFE_CONTINUE` | Refuse | `:3,16` | C3.2 |
| EC-71 | `fill_fact` names a fact that is not approved | Refuse [P] | — | C3.2 |
| EC-72 | Value read back differs from the intended value | Stop [P reason] | — | C3.2 |
| EC-73 | Page unchanged after `click_continue` | `step_did_not_advance` | — | C3.2 |
| EC-74 | URL or tab set changes after an action | Stop [P reason] | `samePosting` exists | C3.2 |
| EC-75 | Model timeout or parse error | Retry once, then stop with a named reason | S-8 | C3.3 |
| EC-76 | Hourly call cap reached | Skip the model; stop with a named reason | Migration 176 | C3.3 |
| EC-77 | Same proposal repeats, or no progress | Stop when the budget is reached (OD-3) | — | C3.4 |
| EC-78 | The page model would carry candidate values | Never: labels only, ≤ 160 controls, no values | S-8 A7 | C3.3 |
| EC-79 | Icon-only or empty-label button, or a label in another language | Refuse unless the label is in `SAFE_CONTINUE` | `:16` | C3.2 |

### 8.8 Review, final click and receipt

| ID | When | Then (required) | Covered now | Chunk |
|---|---|---|---|---|
| EC-80 | Review page reached | Stop; blue tab; `manual_final_review_ready` | Projection `:25` | C7.1 |
| EC-81 | AE review-before-submit gate on | Env-only (R7) | S-2 | C7.1 |
| EC-82 | AE submits; receipt arrives | AE Applied through the verified receipt | `SubmissionProof.tsx` | C7.1 |
| EC-83 | AE submits; no receipt | `receipt_sync_pending` / `submission_unknown` → Needs attention; manual mark per OD-9 | Projection `:67` | C7.1 |
| EC-84 | A person submitted during automation | Reconciliation required; never click again | S-4 | C7.1 |
| EC-85 | Tab closed before the AE clicks | [U] re-run or manual | — | C7.2 |
| EC-86 | Two AEs claim the same live-help ticket | One winner | S-4 | C2.2 |
| EC-87 | AE shift ends with a claimed ticket | Release or transfer | S-4 | C7.2 |
| EC-88 | Receipt for another candidate or job | Receipt matcher records evidence only; no stage change | S-8 A9 | C7.1 |
| EC-89 | Transient grant refusal | At most 2 fresh-Review retries per 24 h | S-13 | C7.1 |

### 8.9 Switches, security and operations

| ID | When | Then (required) | Covered now | Chunk |
|---|---|---|---|---|
| EC-90 | `automation_controls` table missing | Off and not paused; core routing works (P7) | S-3 | C0.3 |
| EC-91 | DB switch on, env ceiling off | HTTP 409 `env_ceiling_off`; not effective | S-3 | C0.3 |
| EC-92 | Non-admin changes a switch, or reason under 3 / over 300 characters | Refused | S-3 | C0.3 |
| EC-93 | A secret reaches a log or a response | `cf:verify` fails the build | R5 | every chunk |
| EC-94 | Same-name var in `wrangler.toml` and a dashboard secret | `wrangler deploy` fails safely; the old version stays live | `H:HANDOVER.md:297` | C8.1 |
| EC-95 | A migration is applied twice | No error, no duplicate (T12) | S-9 | every SQL chunk |
| EC-96 | The Gmail AI Apply event fails | Triage still commits (R8) | S-2 | C7.1 |
| EC-97 | Duplicate notice for the same event | One notice (event key) | `aiApplyStaffNotifications.ts:36-37` | C6.4 |
| EC-98 | `TALENTOS_LOCAL_LAB_MODE` set on a pilot PC | Forbidden (P6) | S-13 | C1.4 |
| EC-99 | Lab-only fake-mail locator bug | Fix before lab recovery tests | `H:HANDOVER.md:290` | C5.2 |
| EC-104 | Pause all, or the `ae_live_handoff` switch, turns off while a live-help ticket is open | In-flight work finishes or parks, as the pause text says (`automationControls.ts:35`) | **No [C]:** every handoff call checks the switch and the pause and returns 404 (`browserHandoffService.ts:13-17`), so the AE cannot act and the worker's poll fails; the expiry cron also skips (`T:src/app/api/cron/browser-handoffs/route.ts`) | C2.2 |

### 8.10 Supply and pilot

| ID | When | Then (required) | Covered now | Chunk |
|---|---|---|---|---|
| EC-100 | Zero ready tickets in the supported families | The pilot cannot start (OD-13) | S-5 | C1.1 |
| EC-101 | SSH to the lab PC blocked | No lab run (T16) | `H:HANDOVER.md:280` | C1.2 |
| EC-102 | Only 1 of 19 profiles initialized | Capacity limit | S-7 line 239 | C1.3 |
| EC-103 | Pilot gate | 10 consecutive tickets reach Review or a correct named blocker; 0 wrong-candidate actions; 0 automated submits; 0 leaks | S-9 (M6) | C8.2 |

---

## 9. Epics and chunks

**Chunk header:** `type` (code / test / config / ops / hitl) · `after:` chunks that must be merged first · `blocked_by:` owner decisions · `risk` · `hitl` (a person does part of the work).

**Gate shorthands** (full commands in §12.2):
- **T-gate** (TalentOS): `npm run typecheck` · `npm run lint` · `npx vitest run <changed test files>` · `npm test` · `npm run cf:verify` · `npm run cf:types:check`
- **T-db** (TalentOS local DB): the chunk's local-DB test files with `AI_APPLY_TICKET_TEST_DB` / `RUN_LOCAL_HANDOFF_DB_TESTS` pointing at a throwaway PostgreSQL
- **W-gate** (worker): `npm run build` · `npm test` · `node --test <changed script tests>` · `npm run test:local-lab-safety` · `bash scripts/goal-check-worker.sh` (K6 needs a pushed HEAD)

### Epic E0 — Baseline evidence (no behaviour change)

**Outcome:** fresh proof that the production heads are green, the entry gate holds, all switches are off, and every stop reason has AE text.
**Done when:** C0.1 – C0.4 are merged with pasted command output.

#### C0.1 · Baseline evidence on both heads
`type: test/ops` · `after: —` · `blocked_by: —` · `risk: low` · `hitl: no`
- **Now:** `PROGRESS.md:16` records 2,743 passed / 303 skipped (DB suites skipped) and 200/200 loopback DB suites [V]. It must be re-run at the deploy heads.
- **Read first:** `T:package.json`, `T:scripts/goal-check.sh`, `T:scripts/check-ai-apply-agent-wiring.mjs`, `W:package.json`, `W:scripts/goal-check-worker.sh`.
- **Steps:**
  1. Confirm `T` branch `neon-cloudflare-migration` contains `1ad52ad`, and `W` main contains `0a92e89` (`git merge-base --is-ancestor`).
  2. `T`: `npm ci` → T-gate (all tests) → `npm run build`.
  3. `T`: T-db for `src/test/automation`, `src/test/ai-apply-agents`, `src/test/services` on a throwaway PostgreSQL.
  4. `T`: `node scripts/check-ai-apply-agent-wiring.mjs` → record which agents have live callers (fills the [U] in §4.5).
  5. `T`: find and record the test that proves fail-open routing (INV-13) [U name; search `src/test` for missing-table cases].
  6. `W`: `npm ci` → `npm run build` → `npm test` → `npm run test:local-lab-safety` → `bash scripts/goal-check-worker.sh`.
- **Done when:** every command's output, with commit IDs, is in `talentos-docs/PROGRESS.md` or the PR. Failures go to `BLOCKERS.md`; they are not fixed in this chunk.
- **Rollback:** none (read-only).

#### C0.2 · Entry gate proof (EC-01 … EC-08)
`type: test` · `after: C0.1` · `blocked_by: —` · `risk: low` · `hitl: no`
- **Now:** READY gate `T:src/server/services/browserWorkerQueueService.ts:143-152` [V]; tests `entryGate.static.test.ts`, `entryGate.localDb.test.ts` [V]. Which EC rows they cover: [U].
- **Requirements (EARS):**
  - The queue service shall bind a job to a ticket only WHEN every READY condition holds.
  - IF any one READY condition fails, THEN the queue service shall not create, claim or bind a job for that ticket.
  - IF the job URL host is LinkedIn or Indeed, THEN the AI Apply PC shall not claim the ticket.
- **Scenarios:** one per EC-01 … EC-08 — GIVEN a ticket that passes READY except for `<that condition>` WHEN the PC asks for work THEN the claim returns no job for that ticket.
- **Steps (TDD):** map each EC row to an existing test name → write a failing test for each uncovered row → run (T-db) → no product change is expected. If a test shows the gate is wrong, stop: R1 forbids changing the gate without the owner; file a blocker.
- **Gate:** `npx vitest run src/test/automation/entryGate.static.test.ts`; T-db `src/test/automation/entryGate.localDb.test.ts`.
- **Done when:** each of EC-01 … EC-08 has a named, passing test.

#### C0.3 · Switch and enrollment audit (G10; EC-10, EC-11, EC-23, EC-24, EC-90 … EC-92)
`type: test + hitl` · `after: C0.1` · `blocked_by: OD-10 (rollout value only)` · `risk: low` · `hitl: yes`
- **Now:** §4.4 [V]. Tests `T:src/test/automation/automationControls.localDb.test.ts`, `automationControls.service.test.ts` [V].
- **Requirements (EARS):**
  - WHILE `ai_apply_pause_all` is on, the system shall give no new claim, dispatch, recovery or routing.
  - WHILE paused, the system shall accept the result report of a job that was leased before the pause.
  - IF the `automation_controls` table is missing, THEN every switch shall read off and not paused, and core routing shall continue.
- **Steps:**
  1. Run both controls test files (unit + T-db). Add any missing test for the three requirements above.
  2. Owner opens `/automation` and records each switch state (expected: all off) and the readiness panel.
  3. Owner reads `AI_APPLY_ROLLOUT` in the Cloudflare dashboard and records the value in the PR. It must not be `all` (OD-10).
- **Done when:** test output pasted; owner's recorded switch states and rollout value in the PR.

#### C0.4 · Stop-reason map (INV-4; G13, G17; EC-18, EC-19, EC-26 … EC-38)
`type: test (+ display text only)` · `after: C0.1` · `blocked_by: —` · `risk: medium` · `hitl: no`
- **Now:** reasons live in worker scripts (`W:scripts/*.cjs`), staff categories (`T:src/lib/aiApplyStaffHandoff.ts`), AE text (`T:src/lib/aiApplyQueueDisplay.ts`) and tab status calls (`W:scripts/dedicated-preparation.cjs`). A test that ties them together: [U — search existing tests first].
- **Files [P]:** Create `T:src/test/automation/stopReasonMap.static.test.ts`. Create fixture `T:src/test/fixtures/workerStopReasons.json` (reason list copied from `W:` with the source line of each).
- **Requirements (EARS):**
  - The system shall have, for every reason the worker can report, a non-empty AE text and exactly one staff path: a handoff category, live help, or an explicit "no handoff" entry.
  - IF the worker reports a reason that is not in the map, THEN the queue shall show the raw code as needs attention with a generic AE text. [U — check today's fallback first; change nothing else]
- **Steps (TDD):** collect reason literals from `W:scripts` (`git grep -n -E "reason: '|stop\('" 0a92e89 -- scripts`) into the fixture → write the failing test → add only missing display texts → PASS → T-gate.
- **Done when:** the test passes; the PR lists every display text added.
- **Notes:** every new reason tagged [P] in later chunks must be added to this map in the same PR.

### Epic E1 — Lab and supply readiness

**Outcome:** a reachable pilot PC with correct profiles and configuration, and a known count of ready tickets.
**Done when:** C1.1 – C1.4 are signed off in the pilot log.

#### C1.1 · Supply re-count (EC-07, EC-09, EC-100; OD-13)
`type: ops` · `after: —` · `blocked_by: —` · `risk: low` · `hitl: yes`
- **Now:** W8 snapshot (§4.7) [V]: 0 ready tickets in the supported families; the total is off by one.
- **Steps:** re-run the read-only W8 count with a read-only DB role [U query location: see S-5]; record "ready now" per family with a timestamp; reconcile the off-by-one; give the table to the owner for OD-13.
- **Done when:** a dated count table is in `talentos-docs/` and OD-13 is answered.

#### C1.2 · Lab PC access (EC-101; OD-5)
`type: hitl` · `after: —` · `blocked_by: OD-5 (remote viewer part)` · `risk: medium` · `hitl: yes`
- **Now:** SSH host-key verification is blocked; Tailscale SSH is not verified (`H:HANDOVER.md:280,291`) [V].
- **Steps:** the owner runs the host-key fingerprint command from `H:HANDOVER.md:280` at the lab PC console and gives the result to the testing chat → connect over SSH with the verified key → set up the remote viewer chosen in OD-5 → check that the AE PC helper can bring a Brave tab to the front.
- **Done when:** SSH works with a verified host key; the chosen viewer shows the live Brave window.

#### C1.3 · Profiles and registry (G3; EC-17, EC-102; OD-4)
`type: hitl/ops` · `after: C1.2` · `blocked_by: OD-4 (scale step only)` · `risk: medium` · `hitl: yes`
- **Now:** 1 of 19 profiles initialized (S-7 line 239); the pilot plan keeps only the two pilot profiles and removes LinkedIn/Indeed origins (`H:HANDOVER.md:281`; S-12) [V].
- **Steps (M6 scope):** on one PC, keep only the two pilot profiles → verify each candidate ↔ profile mapping in the registry → `npm run test:candidate-profiles` → K5 in `bash scripts/goal-check-worker.sh`.
- **Scale step (only after OD-4 and an M6 pass):** 3 PCs × 5 profiles; one registry and one worker process per PC.
- **Done when:** the registry shows only the intended mappings; one worker process per PC (mutex); K5 passes.

#### C1.4 · Worker configuration per PC (EC-17, EC-25, EC-98)
`type: config` · `after: C1.3` · `blocked_by: —` · `risk: medium` · `hitl: yes`
- **Checklist** [V S-2, S-13]:
  - `TALENTOS_DEDICATED_BASE_URL` = the production base URL. `TALENTOS_DEDICATED_WORKER_KEY` comes from the secret store; never write it in a file you commit or in a log.
  - `TALENTOS_BROWSER_SUBMIT_ORIGINS`: no LinkedIn or Indeed.
  - `TALENTOS_ATS_PREPARATION_ORIGINS=https://boards.greenhouse.io,https://job-boards.greenhouse.io,https://jobs.lever.co,https://jobs.ashbyhq.com` (add exact Workday tenant origins only if OD-13 says so).
  - `TALENTOS_FORM_NAVIGATOR_ENABLED`: unset or `false` until C3.6.
  - `TALENTOS_ACCOUNT_RECOVERY_ENABLED`: unset or `false` until C5.3.
  - Live tabs need server `AE_LIVE_HANDOFF_ENABLED=true` and the `ae_live_handoff` switch effective (code), worker `TALENTOS_AE_LIVE_HANDOFF_ENABLED=true`, and a worker start without `-BraveLab`. The docs (S-3, S-13) also name a PC list `AE_LIVE_HANDOFF_WORKER_IDS`; it is not found in code at `1ad52ad` (grep).
  - Never set `TALENTOS_LOCAL_LAB_MODE`.
- **Gate:** `npm run test:worker-preflight`; the worker's runtime preflight on the PC [U exact command: see `H:worker-docs/BRAVE_LAB_PC.md`].
- **Done when:** the checklist is ticked per PC in the pilot log, with no secret values written.

### Epic E2 — Stop → free the PC → re-queue (verify the existing loop)

**Outcome:** evidence that a stop frees the PC, the AE sees why, and the run resumes from a new claim after an approved answer.
**Done when:** C2.1 and C2.2 are merged with passing named tests.

#### C2.1 · Question loop end to end (G4, G8; EC-59 … EC-63, EC-65 … EC-67)
`type: test` · `after: C0.1` · `blocked_by: —` · `risk: low` · `hitl: no`
- **Now:** exists (§4.2 step 9) [V]; S3/S4 defined (S-10); worker local flow `npm run test:local-ai-apply-flow` exists [V].
- **Scenarios:**
  - GIVEN a Ready ticket with one required question and no approved answer WHEN the worker prepares it THEN the run stops with `missing_required_answers` listing that question, the PC can take the next job, and the AE sees the question.
  - GIVEN that stop WHEN the AE approves an answer after the stop report THEN `resumeAnsweredAiRuns` queues the run and the next claim fills the answer.
  - GIVEN an approval older than the stop report WHEN resume runs THEN nothing is queued (EC-62).
  - GIVEN two held runs for one candidate WHEN one approval covers both THEN they resume in report order (EC-63).
  - GIVEN an unverified contact email WHEN the worker prepares the ticket THEN it stops with `missing_verified_contact` (EC-65).
- **Gate:** T-db `src/test/services/aiApplyTicketAnswersLocalDb.test.ts`, `src/test/services/aiApplyTicketAnswersBatch.test.ts`; worker `npm run test:local-ai-apply-flow`.
- **Done when:** all scenarios pass. EC-66 and EC-67 behaviour is written down from the code (no change in this chunk).

#### C2.2 · Worker stop, duplicates and live-help safety (G15; EC-12 … EC-16, EC-20, EC-22, EC-53, EC-58, EC-86, EC-104)
`type: test` · `after: C0.1` · `blocked_by: —` · `risk: low` · `hitl: no`
- **Now:** projection rules (§4.3) [V]; S5, S10 – S13 (S-10); `T:src/test/services/browserHandoffService.test.ts` [V].
- **Scenarios:** pickup timeout → `needs_human`; lease expiry → `needs_human`; duplicate dispatch → one job; stage moved during a lease → the worker result writes no stage; park three times → `parked_gate_exhausted`; two AE claims → one winner; reset refused when the ticket is not Ready (`aiApplyQueueDisplay.ts:70`); profile-version mismatch → no resume (EC-20); Pause all while a live-help ticket is open → record what the AE and the worker see, then fix it to match the pause text or change that text (EC-104).
- **Gate:** `npx vitest run src/test/services/browserHandoffService.test.ts src/test/automation` + T-db; worker `npm run test:dedicated-runtime`.
- **Done when:** each listed EC row has a named, passing test; missing tests are added.

### Epic E3 — Self-fix ladder (new: navigator execution)

**Outcome:** the ladder from S-1 runs inside hard limits: approved facts → bounded LLM page actions → LLM answer suggestions with AE approval → escalation with notes.
**Done when:** C3.1 – C3.5 are merged and C3.6 has an owner promotion decision.
**Order of trust:** shadow first (record only) → suggest (AE approves) → auto (owner approval after the S-8 promotion rule).

#### C3.1 · Ladder contract and settings
`type: code (server)` · `after: C0.4` · `blocked_by: — (defaults keep today's behaviour)` · `risk: medium` · `hitl: no`
- **Now:** navigator agent settings live in `ai_apply_agent_settings` (migrations 173, 174) [V]; the claim carries `proposeNavigation` (`W:scripts/run-dedicated-worker.cjs:494`) [V]. Where the claim is built: [U — `git grep -n proposeNavigation 1ad52ad -- src`].
- **Design [P]:** the claim gives the worker `navigatorMode` (`off | shadow | suggest | auto`) and a budget `{ maxRounds: N, maxMinutes: X, minConfidence: c }` from the navigator agent's settings. Defaults: `off` or `shadow` with N = 0, so nothing runs (today's behaviour). Values come from OD-3.
- **Requirements (EARS):**
  - The server shall send `navigatorMode` and the budget in every claim that allows navigation.
  - IF the navigator settings are missing or unreadable, THEN the server shall send mode `off`.
  - WHILE `ai_apply_pause_all` is effective, the server shall send mode `off`.
- **Files [P]:** modify the claim builder [U path] and `T:src/server/services/aiApplyAgents/aiApplyAgentSettings.ts`; test `T:src/test/ai-apply-agents/navigatorBudget.test.ts`.
- **Gate:** T-gate; `node scripts/check-ai-apply-agent-wiring.mjs`.
- **Rollback:** set the navigator agent mode to `off`.

#### C3.2 · Navigator executor in the worker (G5; EC-34, EC-39, EC-68 … EC-74, EC-79)
`type: code (worker)` · `after: C3.1` · `blocked_by: OD-3 for suggest/auto (a shadow-only version can merge first)` · `risk: high` · `hitl: no`
- **Now:** proposals are validated and never run (`W:scripts/form-navigator.cjs:147-155`) [V].
- **Read first:** `W:scripts/form-navigator.cjs`, `W:src/applications/form-navigator.ts`, `W:scripts/ats-preparation.cjs:330-360`, `W:scripts/test-form-navigator.cjs`, `T:src/lib/ai/ai-apply-agents/navigationGuard.ts`, `T:src/lib/ai/ai-apply-agents/formNavigator.ts`.
- **Files [P]:** modify `W:scripts/form-navigator.cjs` (add `executeNavigatorProposal(page, proposal, pageModel, approvedFacts, budget)`) and `W:scripts/ats-preparation.cjs` (call it only in `auto` mode, or in `suggest` mode after an AE approval if OD-3 says so); keep `W:src/applications/form-navigator.ts` in step; tests in `W:scripts/test-form-navigator.cjs`.
- **Requirements (EARS):**
  - WHILE the mode is `shadow`, the worker shall record the proposal and shall run zero actions.
  - WHEN the mode is `auto` and the proposal passes `validateNavigatorProposal`, the worker shall run its actions in order.
  - The worker shall run at most 12 actions per proposal.
  - IF an action targets a control whose label matches `SUBMIT_LIKE`, THEN the worker shall stop the run with reason `navigator_action_refused` [P].
  - IF a `click_continue` label is not in `SAFE_CONTINUE`, THEN the worker shall stop with `navigator_action_refused` [P].
  - IF a `fill_fact` action names a fact that is not in the claim's approved facts, THEN the worker shall stop with `navigator_action_refused` [P].
  - WHEN the worker fills a value, the worker shall read the value back from the same control.
  - IF the read-back value differs from the intended value, THEN the worker shall stop with `navigator_readback_mismatch` [P].
  - IF the page URL or the set of open tabs changes after an action, THEN the worker shall stop with `navigator_context_changed` [P].
  - IF the page does not change after `click_continue`, THEN the worker shall stop with `step_did_not_advance`.
  - The worker shall not type free text, open a URL, or upload a file other than the approved resume.
- **Scenarios (portal simulator fixtures):**
  - GIVEN a step with two approved facts and a "Continue" button WHEN an `auto` proposal fills both and continues THEN the next step loads and both read-backs match.
  - GIVEN buttons labelled "Submit application", "Apply", "Send", "Finish", "Confirm", "Complete application", " SUBMIT " WHEN a proposal targets any of them THEN the worker refuses and runs nothing more.
  - GIVEN a button "Review your application" WHEN the proposal continues THEN the click is allowed.
  - GIVEN an icon-only button with an empty label WHEN the proposal targets it THEN the worker refuses.
  - GIVEN a proposal with 13 actions THEN validation rejects it and the original stop reason stays.
  - GIVEN a select option that is not in the control's list THEN the worker refuses.
  - GIVEN a control that rewrites the typed value THEN `navigator_readback_mismatch`.
  - GIVEN a click that opens a new tab THEN `navigator_context_changed`.
  - GIVEN mode `shadow` THEN zero actions run and the existing shadow tests still pass.
- **Steps (TDD):** write each scenario as a failing test → `node --test scripts/test-form-navigator.cjs` → FAIL → implement → PASS → W-gate (K4 must pass) → commit.
- **Done when:** all scenarios pass; K4 passes; shadow behaviour is unchanged.
- **Rollback:** `TALENTOS_FORM_NAVIGATOR_ENABLED=false` on the PC (the default), or navigator agent mode `off` / `shadow`.
- **Notes:** add the [P] reasons to the C0.4 map with AE text in the TalentOS PR of C3.3.

#### C3.3 · Server records navigator outcomes (EC-75, EC-76, EC-78)
`type: code (server)` · `after: C3.2` · `blocked_by: —` · `risk: medium` · `hitl: no`
- **Now:** route `T:src/app/api/browser-worker/v3/jobs/[id]/navigator/route.ts` and `formNavigatorService.ts` exist [V]; what they store today: [U — read them first].
- **Requirements (EARS):**
  - WHEN the worker reports an executed proposal, the server shall store the action types, control keys, read-back results and stop reason in `ai_apply_agent_runs`, without field values. [P]
  - IF a report contains a field value, a URL with a query string, or a credential, THEN the server shall reject the report with HTTP 400. [P]
  - IF the navigator agent's hourly cap is reached, THEN the server shall return mode `off` for that claim and record outcome `skipped`.
  - IF the model times out or returns an unparseable result twice, THEN the server shall return no proposal and the worker shall keep the original stop reason.
- **Files [P]:** modify `formNavigatorService.ts` and the navigator route; tests in `T:src/test/ai-apply-agents/`.
- **Gate:** T-gate; T-db for the agent-run tables.
- **Done when:** tests pass; the ticket journey shows navigator steps [U — if the journey page needs UI work, split it into its own chunk].

#### C3.4 · Ladder budget and escalation (G7; EC-77)
`type: code (worker + server)` · `after: C3.2, C3.3` · `blocked_by: OD-3` · `risk: medium` · `hitl: no`
- **Requirements (EARS):**
  - The worker shall stop the ladder WHEN the rounds reach N, OR the elapsed time reaches X minutes, OR a proposal's confidence is below c.
  - IF two rounds produce the same proposal on the same page, THEN the worker shall stop the ladder.
  - WHEN the ladder stops, the worker shall report `navigator_budget_exhausted` [P] with notes: steps tried, last page title, last stop reason, and no field values.
  - WHEN the server receives `navigator_budget_exhausted`, the server shall show the ticket as needs attention with those notes.
- **Scenarios:** N reached; X reached; low confidence; repeated proposal.
- **Gate:** W-gate + T-gate.
- **Done when:** tests pass; the AE text for `navigator_budget_exhausted` is in the C0.4 map.

#### C3.5 · Answer step: matcher and drafter (G6; EC-64)
`type: test (+ small code)` · `after: C0.1` · `blocked_by: —` · `risk: medium` · `hitl: no`
- **Now:** `answerMatcher.ts`, `answerDrafter.ts`, `answerMatcherBatch.ts`, `aiApplySuggestionDesk.ts` exist [V]; live callers [U].
- **Requirements (EARS):**
  - The matcher shall auto-apply a match only WHEN its confidence is at least 0.92 and the question is not about identity, eligibility, EEO or salary.
  - The drafter shall never auto-apply.
  - WHEN the drafter proposes an answer, the system shall use it only after an AE approves it.
- **Gate:** `npx vitest run src/test/ai-apply-agents`; `node scripts/check-ai-apply-agent-fixture-quality.mjs`; `node scripts/check-ai-apply-agent-eval-output.mjs`; T-gate.
- **Done when:** the wiring report shows the callers; tests pass. A missing caller is listed as a new chunk; it is not built here.

#### C3.6 · Shadow evaluation and promotion
`type: ops/hitl` · `after: C3.2, C3.3; C8.2 running` · `blocked_by: OD-3` · `risk: low` · `hitl: yes`
- **Rule [V S-8]:** at least 3 days in shadow; `auto` only with ≥ 95 % acceptance over ≥ 100 decisions and owner approval.
- **Steps:** set the navigator to `shadow` on the pilot PC → collect proposals → an AE marks each one correct or incorrect → report the acceptance rate.
- **Done when:** the report is attached and the owner approves `suggest` or `auto`, or keeps `shadow`.

### Epic E4 — Employer accounts and credentials

**Outcome:** the worker reuses or creates portal accounts safely, failed passwords reach an AE, and the portal list matches the owner's decision.
**Done when:** C4.1 – C4.3 are merged.

#### C4.1 · Credential capture and reuse (G9; EC-40, EC-41)
`type: test` · `after: C0.1` · `blocked_by: —` · `risk: medium` · `hitl: no`
- **Now:** ledger, versions and sources (§4.6) [V]. Recommendations D5 – D8: a separate Credential Assist extension, candidate binding, never display passwords, keep the last 3 versions (S-7) [V]. Whether "keep the last 3" is enforced: [U].
- **Scenarios:**
  - GIVEN no account on a supported portal WHEN the worker signs up THEN a `worker_signup` credential is stored as pending and becomes confirmed only after a verified sign-in (S1).
  - GIVEN a confirmed credential WHEN the next ticket for the same portal runs THEN the worker reuses it (S2).
  - GIVEN any API response or page that lists credentials THEN no password value appears.
- **Gate:** `npx vitest run src/test/services/employerCredentialAssistService.test.ts`; worker `npm run test:employer-account`, `npm run test:credential-assist`.
- **Done when:** the scenarios pass; the "last 3 versions" behaviour is written down from the code.

#### C4.2 · Failed credentials and account reasons → AE ticket (EC-42, EC-51)
`type: test (+ code if a gap is found)` · `after: C4.1` · `blocked_by: —` · `risk: medium` · `hitl: no`
- **Scenarios:**
  - GIVEN an explicit password-rejection page WHEN the worker signs in THEN the version becomes invalid and an AE ticket `stored_password_failed` is raised.
  - GIVEN a CAPTCHA or a timeout during sign-in THEN the credential stays valid.
  - GIVEN each account reason in EC-51 THEN an AE ticket is created.
- **Gate:** C4.1 gate + `npx vitest run src/test/services/accountRecoveryBrokerGuard.test.ts`.
- **Done when:** all pass, or each gap is fixed in this chunk with its own failing test first.

#### C4.3 · Portal coverage policy (OD-8, OD-13)
`type: config + test` · `after: C4.2` · `blocked_by: OD-8` · `risk: medium` · `hitl: yes`
- **Steps:** for each portal the owner approves, add the exact origin (no wildcards) to `AI_APPLY_ATS_PREPARATION_SITES`, the worker's `TALENTOS_ATS_PREPARATION_ORIGINS` and, if recovery is wanted, `ACCOUNT_RECOVERY_ORIGINS` (exact Workday tenant origins per ticket, `H:HANDOVER.md:289`). Add a test that a LinkedIn or Indeed origin is refused even when it is listed.
- **Rollback:** remove the origin and redeploy.
- **Done when:** the owner's portal list matches the config; the refusal test passes.

### Epic E5 — Email verification and password reset bot

**Outcome:** email codes and reset links are handled by the bot only with consent and inside the existing guards; everything else goes to an AE.
**Done when:** C5.1 (or the OD-6 answer), C5.2 and C5.3 are complete.

#### C5.1 · Consent gate (OD-6 option A)
`type: code (SQL + server + UI)` · `after: C0.1` · `blocked_by: OD-6` · `risk: medium` · `hitl: no`
- **Design source:** S-8 line 522: `ALTER TABLE candidates ADD COLUMN IF NOT EXISTS account_recovery_consent boolean NOT NULL DEFAULT false;` and an org-wide default (S-8 line 112).
- **Files [P]:** create `T:sql/neon_fixes/184_candidate_account_recovery_consent.sql`; modify the request path in `T:src/server/services/accountRecoveryBroker.ts`; add an admin/manager toggle on the candidate profile with an audit event; tests in `T:src/test/services/accountRecoveryBrokerGuard.test.ts`.
- **Requirements (EARS):**
  - IF the candidate's consent is false, THEN the broker shall refuse the recovery with HTTP 403 and reason `account_recovery_consent_missing` [P], and the worker shall raise an AE ticket instead.
  - WHEN an admin or manager changes the consent, the system shall record an audit event with the actor and a reason.
  - IF the consent column does not exist, THEN the broker shall treat consent as false.
- **Gate:** T-gate; T-db; apply the migration twice on a throwaway DB (T12).
- **Deploy:** the owner approves a `deploy.yml` dispatch from `neon-cloudflare-migration` with one `apply_*` input (S-2).
- **Done when:** tests pass and the migration is idempotent.

#### C5.2 · Recovery safety tests (EC-43 … EC-50, EC-52, EC-55, EC-99)
`type: test (+ lab-only fix)` · `after: C0.1` · `blocked_by: —` · `risk: medium` · `hitl: no`
- **Steps:**
  1. Fix the lab-only call signature: `localFakeGmailFetch(path, token, init)` → `(path, init)` in `employerAccountRecoveryEmailLocator.ts` (`H:HANDOVER.md:290`), with a failing test first.
  2. Add or confirm tests: TTL expiry; several links; wrong host; third recovery in 24 h; encryption off; mailbox inactive; no login email; forwarded mail (T8); unverified new password; switch turned off between lookup and store.
  3. Write down whether verification *links* (not codes) are handled (EC-55).
- **Gate:** `npx vitest run src/test/services/accountRecoveryBrokerGuard.test.ts src/test/services/employerAccountRecoveryEmailLocator.test.ts`; T-db `src/test/ai-apply-agents/accountRecoveryBroker.localDb.test.ts`; worker `npm run test:employer-account`; K3.
- **Done when:** every listed EC row has a named, passing test.

#### C5.3 · Enable recovery for the pilot (G11; EC-54)
`type: ops/hitl` · `after: C5.1 (or OD-6 = B), C5.2, first clean ticket in C8.2` · `blocked_by: OD-6, OD-7` · `risk: high` · `hitl: yes`
- **Steps (the last switch in the turn-on order):** set `ACCOUNT_RECOVERY_ORIGINS` to the pilot ATS origins only → `ACCOUNT_RECOVERY_ENABLED=true` (env ceiling; owner merges) → worker `TALENTOS_ACCOUNT_RECOVERY_ENABLED=true` → DB switch `account_recovery` on, with a reason → watch the first runs in the pilot log.
- **Rollback:** DB switch off (stops new recovery; leased ones finish) or env ceiling `false`.
- **Done when:** the first recovery on a pilot ticket is logged with its outcome.

### Epic E6 — AE handover lane (owner Day 3–4)

**Outcome:** every ticket the AI cannot finish reaches a named AE place with the reason, the PC and the next action, without breaking R1 or P3 unless the owner changes them.
**Done when:** C6.1 – C6.4 are merged.

#### C6.1 · AE handover per OD-1
`type: code` · `after: C0.4, C2.2` · `blocked_by: OD-1, OD-12` · `risk: medium (A) / high (B)` · `hitl: no`
- **Option A [P] — lane, no stage change:** an "AE handover" view = needs-attention tickets whose reason is in staff category `manual`, `sign_in` or `prerequisite`, or is a worker-stop reason (`worker_pickup_timed_out`, `worker_lease_expired`, `navigator_budget_exhausted` [P]). Files: `T:src/lib/aiApplyQueueFilters.ts`, `T:src/server/repositories/aiApplyQueueFiltersSql.ts`, `T:src/app/ai-apply-queue/page.tsx` and/or `T:src/app/ae-assist/page.tsx` (per OD-12).
  - WHEN a ticket stops with a handover reason, the system shall list it in the AE handover view at the next page refresh.
  - The system shall not change the ticket's stage.
- **Option B [P] — new stage `ae_handover`:** add it to `T:src/lib/applicationStages.ts`. Transitions: `ready_for_application → ae_handover` (system, on a handover reason); `ae_handover → applied` or `→ ready_for_application` (AE only). The READY gate stays unchanged, so `ae_handover` is never claimable. Update stage history and reports; review all 66 files that reference `ready_for_application`.
  - IF a ticket is in `ae_handover`, THEN no worker shall claim it.
  - WHEN an AE returns a ticket to Ready, the system shall record the actor and the reason.
  - Extra gate: entry-gate tests, stage-history tests, report tests.
- **Scenarios (both options):** handover reason → listed; answered question → leaves the list when the run resumes; AE marks applied → leaves; a LinkedIn ticket handled by hand is not listed as an AI handover [P].
- **Gate:** T-gate + T-db.
- **Rollback:** A: hide the view. B: write and test the data migration back to `ready_for_application` before merge.

#### C6.2 · Phone/SMS route (OD-2; EC-56, EC-57)
`type: code (worker + server)` · `after: C6.1` · `blocked_by: OD-2` · `risk: medium` · `hitl: no`
- **Requirements (EARS):**
  - WHEN a page asks for a phone/SMS code or a phone verification, the worker shall stop with `mfa_required` or `phone_verification_required` [P] and shall not type a code.
  - Option A: WHEN the worker stops for a phone/SMS code, the worker shall open live help (red tab) and hold the tab under the handoff lease.
  - Option B: WHEN the worker stops for a phone/SMS code, the worker shall release the PC, and the ticket shall appear in the AE handover view.
- **Scenarios:** "Verify your phone number"; "We sent a code to your phone"; "Enter the 6-digit code"; an authenticator prompt; a phone input on an account page; an SMS link. Each must stop without typing a code.
- **Gate:** W-gate with portal-simulator fixtures [U best test file: `W:scripts/test-dedicated-worker-fixture.cjs` or `test-employer-account-adapter.cjs`]; T-gate for the server part.
- **Done when:** all variants stop correctly; K4 passes.

#### C6.3 · Worker stop → its pending jobs to the AE (G15; EC-15, EC-16, EC-21)
`type: code` · `after: C6.1` · `blocked_by: OD-1` · `risk: medium` · `hitl: no`
- **Requirements (EARS):**
  - WHEN a job times out at pickup or its lease expires, the system shall show it in the AE handover view with the PC label and the last known step.
  - WHEN a PC has been offline for more than 10 minutes [P threshold from A10; owner may change], the system shall show each queued job bound to that PC in the AE handover view.
  - The system shall not re-run a stopped job more than the retry cap (pilot: 2).
- **Gate:** T-gate + T-db.
- **Done when:** tests for pickup timeout, lease expiry and offline PC pass.

#### C6.4 · Notices and AE notes (G13; EC-97)
`type: test (+ code)` · `after: C6.1` · `blocked_by: OD-12` · `risk: low` · `hitl: no`
- **Now:** `syncAiApplyStaffNotices`, `deliverAiApplyStaffNotices`, `aiNoticeMembership` exist (`T:src/server/services/aiApplyStaffNotifications.ts:39,52,128`) [V]; who receives a notice today: [U — read `aiNoticeMembership`].
- **Requirements (EARS):**
  - WHEN a ticket enters needs attention or the AE handover view, the system shall send one in-app notice to the recipients the owner names (default: today's rule).
  - The notice shall include the reason text, candidate, job, PC label and a link to the ticket.
  - The notice shall not include any secret.
  - IF the same event is seen twice, THEN the system shall send one notice.
- **Gate:** T-gate + T-db for notifications.
- **Done when:** tests pass.

### Epic E7 — AE final click and instructions (owner Day 4)

**Outcome:** the AE knows where to click, the final Apply stays human, and AE Applied is recorded by one agreed rule.
**Done when:** C7.1 – C7.3 are merged.

#### C7.1 · AE Applied rules (G14; EC-80 … EC-84, EC-88, EC-89, EC-96; OD-9)
`type: test (+ code per OD-9)` · `after: C0.1` · `blocked_by: OD-9 (code part only)` · `risk: medium` · `hitl: no`
- **Requirements (EARS):**
  - No automation shall set stage `applied`.
  - WHEN a verified receipt matches the ticket, the system shall record AE Applied through the receipt path.
  - WHEN an AE records AE Applied by hand, the system shall store the actor and the time.
  - IF a receipt and a manual mark disagree, THEN the system shall follow the OD-9 rule.
- **Gate:** T-gate; tests on `T:src/app/api/applications/[id]/route.ts` stage change and the receipt path.
- **Done when:** tests pass.

#### C7.2 · AE instructions card (G16; EC-85, EC-87; OD-5)
`type: code (UI)` · `after: C1.3` · `blocked_by: OD-5 (remote steps)` · `risk: low` · `hitl: no`
- **Check first:** what `/ai-apply-queue` already shows for prepared tickets (PC label?) [U].
- **Requirements (EARS) [P]:**
  - For each AE ticket, the page shall show the PC label, the Brave profile label (not the profile path), the candidate, the job, the tab colour, the one next action (click Apply / answer / solve the gate / sign in) and a "Focus tab" button (the existing focus request).
  - IF the tab was closed (today the worker then closes the ticket as `unresolved`; S-4 calls this `browser_lost`, which is not in code), THEN the card shall say so and offer a re-run (only if the ticket is Ready) or manual apply.
  - WHEN an AE's shift ends with a claimed ticket, the card shall offer Release.
- **Gate:** T-gate.
- **Done when:** tests pass; an AE can name the PC and tab from the card alone.

#### C7.3 · Tab colours complete (WO-2)
`type: code (worker) + test` · `after: C0.4` · `blocked_by: —` · `risk: low` · `hitl: no`
- **Now:** colours documented (S-13); code sets `working`, `help`, `parked` [V]; others [U]; WO-2's non-blocking status not found (§4.9).
- **Requirements (EARS):**
  - The worker shall set exactly one status per tab: working (green), ready (blue), answer (amber), help (red), parked (red), idle (grey).
  - IF setting the tab status fails, THEN the worker shall continue and report `tab_status: degraded` (WO-2).
- **Gate:** W-gate; `npm run test:brave-window`; `npm run test:candidate-profiles`; K5.
- **Done when:** every status has a test and a matching colour.

### Epic E8 — Pilot and rollout gates

**Outcome:** a supervised pilot that meets the M6 gate before any scale-up.
**Done when:** C8.2 passes and the owner decides on C8.3.

#### C8.1 · M5 deploy gate (EC-94, EC-95)
`type: hitl` · `after: every code chunk in scope` · `blocked_by: —` · `risk: medium` · `hitl: yes`
- **Steps:** CI green on the deploy branch; docs updated; migrations applied with the deploy workflow; no var collision (EC-94); the owner writes "approved: M5 deploy" (S-9).
- **Done when:** the owner's approval line and the CI link are in `PROGRESS.md`.

#### C8.2 · M6 supervised pilot (EC-103)
`type: hitl` · `after: C8.1, C1.1 – C1.4, C0.3` · `blocked_by: OD-5, OD-10, OD-13` · `risk: high` · `hitl: yes`
- **Steps:** `AI_APPLY_ROLLOUT=pilot` (owner) → add the pilot candidates in `/automation` → turn the switches on one at a time in the §4.4 order, checking the readiness panel each time → run Ready tickets to Review → the AE clicks Apply → log every ticket in `LAB_PILOT_LOG_2026-12-12.md` (P5).
- **Gate (S-9):** 10 consecutive tickets reach Review or a correct named blocker; 0 wrong-candidate actions; 0 automated submits; 0 secret leaks.
- **On any failure:** press Pause all → write `BLOCKERS.md` → fix in a new chunk → restart the count.
- **Done when:** the 10-ticket log meets the gate.

#### C8.3 · M7 scale: 3 labs × 5 profiles (G3)
`type: hitl` · `after: C8.2 passed` · `blocked_by: OD-4` · `risk: high` · `hitl: yes`
- **Steps:** repeat C1.2 – C1.4 for each PC; one registry per PC; check capacity against the latest supply count (C1.1).
- **Done when:** each PC passes K5 and its first tickets meet the C8.2 rules (how many: owner decides) [P].

---

## 10. Dependency order and Day 1–4 mapping

### 10.1 Dependency order

```text
C0.1 ─┬─ C0.2
      ├─ C0.3 ............................ (OD-10 for the rollout read)
      ├─ C0.4 ─┬─ C3.1 ─ C3.2 ─ C3.3 ─ C3.4 (OD-3)
      │        │                 └──────── C3.6 (OD-3; needs C8.2 running)
      │        ├─ C7.3
      │        └─ C6.1 (OD-1, OD-12; also after C2.2) ─┬─ C6.2 (OD-2)
      │                                                ├─ C6.3 (OD-1)
      │                                                └─ C6.4 (OD-12)
      ├─ C2.1
      ├─ C2.2
      ├─ C3.5
      ├─ C4.1 ─ C4.2 ─ C4.3 (OD-8)
      ├─ C5.1 (OD-6) ─┐
      ├─ C5.2 ────────┴─ C5.3 (OD-6, OD-7; after the first clean pilot ticket)
      └─ C7.1 (OD-9 for code)
C1.1 (OD-13) · C1.2 (OD-5) ─ C1.3 (OD-4 for scale) ─┬─ C1.4
                                                    └─ C7.2 (OD-5)
All code chunks in scope ─ C8.1 ─ C8.2 (OD-5, OD-10, OD-13) ─ C8.3 (OD-4)
```

**Critical path to a pilot (from the sources):** lab PC host key (owner at the console) → profiles and worker config → `AI_APPLY_ROLLOUT=pilot` → ready supply in a supported family (0 at the W8 snapshot) → M6 pilot.

### 10.2 Owner's Day 1–4 plan mapped to chunks

| Owner day | Owner items | Chunks | Can start now? |
|---|---|---|---|
| Day 1–2 | Queue only Ready tickets; 3 labs × 5 profiles; one job per PC; self-fix ladder; question loop; passwords; switches and Pause all | C0.1 – C0.4, C1.1 – C1.4, C2.1, C2.2, C3.1, C3.2 (shadow), C3.5, C4.1, C4.2 | C0.x, C2.x, C3.1, C3.5, C4.1, C4.2: yes. C1.2 – C1.4: need the owner at the lab PC console. Non-shadow C3.2: OD-3. 3 labs: OD-4. |
| Day 3 | Email verification; phone → AE handover; reason codes; "Needs AE attention"; tab colours; notices | C5.1 – C5.3, C6.1 – C6.4, C7.3, C4.3 | C5.2, C7.3: yes. Others wait on OD-1, OD-2, OD-6, OD-7, OD-8, OD-12. |
| Day 4 | AI stops after filling; AE submits and marks AE Applied; worker stop → AE handover; AE instructions | C7.1, C7.2, C6.3, C3.4, C3.6, C8.1, C8.2 | C7.1 tests: yes. Others wait on OD-1, OD-3, OD-5, OD-9, OD-10, OD-13. |
| After the pilot | Scale to 3 labs | C8.3 | M6 pass + OD-4 |

This plan does not claim the Day 1–4 dates are achievable. §11 lists what can delay them.

---

## 11. Risks (evidence-based)

| Risk | Evidence | Effect | Handled in |
|---|---|---|---|
| No ready tickets in the supported families | S-5 | The pilot cannot run | C1.1 · OD-13 |
| Lab PC unreachable | `H:HANDOVER.md:280,291` | No lab tests, no pilot | C1.2 |
| `AI_APPLY_ROLLOUT` value unknown | `H:HANDOVER.md:282,296` | Wrong enrollment (all candidates if `all`) | C0.3 · OD-10 |
| A stage change for "AE handover" | P3; 66 files reference `ready_for_application` | Could break the READY gate, history or reports | C6.1 · OD-1 |
| Navigator execution activates the wrong control | New code (C3.2) | Wrong data or an unwanted submit | INV-1; C3.2 tests; shadow first |
| Resets without recorded consent | §4.6 | Candidate trust; account changes without consent | C5.1 · OD-6 |
| Destination accept rewrites a shared `apply_url` | `H:HANDOVER.md:298` | Affects every candidate on that job | R9; C1.1 |
| Enrolled candidates' LinkedIn tickets show "unavailable" notes | `H:HANDOVER.md:295` | AE confusion | C7.2 card text |
| W8 count is off by one | `H:HANDOVER.md:287` | Low trust in counts | C1.1 |
| Field detection is not documented | S-1 owner note | Surprises during fill | C0.4; E3 |
| Agent live callers unknown | §4.5 | A ladder step may not run | C0.1 wiring check; C3.5 |

---

## 12. Test strategy, gate commands and Review Focus

### 12.1 Test levels

| Level | Where | Tool | Notes |
|---|---|---|---|
| Unit | TalentOS | Vitest (`npm test` = `vitest run`) [V] | DB suites skip without DB URLs |
| Unit | Worker | Jest (`npm test` = `jest`) and `node --test` scripts [V] | See `W:package.json` `test:*` scripts |
| Local DB | TalentOS | Vitest + throwaway PostgreSQL | `AI_APPLY_TICKET_TEST_DB`, `RUN_LOCAL_HANDOFF_DB_TESTS`; never production |
| Local lab | Worker | Portal simulator; `npm run test:local-ai-apply-flow`, `npm run test:local-lab-safety` [V] | No real candidate data |
| Goal checks | Both | `bash scripts/goal-check.sh` [U check IDs inside], `scripts/local-lab/m2-check.ps1`, worker `bash scripts/goal-check-worker.sh` (K1 – K6) [V] | K6 = CI green for a pushed HEAD |
| CI | GitHub | Workflows on push; migrations through `deploy.yml` dispatch [V S-2] | Owner approves deploy dispatches |
| Pilot | Lab PC | `LAB_PILOT_LOG_2026-12-12.md` | Gate in C8.2 |

Scenario IDs: reuse S1 – S21 from S-10 / S-11. A new scenario is named `<chunk>-S<n>`, for example `C3.2-S4`.

### 12.2 Gate commands [V `package.json` of each repo]

**TalentOS (`T:`)**
```text
npm run typecheck          # tsc --noEmit --incremental false
npm run lint               # next lint
npm test                   # vitest run
npx vitest run <files>     # targeted tests
npm run cf:verify          # Cloudflare production config + secret checks
npm run cf:types:check
npm run build              # next build
npm run cf:build           # OpenNext Cloudflare build
npm run test:e2e           # Playwright
node scripts/check-ai-apply-agent-wiring.mjs
node scripts/check-ai-apply-agent-fixture-quality.mjs
node scripts/check-ai-apply-agent-fixture-counts.mjs
node scripts/check-ai-apply-agent-eval-output.mjs
node scripts/check-ai-apply-m2-evidence.mjs
```

**Worker (`W:`)**
```text
npm run build                      # nest build
npm test                           # jest
npm run lint                       # eslint --fix (edits files)
npm run test:dedicated
npm run test:dedicated-runtime     # build + node --test dedicated worker scripts
npm run test:employer-account
npm run test:credential-assist
npm run test:candidate-profiles
npm run test:local-lab-safety
npm run test:local-ai-apply-flow
npm run test:browser-submit
npm run test:worker-preflight
npm run test:brave-window
node --test scripts/test-form-navigator.cjs   # [U] confirm the runner in the file header
bash scripts/goal-check-worker.sh             # K1–K6
```

### 12.3 Review Focus (top 5 failure modes; each has a test in its chunk)

1. **The navigator activates a submit-like control through a label variant** (spacing, case, extra words, icon-only). Test: C3.2 label-variant scenarios. Guards INV-1.
2. **The worker acts in the wrong candidate profile** after a profile-version change or a stale claim. Test: C2.2 EC-20 scenario. Guards INV-3.
3. **A reset link, code or password reaches a log, prompt, notice or API response.** Tests: C3.3 report rejection, C5.2, C6.4; `npm run cf:verify`. Guards INV-5.
4. **The AE handover work changes a stage or makes a handover ticket claimable.** Test: C6.1 stage and READY tests. Guards R1, P3, INV-7.
5. **A new code path ignores Pause all or an env ceiling.** Test: a pause test in every new chunk. Guards R6, INV-6.

---

## 13. Traceability matrix

| Owner item | Chunks | Edge cases | Invariants |
|---|---|---|---|
| G2 Ready-only queue | C0.2 | EC-01 … EC-14 | INV-3 |
| G3 Labs and profiles | C1.2, C1.3, C1.4, C8.3 | EC-17, EC-101, EC-102 | INV-8 |
| G4 Facts and answer bank | C2.1 | EC-59 … EC-61 | INV-11 |
| G5 LLM page actions | C3.1, C3.2, C3.3 | EC-68 … EC-79 | INV-1, INV-2, INV-10 |
| G6 LLM answer help | C3.5 | EC-64 | INV-11 |
| G7 Escalate with notes | C3.4, C6.4 | EC-77 | INV-4 |
| G8 Stop, free PC, re-queue | C2.1 | EC-60, EC-62, EC-63 | INV-9, INV-12 |
| G9 Accounts and passwords | C4.1, C4.2, C4.3 | EC-40 … EC-42, EC-51 | INV-2, INV-5 |
| G10 Switches and Pause all | C0.3 | EC-10, EC-11, EC-23, EC-24, EC-90 … EC-92 | INV-6, INV-9, INV-13 |
| G11 Email verification | C5.1, C5.2, C5.3 | EC-43 … EC-55 | INV-2, INV-5 |
| G12 Phone → AE | C6.1, C6.2 | EC-56, EC-57 | INV-7 |
| G13 Reason, ticket, tab, notice | C0.4, C6.4, C7.3 | EC-18, EC-19, EC-26 … EC-38, EC-97 | INV-4, INV-12 |
| G14 AE submits; AE Applied | C7.1 | EC-80 … EC-84, EC-88, EC-89, EC-96 | INV-1, INV-7 |
| G15 Worker stop → AE | C2.2, C6.3 | EC-15, EC-16, EC-21, EC-22, EC-104 | INV-8, INV-9 |
| G16 AE instructions | C7.2 | EC-85, EC-87 | INV-3 |
| G17 Field detection | C0.4, E3 | EC-27 … EC-39 | INV-4 |

---

## 14. Self-review record

Checked against the superpowers writing-plans self-review list:
- **Coverage:** every owner item G1 – G17 maps to a chunk, or to "done" / "acknowledged" with a reason (§5, §13).
- **No hidden placeholders:** every **[U]** says how to check it. No step says "TBD" or "handle edge cases" without naming them.
- **Names:** every proposed reason code is listed in Appendix A.2 and used with the same spelling in every chunk.
- **Evidence:** every **[V]** cites a `file:line` at `1ad52ad` / `0a92e89` or a handover file and line.
- **Proportion:** chunks aim at one session each; the ops/hitl chunks hold no code.
- **What this plan did not do:** it ran no tests and no builds; it changed no repo; it read code with `git show` / `git grep` only; it did not install BMAD, OpenSpec or superpowers.

---

## Appendix A — Reason codes

### A.1 Verified at the production heads

| Group | Codes | Source |
|---|---|---|
| Answers | `missing_required_answers`, `missing_verified_contact` | `T:src/lib/aiApplyStaffHandoff.ts:30-32` |
| Sign-in | `linkedin_sign_in_required`, `employer_sign_in_required` | `:33-35` |
| Prerequisite | `chrome_connection_required`, `existing_chrome_required`, `challenge_tab_closed_retry_required`, `challenge_handoff_reset_retry_required`, `captcha_required`, `review_artifact_capacity_reached`, `chrome_profile_not_active`, `candidate_profile_busy`, `candidate_profile_not_registered`, `employer_worker_unavailable`, `linkedin_submit_worker_unavailable`, `approved_pdf_unavailable` | `:36-48` |
| Manual (28) | `manual_final_review_ready`, `human_verification_required`, `account_creation_required`, `email_verification_required`, `mfa_required`, `password_reset_required`, `ae_live_review_unresolved`, `unsupported_platform`, `browser_portal_not_qualified`, `employer_form_unverified`, `unsupported_open_control`, `unsupported_question_control`, `unsupported_application_step`, `unsupported_advance_control`, `unsupported_resume_step`, `unsupported_portal_step`, `ats_form_unverified`, `ats_entry_navigation_required`, `paylocity_multistep_unverified`, `posting_scope_unverified`, `apply_control_missing`, `apply_control_disabled`, `apply_controls_ambiguous`, `apply_control_unverified`, `apply_control_unstable`, `apply_open_failed`, `step_did_not_advance`, `step_validation_blocked`; also any `external_apply_*` | `:3-15,28` |
| No handoff category | `references_required` | `:21,27` |
| Queue display | `pilot_enrollment_paused`, `submission_unknown`, `worker_lease_expired`, `worker_pickup_timed_out`, `submission_authorization_expired` | `T:src/server/repositories/aiApplyQueueProjection.ts:21-31` |
| Never taken over | `final_review_ready`, `manual_takeover`, `worker_pickup_timed_out`, `review_handoff_pending`, and reasons containing lease / receipt / submit / submitted / submission / delivery / reservation / reserved / grant / confirmation / partner | `aiApplyStaffHandoff.ts:22-23` |
| Parked expiry | `parked_gate_exhausted`, `parked_gate_expired` | `T:src/server/services/browserHandoffService.ts:55` |
| Recovery (internal) | `ambiguous_link`, `ambiguous_code`, `ttl_expired`, `reset_rejected`, `needs_human` | `T:src/server/services/accountRecoveryBroker.ts:189,356,378` |
| Worker (ATS / account) | `step_controls_changed`, `email_verification_form_unverified`, `email_verification_code_unavailable` | `W:scripts/ats-preparation.cjs:304`; `W:scripts/employer-account-adapter.cjs:270-289` |
| Worker terminal (guide) | `no_work`, `waiting_for_request`, `brave_in_use`, `resume_download_or_verification_failed`, `approved_answers_load_failed`, `browser_review_not_verified`, `browser_reservation_unconfirmed`, `submission_unconfirmed`, `receipt_sync_pending` | S-13 |
| Account (docs) | `employer_account_not_found`, `employer_account_credential_missing`, `employer_account_history_requires_review`, `employer_account_verification_required`, `employer_account_sign_in_required`, `stored_password_failed`, `account_recovery_unverified`, `account_recovery_link_ambiguous` | S-7 WO-4; S-8 (doc names; the code's internal values are in the Recovery row) |
| Switches | `automation_paused`, `env_ceiling_off` | S-3 |

### A.2 Proposed by this plan [P]

| Code | Chunk | Meaning |
|---|---|---|
| `navigator_action_refused` | C3.2 | A proposed action targets a submit-like control, an unsafe continue label or an unapproved fact |
| `navigator_readback_mismatch` | C3.2 | The value read back differs from the value written |
| `navigator_context_changed` | C3.2 | The URL or the set of tabs changed after an action |
| `navigator_budget_exhausted` | C3.4 | N rounds, X minutes or low confidence reached |
| `phone_verification_required` | C6.2 | Phone/SMS verification found (if OD-2 needs it apart from `mfa_required`) |
| `account_recovery_consent_missing` | C5.1 | The candidate has not consented to automated recovery |

---

## Appendix B — Environment variables

| Variable | Side | Meaning | Source |
|---|---|---|---|
| `AI_APPLY_TICKET_EVENTS_ENABLED` | Server | Ceiling for `ai_apply_ticket_events` | S-3 |
| `AI_APPLY_AGENTS_ENABLED` | Server | Ceiling for `ai_apply_agent_dispatcher` | S-3 |
| `AE_LIVE_HANDOFF_ENABLED`, `AE_LIVE_HANDOFF_WORKER_IDS` | Server | Ceiling for live help (in code). The PC list `AE_LIVE_HANDOFF_WORKER_IDS` is in the docs only; not found in code at `1ad52ad` | S-3, S-13; grep |
| `AI_APPLY_ATS_PREPARATION_ENABLED`, `AI_APPLY_ATS_PREPARATION_SITES` | Server | Ceiling and sites for ATS preparation | S-3 |
| `ACCOUNT_RECOVERY_ENABLED`, `ACCOUNT_RECOVERY_ORIGINS` | Server | Ceiling and exact origins for recovery | S-3; `accountRecoveryBroker.ts:39-48` |
| `AI_APPLY_ROLLOUT`, `AI_APPLY_PILOT_SOURCE` | Server | Enrollment mode (dashboard; value unknown) | S-3; `H:HANDOVER.md:296` |
| `AE_REVIEW_BEFORE_SUBMIT_ENABLED`, `AE_REVIEW_BEFORE_SUBMIT_WORKER_IDS` | Server | Env-only review gate (R7) | S-2 |
| `TALENTOS_DEDICATED_BASE_URL` | Worker | TalentOS base URL | S-13 |
| `TALENTOS_DEDICATED_WORKER_KEY` | Worker | Worker key (secret; never log) | S-13 |
| `TALENTOS_BROWSER_SUBMIT_ORIGINS` | Worker | Submit origins (no LinkedIn/Indeed) | S-13 |
| `TALENTOS_ATS_PREPARATION_ORIGINS` | Worker | ATS-prep origins | S-13 |
| `TALENTOS_FORM_NAVIGATOR_ENABLED` | Worker | Navigator proposals; default off | `W:scripts/run-dedicated-worker.cjs:494`; `dedicated-preparation.cjs:577` |
| `TALENTOS_ACCOUNT_RECOVERY_ENABLED` | Worker | Recovery client | `W:scripts/run-dedicated-worker.cjs:499` |
| `TALENTOS_AE_LIVE_HANDOFF_ENABLED` | Worker | Keep live tabs for AE help | S-13 |
| `TALENTOS_LOCAL_LAB_MODE` | Worker | Lab only; never on a pilot PC | S-13 |
| `TALENTOS_TAB_STATUS_REQUIRED` | Worker | WO-2 design; not found in code at `0a92e89` | S-7; grep |
| `AI_APPLY_TICKET_TEST_DB`, `RUN_LOCAL_HANDOFF_DB_TESTS` | Tests | Turn on local-DB suites (throwaway DB only) | S-6 / handover |

---

## Appendix C — AI Apply migrations at `1ad52ad` [V `T:sql/neon_fixes/`]

163 candidate_employer_account_ledger · 164 candidate_account_mail_events · 165 ae_live_browser_handoff · 166 candidate_employer_account_ticket_reviews · 167 ats_preparation_worker_origins · 168 candidate_employer_credentials · 169 global_application_answers · 170 parked_browser_handoffs · 171 ae_employer_credential_versions · 172 ae_credential_capture_rate_limits · 173 ai_apply_agents_catalog · 174 ai_apply_agent_runtime · 175 ai_apply_ticket_timeline_outbox · 176 ai_apply_agent_hourly_caps · 177 employer_account_recovery · 178 ai_apply_destination_resolver · 179 ai_apply_candidate_question_threads · 180 ai_apply_ticket_event_idempotency · 181 ai_apply_answer_match_decisions · 182 automation_controls · 183 ai_apply_candidate_question_loop.

The next free number is **184** (all of 163 – 183 are applied in production, S-2).

---

## Appendix D — Routes [V at `1ad52ad` unless marked]

| Route | Purpose |
|---|---|
| `/api/browser-worker/v3/claims` | Worker polls for work (S-13) |
| `/api/browser-worker/v3/jobs/[id]/handoff`, `/api/browser-worker/v3/handoffs/[id]` | Live help |
| `/api/browser-worker/v3/jobs/[id]/navigator` | Navigator proposals |
| `/api/browser-worker/v3/jobs/[id]/account-recovery` and `…/[recoveryId]/requested`, `/link`, `/password`, `/outcome` | Recovery broker |
| `/api/automation/overview`, `controls`, `controls/[key]`, `pause`, `pilot-candidates`, `activity`, `readiness`, `tickets/[applicationId]` | Control Center; 401 without a session (S-3) |
| `/api/ai-apply-queue/[id]/reset`, `/api/ai-apply-queue/reset-all`, `/api/ai-apply-queue/runs/[runId]/handoff` | Staff reset and handoff |
| `/api/applications/[id]` | Stage change, including AE Applied |
| `/api/cron/ai-apply-agents`, `/api/cron/browser-handoffs`, `/api/cron/account-recovery` | Crons |

---

## Appendix E — How each method maps onto this file

| Method | Its idea | Where it is in this file |
|---|---|---|
| BMAD | Epic → story; a story is one end-to-end, verifiable capability; one build session per story | Epics E0 – E8; chunks = stories; `after:` and `hitl` flags in each chunk header |
| BMAD | EARS requirements (WHEN / WHILE / IF … THEN / WHERE), one "shall" per sentence | "Requirements (EARS)" in each code chunk |
| BMAD | Invariants and verification table | §7 invariants; "Gate" and "Done when" per chunk |
| OpenSpec | Requirement with SHALL + GIVEN/WHEN/THEN scenarios; behaviour, not implementation | "Scenarios" per chunk; §8 edge cases |
| OpenSpec | Change = proposal / design / tasks | Chunk "Now" = why; "Files" and "Design" = design; "Steps" = tasks. Each chunk can become `openspec/changes/<chunk-id>/` after OD-14 |
| superpowers | writing-plans: exact files, failing test first, run, implement, run, commit; Review Focus | "Read first", "Files", "Steps (TDD)", §12.3 |
| superpowers | verification-before-completion: no claim without fresh evidence | §0 rule 5; "Done when" lines |

---

## Appendix F — Owner decision log (fill in)

| ID | Decision | Date | Decided by |
|---|---|---|---|
| OD-1 | | | |
| OD-2 | | | |
| OD-3 | N = · X = · c = · mode = | | |
| OD-4 | | | |
| OD-5 | | | |
| OD-6 | | | |
| OD-7 | | | |
| OD-8 | | | |
| OD-9 | | | |
| OD-10 | (record the value) | | |
| OD-11 | | | |
| OD-12 | | | |
| OD-13 | | | |
| OD-14 | | | |

---

## Appendix G — Framework install commands (not run)

Read from each repo's README on 2026-12-13. Run only after OD-14 names the target repo.

- **BMAD-METHOD** (needs Node 22+, uv and git): `npx bmad-method install` — non-interactive example from the README: `npx bmad-method install -m method -t claude-code -y`. It writes `_bmad/` and skill files into the target project. Claude Code plugin route: `/plugin marketplace add bmad-code-org/bmad-plugins`, then install `bmad-core-tools@bmad` and `bmad-method@bmad`.
- **OpenSpec** (needs Node 22.20+): `npm install -g @fission-ai/openspec@latest`, then `openspec init` in the target repo. Telemetry is on by default; turn it off with `openspec config set telemetry.enabled false` or `OPENSPEC_TELEMETRY=0`. The README also offers a PowerShell script installer that downloads and runs a script; read the script before you run it.
- **superpowers** (Claude Code plugin): `/plugin install superpowers@claude-plugins-official`. It adds a session-start hook. Its visual companion has telemetry; `SUPERPOWERS_DISABLE_TELEMETRY` turns it off.

