# AI Apply agent system v2: one connected workflow

For Codex, while you work on `CODEX_NEXT_STEPS_AI_AGENTS_2026-12-12.md`. All earlier safety rules, the loop, and the progress-ledger format still apply.

**Read this now.** Section 2 changes how you should do N1 (trigger wiring), so apply it immediately. Sections 3 to 6 are the next phase, after N1–N5.

Goal: the agents should behave like one team working one ticket, not eleven separate tools. Every ticket moves through clear stages, every agent knows what happened before it, every decision is visible on one timeline, and humans see only what truly needs them.

---

## 1. The workflow, stage by stage

| Stage | What happens | Agents (existing → v2) | Human touch today | Target |
|---|---|---|---|---|
| S1 Ticket approved | AE approves résumé and ticket (`ready_for_application`) | resume pipeline (existing) | AE approval | unchanged |
| S2 Pre-flight | Decide if and where to apply; find missing facts before the PC starts | A1 screener → **destination resolver (new)**, **question forecaster (new)** | none, but the worker hits problems later | problems found before the PC is used |
| S3 Dispatch | Route to PC and profile | routing (deterministic) | none | unchanged |
| S4 Account | Sign up, sign in, verify email, reset password | adapter, Credential Assist, reset bot → **account orchestrator (new, deterministic)**, **email code reader (new)** | AE for every account problem | AE only for CAPTCHA/SMS MFA |
| S5 Fill | Fill the form from approved facts | ATS adapters, A7 navigator → **plan memory (new)** | AE for unknown forms | navigator plus replayed known plans |
| S6 Questions | Unknown questions | A2 matcher, A3 drafter, A4/A5 → **candidate questionnaire (new)**, **global answer curator (new)** | AE types answers | most resolved before S5; the rest batched to the candidate |
| S7 Gates | CAPTCHA, MFA | park and resume (existing) | human | unchanged (never automated) |
| S8 Review | Stopped before Apply | A8 review checker → **Apply board (new)** | owner checks everything | owner sees a checklist and clicks |
| S9 After Apply | Confirmation and receipt | A9 receipt matcher → **confirmation page observer (new)** | someone marks applied | evidence recorded automatically |
| S10 Operations | Monitoring, learning | A10 digest → **ops supervisor**, **portal knowledge base (new)**, **quality auditor (new)** | someone watches | alerts with owners and deadlines |

---

## 2. Wiring: an event timeline and an outbox (apply to N1 now)

### 2.1 Why

Cloudflare cuts background work off about 30 seconds after an HTTP response (see the comment in `worker-entry.mjs`). Fire-and-forget agent calls from request handlers will be killed or lost, cannot be retried, and are invisible. Do not wire N1 with fire-and-forget calls. Use an event timeline plus an outbox processed by the existing minute scheduler.

### 2.2 Tables (migration 175, together with N1's hourly cap and N3's reset tables, or 176 if 175 is already used)

- `ai_apply_ticket_events(id, application_id, candidate_id, request_id NULL, stage, event_type, actor_type CHECK IN ('system','worker','agent','ae','owner','candidate'), actor_id NULL, automation_id NULL, payload jsonb, created_at)`. Append-only. `payload` holds redacted, bounded data only. This is the single timeline of a ticket.
- `ai_apply_outbox(id, event_id FK, automation_id, status CHECK IN ('pending','running','done','skipped','failed'), attempts, next_attempt_at, last_error_code, locked_until, created_at, updated_at)`, with a unique key on `(event_id, automation_id)` so one event triggers one run per agent.

### 2.3 Flow

1. Product code emits an event inside the same transaction that changes state (for example `ticket_routed`, `worker_result_stored`, `review_ready`, `email_triaged`). Use one helper, `emitTicketEvent(tx, event)`.
2. A subscription map in code (`src/server/services/aiApplyAgents/subscriptions.ts`) says which agents react to which event types. Emitting an event inserts one outbox row per subscribed agent whose mode is not `off`.
3. A dispatcher (`/api/cron/ai-apply-agents`, called every minute from `worker-entry.mjs`, isolated like the handoff expiry) claims due rows with `FOR UPDATE SKIP LOCKED`, respects each agent's hourly cap and a global per-minute budget, runs the agent through `runAiApplyAgent`, writes the run, writes any suggestion, and emits the agent's own result event (for example `agent_posting_screened`).
4. Retries: back off 1, 5, then 30 minutes; after 3 failures mark `failed` and include it in the ops digest.
5. Latency-critical agents (the answer matcher while an AE desk is open, the form navigator for a waiting worker) may also run inline, but must still write their run and result event.

### 2.4 Shared ticket context

Write one `buildTicketContext(applicationId, needs[])` that every agent uses. It returns redacted, bounded data: candidate approved facts (IDs, questions, values), global answers, job (title, company, pinned URL, posting text excerpt), portal knowledge (section 4.10), prior events for this ticket, and the account state (never secrets). One place for redaction, caching and limits means every agent sees the same truth.

### 2.5 Tests

- Emitting an event inside a rolled-back transaction creates no outbox rows.
- The same event never runs an agent twice (unique key, concurrent dispatchers).
- `off` mode creates no outbox rows; the hourly cap leaves rows `skipped`.
- A failing agent retries with backoff, then `failed`, and never affects the parent state.
- The dispatcher run is idempotent and safe to overlap.
- The scheduler fixture test includes the new minute call and its failure isolation.

---

## 3. Improvements to the eleven existing agents

For each: the change, why, and what to test. Keep every safety rule; none of these lets a model act without a code-side check.

### A1 Posting screener

- **Change:** split into two. The **destination resolver** (new, 4.1) finds where the application really happens. The screener then checks the resolved destination as well as the posting: closed, references required, sponsorship/location/clearance conflict, cover letter required with none approved, salary below the candidate's approved minimum, posting older than a configurable age, company on a do-not-apply list, duplicate application by the same candidate.
- **Emits:** `agent_posting_screened` with `verdict`, `reasons`, `requiredDocuments`, `accountLikelyRequired`.
- **Why:** the live attempt found aggregator links (HiringCafe, JobLeads) that the worker cannot use. Most wasted PC time comes from postings that should never have been dispatched.
- **Test:** new reasons each need a quote or fact-ID guard; a hold never removes existing checks.

### A2 Answer matcher

- **Change:** match against a **canonical question taxonomy** (cluster `question_key`s into concepts such as "work authorization US", "years with Python", "earliest start date") so learning transfers across portals and wording. Store `concept_id` on approved facts when matched.
- **Change:** run in pre-flight (S2) on the forecaster's predicted questions, not only after the worker stops.
- **Test:** concept assignment is a proposal; a concept never merges two facts with different values; personal concepts never map to global answers.

### A3 Answer drafter

- **Change:** draft from submission history first (the same question answered before on another portal), then résumé. Return `answerScope: "candidate"|"global_candidate"` so the curator (4.6) can propose globalizing.
- **Test:** unchanged guards, plus scope is advisory only.

### A4 / A5 Candidate questions and replies

- **Change:** the primary channel becomes the **candidate questionnaire** (4.3) in the existing candidate portal (`src/app/portal`), with structured fields, so no free text needs parsing. A4 writes the short email or notice that links to it. A5 stays as the fallback for candidates who reply by email anyway.
- **Change:** batch per candidate: at most one questionnaire per candidate per day containing every open question across all their tickets.
- **Test:** batching (two tickets → one questionnaire); answers submitted in the portal become approved facts only through the existing approval path (or auto for option answers when the owner enables it); re-queue happens via `resumeAnsweredAiRuns`.

### A6 Blocker triage

- **Change:** add lanes `account_flow` (send to the account orchestrator), `portal_down` (retry after a delay), and `engineering` (auto-create a fixture-builder task when the same blocker repeats ≥ 3 times on one portal in 24 h).
- **Change:** write every classified blocker into the portal knowledge base.
- **Test:** repeats create one engineering task, not many; CAPTCHA and SMS MFA always stay with a human.

### A7 Form navigator

- **Change:** **plan memory**. When a navigator plan leads to Review on a portal form, store the sequence (control labels and action types, fact IDs, never values) per portal and form fingerprint. Next time, replay the plan deterministically and call the model only when the page differs. Reuse the existing `copilot_domain_profiles` cache pattern for storage.
- **Change:** when the navigator finds a required field it cannot map to an approved fact, emit `question_reported`, so the question goes to the answer lane instead of a dead end.
- **Change:** readback after every step; any mismatch stops the plan and invalidates it for that fingerprint.
- **Test:** replay succeeds without a model call on an identical fixture; a changed page falls back to the model; a mismatch invalidates the plan.

### A8 Review checker

- **Change:** also verify the job title and company shown on Review, the uploaded file name, cover letter presence when required, and that no answer is a placeholder.
- **Change:** output a one-line verdict for the Apply board: "Safe to click" or "Check: <item>".
- **Test:** code-computed equality overrides the model, as now.

### A9 Receipt matcher

- **Change:** combine two evidence sources: the confirmation email (as now) and the **confirmation page observer** (4.8). Two matching sources give strong evidence; either alone is recorded as partial.
- **Test:** evidence never sets the stage; the reconciliation service decides.

### A10 Lab digest → Ops supervisor

- **Change:** add service-level timers with owners: parked tickets older than 4 hours, answer-needed older than 24 hours, review-ready older than 12 hours (postings expire), outbox rows failed, PCs offline more than 10 minutes. Each alert names who should act (assigned AE, owner, engineering).
- **Change:** daily summary at a fixed time with the funnel (S1 → S9 counts and median times).
- **Test:** numeric guard; alerts deduplicate.

### A11 Recovery link selector

- **Change:** pair it with the **email code reader** (4.5), so verification and reset flows that send a code instead of a link also work.
- **Test:** as in N3.

---

## 4. New agents and coordinators

Model agents use GLM 5.3 Flash exactly like the others (migration seed pattern 173, group `AI Apply Agents`, shadow first). Deterministic coordinators have no model and no automation ID.

### 4.1 Destination resolver (model fallback) — `ai_apply_destination_resolver`

- **Purpose:** turn an aggregator or company careers link into the real employer application URL and ATS family.
- **How:** deterministic first: plain HTTP fetch (no browser), follow redirects within limits, parse anchors labelled apply/apply now/apply on company site, known aggregator patterns (HiringCafe, JobLeads and others found in the data). Classify with `detectAts`. Only if more than one candidate link remains, the model picks an index among stripped links (same pattern as the link selector).
- **Output:** `resolvedUrl`, `atsFamily`, `confidence`, `method`. Stored on the ticket as a proposal. Changing the pinned URL needs AE acceptance at first; `auto` later.
- **Guard:** https only, never LinkedIn or Indeed, final host must be a known ATS or the employer's own domain.
- **Tests:** fixtures of aggregator pages; redirect loops; decoy links.

### 4.2 Question forecaster — `ai_apply_question_forecaster`

- **Purpose:** before dispatch, predict which questions this portal and employer will ask, using the portal knowledge base (questions seen on the same form fingerprint or employer), and list which ones the candidate cannot answer yet.
- **Output:** `predictedQuestions[]` with `concept_id`, and `missingForCandidate[]`.
- **Effect:** missing ones go to the candidate questionnaire (4.3) before the PC is used. Low-confidence predictions are informational only.
- **Tests:** never blocks dispatch in shadow or suggest; forecast accuracy measured against actual reported questions (metric in 5).

### 4.3 Candidate questionnaire (deterministic plus A4)

- **Purpose:** one structured page in the candidate portal listing every open question for that candidate, with the reported options as choices.
- **Rules:** candidate login required (existing `/portal` auth); answers stored as proposed facts with `sourceKind: candidate_portal`; option answers may auto-approve only when the owner enables it; free text always goes to an AE.
- **Tests:** candidate sees only their own questions; answers re-queue tickets; expired questions disappear.

### 4.4 Account orchestrator (deterministic)

- **Purpose:** one state machine per candidate and portal that decides sign in, sign up, verify, or reset, using the ledger, the vault, and the mailbox. Prevents two flows on the same account at once and prevents signup when an account exists.
- **States:** `unknown`, `signup_pending`, `verification_pending`, `active`, `reset_pending`, `locked_out`, `blocked_human`.
- **Rules:** the worker asks the orchestrator what to do next, rather than deciding inside the adapter. Every transition writes a ticket event.
- **Tests:** concurrency (two tickets, same candidate and portal), every transition, LinkedIn/Indeed refused.

### 4.5 Email code reader — `account_email_code_reader`

- **Purpose:** for verification or reset emails that contain a one-time code instead of a link.
- **How:** deterministic extraction first (`\b\d{4,8}\b` near "code", "verification"); the model only chooses among extracted candidates when more than one exists. Same matching, single-use, 10-minute, lease-bound storage as reset links.
- **Never:** authenticator or SMS codes. Those stay human.
- **Tests:** decoys (order numbers, dates, phone numbers); single use; secret scan.

### 4.6 Global answer curator — `ai_apply_global_answer_curator`

- **Purpose:** weekly (or nightly) review of approved answers across candidates. Proposes globalizing answers given identically by many candidates for non-personal concepts; flags a candidate who has conflicting answers to the same concept; flags global answers that candidates keep overriding.
- **Effect:** a manager queue in `/admin/ai` (accept, reject). Never writes a global answer without a manager.
- **Tests:** personal concepts never proposed; conflicts detected; no write without acceptance.

### 4.7 Apply board (deterministic UI plus A8)

- **Purpose:** one page for the owner listing every ticket at Review: candidate, job, A8 verdict, posting age, and a "Focus tab" button (uses the existing focus request). Sorted by expiry risk and posting age.
- **Effect:** the owner's final-click time drops; nothing here can click Apply.
- **Tests:** focus requests only the right PC and profile; the list only shows Review-ready tickets.

### 4.8 Confirmation page observer (deterministic plus small model) — `ai_apply_confirmation_observer`

- **Purpose:** after the human clicks Apply in a retained tab, the worker watches that tab passively (no clicks, no typing) for up to a few minutes and reports the page type: confirmation, error, still on Review, unknown.
- **How:** deterministic signals first (URL change, "thank you for applying", application ID patterns); the model classifies only a redacted page summary when unclear.
- **Effect:** evidence for the receipt path, combined with A9.
- **Never:** any action on the page. A test proves zero clicks and zero inputs.

### 4.9 Ops supervisor

A10 upgraded as in section 3. No new automation ID.

### 4.10 Portal knowledge base (deterministic, optional summarizer)

- **Purpose:** what we have learned per employer and per ATS form fingerprint: account required, verification type, step count, questions seen (concepts), blockers seen, plan memory, success rate, last success date.
- **Storage:** new tables keyed by portal origin and form fingerprint; extend rather than duplicate `copilot_domain_profiles`.
- **Feeds:** screener, forecaster, navigator, triage, ops supervisor.
- **Tests:** knowledge never contains candidate values or secrets; fingerprints are stable across visits with the same form.

### 4.11 Quality auditor — `ai_apply_quality_auditor`

- **Purpose:** weekly sample of Review-ready and applied tickets: compares what was filled with approved facts, finds drift (for example a fact mapped to the wrong field on one portal), and reports to engineering with examples.
- **Effect:** report only.

---

## 5. One inbox, one timeline, one set of numbers

- **AE desk becomes the single inbox.** Every item that needs a human, ordered by deadline: answer needed, browser help, parked CAPTCHA, agent suggestions to decide, account problems, destination proposals. Each item links to its ticket timeline.
- **Ticket timeline view:** every event from 2.2 for one ticket, in order, including agent outputs (summaries only). This is how an AE or the owner understands any ticket in seconds.
- **Metrics page** (`/admin/ai` tab): funnel counts and median time per stage; human touches per 100 tickets by type; per agent: runs, acceptance rate, auto-applied, reversals, cost (from `ai_usage_events`), p95 latency; forecaster accuracy; plan-memory replay rate; reset success rate.

---

## 6. Order of work

| Phase | Items | Why first |
|---|---|---|
| Now (with N1) | Section 2: events, outbox, dispatcher, shared context | Correct wiring for everything else; avoids lost background work |
| With N3 | 4.4 account orchestrator, 4.5 email code reader | The reset bot needs one decision-maker for accounts |
| Before the local lab run (N5) | 4.1 destination resolver | The live attempt was blocked by aggregator links |
| Phase 2 | 4.2 forecaster, 4.3 questionnaire, 4.10 knowledge base, A7 plan memory, 4.8 observer, section 3 changes to A1–A11 | Biggest reduction in human touches |
| Phase 3 | 4.6 curator, 4.7 Apply board, 4.9 ops supervisor, 4.11 auditor, section 5 views and metrics | Polish and control |

For every new agent: seed it like migration 173 (shadow), add golden fixtures (at least 30 cases with targets) to `scripts/eval-ai-apply-agents.ts`, subscribe it in `subscriptions.ts`, add it to the final-Apply invariant scan, and add a local lab scenario.

New local lab scenarios to add to N5 when each piece lands:

- S19: aggregator link → destination resolver proposal → AE accepts → ticket reaches Review.
- S20: forecaster predicts a missing answer → candidate answers in the portal questionnaire → dispatch proceeds with no stop.
- S21: email verification by code → code read once → account active.
- S22: second ticket on the same simulated form replays the stored plan with zero navigator model calls.
- S23: owner clicks Apply in the simulator → confirmation observer records evidence → receipt matcher adds the email → reconciliation marks applied.
- S24: one event processed by two concurrent dispatchers runs each agent once.

## 7. Report back

Add a "v2" section to PROGRESS.md: what changed in N1 because of section 2, the subscription map (event → agents), each new agent's state, fixtures and scores, and the new scenarios' results. List anything waiting on the owner separately.
