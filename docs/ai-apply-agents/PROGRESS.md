# AI Apply agents implementation progress

This is the execution record for `AI_AGENTS_GLM_5_3_FLASH_HANDOVER_2026-12-12.md`.
All new agents remain in `shadow`; no live model evaluations, production database,
real candidate data, mailboxes, browser portals, or password resets are used by this work.

## Decisions from the owner

- Password recovery is allowed by default for candidates, except LinkedIn and Indeed.
- LinkedIn and Indeed account flows are out of scope for this implementation.
- Admin group label: `AI Apply Agents`.
- No agent may click or invoke final Apply. Auto mode remains off unless separately approved.

## Baseline before WP0

- TalentOS branch: `codex/ai-agents-glm-20261212`, based on PR #168 head `7980c15a`.
- Worker branch: `codex/ai-agents-worker-20261212`, based on PR #8 head `a32366a`.
- TalentOS: `npm run typecheck -- --pretty false` passed; `npm run lint` exited 0 with existing warnings; `node scripts/test-scheduled-logging-cron.mjs` passed.
- TalentOS: `npx vitest run src/test/ai-apply-agents` initially found no test files, as expected before WP0.
- Worker: `npm run build` passed; `npm test -- --runInBand` passed 81/81 tests.
- Worker browser suite baseline: 72/73 passed. `scripts/test-existing-chrome.cjs` failed the headful same-window visibility assertion (`visible` observed where the test expected `hidden`) in this environment. This is recorded as an environment/baseline failure; no worker code was changed to mask it.
- No full application suite, local database integration, live AI, or real-portal checks have run.

## WP0 Harness, baseline and invariants — done

- Commit(s): `83e8d0f9` (`ai-agents: WP0 harness and final-action invariant`), `3625d48b` (`ai-agents: implement shadow-first GLM agent workflows`).
- Files: `scripts/verify-ai-agents.sh`, `scripts/secret-scan-ai-agents.sh`, `scripts/eval-ai-apply-agents.ts`, `src/lib/ai/ai-apply-agents/navigationGuard.ts`, `src/test/ai-apply-agents/finalApplyInvariant.test.ts`.
- Commands run: `npx vitest run src/test/ai-apply-agents/finalApplyInvariant.test.ts` → 1 file, 2 tests passed; `bash -n scripts/verify-ai-agents.sh scripts/secret-scan-ai-agents.sh` → passed; `bash scripts/verify-ai-agents.sh` (with a Bash `node` shim for this Windows-hosted shell) → exit 0; typecheck passed, lint passed with existing warnings, 1 test file/2 tests passed, cron fixture passed, offline evaluation passed with 0 fixtures, secret scan passed.
- Eval: no AI fixtures yet; no provider calls made.
- Not verified: loopback database integration and remote-URL rejection branch; no local disposable DB configured.
- Notes / decisions: baseline and owner decisions recorded above. Graphify query of the existing 3,489-node graph identified AI routing/provider abstractions; source inspection remains authoritative for implementation. `tsx` is now a dev dependency so the offline evaluator is reproducible without `npx` downloading packages.

## Implementation snapshot — 2026-12-12

The requested agent packages are implemented on the two feature branches. All agent settings are seeded to `shadow`; no production migration, live provider call, Gmail access, live candidate data, portal account change, or application submission occurred.

| Package | State | Runtime boundary |
| --- | --- | --- |
| WP0 harness and final-action invariant | Done | Offline verification; never calls a provider. |
| WP1 catalog, routes, settings, run/suggestion store, admin settings API | Done | Migrations 173/174 are additive and idempotent; all eleven agents seed as `shadow`. Auto requires both an environment allowlist and an explicitly permitted agent. |
| A1 posting screener | Done | Evaluates a pinned posting against approved candidate constraints; no queue hold or application action. |
| A2 answer matcher | Done | Suggestion only; AE must click the existing answer reuse action. Poll refreshes share a bounded cache/in-flight request. |
| A3 answer drafter | Done | Sourced draft only; personal questions require candidate input. |
| A4 question writer / A5 reply parser | Partial | Draft generation and bound inbound parsing exist; no outbound email send action, no UI that binds a sent Gmail thread, and accepting a parsed reply does not save facts or resume the worker. |
| A6 blocker triage | Done | Classifies a stop and suggests a lane; does not close, retry, or resume a ticket. |
| A7 form navigator | Done, shadow only | Lease-bound, redacted page model and guarded proposal. Server rejects LinkedIn/Indeed hosts, including country domains and subdomains. Worker never executes a proposal, including if the server says `auto`. |
| A8 pre-Apply review checker | Done | Display-only discrepancy checks; no route to final Apply. |
| A9 receipt matcher | Done | Evidence-only and bound to the selected application/company/portal; never changes application status. |
| A10 lab digest | Done | Bounded workstation identifiers and aggregate counters only; deterministic AE-attention ordering, no live lab feed. |
| A11 recovery link selector | Partial, non-executable | Suggests an opaque key among pre-filtered HTTPS links and hard-blocks LinkedIn/Indeed. No Gmail link extraction, one-use redemption, password update, or verified sign-in is connected. The encrypted credential vault exists for separate AE/worker credential-capture flows. |

### Verification on feature branches

- TalentOS: `bash scripts/verify-ai-agents.sh` passed with a Windows Node shim and the loopback-only `AI_APPLY_TICKET_TEST_DB`. Typecheck passed; lint exited 0 with existing repository warnings; 22 test files / 123 tests passed; scheduled-cron fixture passed; secret scan passed. Migrations 173 and 174 were applied twice in a disposable loopback schema and verified to seed eleven shadow agents and twenty-two routes.
- Worker: `npm run build` passed; Jest passed 83/83; synthetic form-navigator tests passed 8/8. GitHub Actions run `48950211946` passed after CI was updated to install Chromium and execute the navigator tests. The tests confirm zero page mutations and no submit/final-Apply action, even when the server response says `auto`. The worker validator mirrors the server’s fill-fact role/state, select-control, sensitive resume-control, and submit-like-control checks.
- Cross-review found no final-Apply path. The worker remains shadow-only; any later execution enablement still needs a separately reviewed implementation and lab validation.
- Offline evaluation currently has zero fixtures. The parser/guard behavior is covered by unit tests, but there is not yet a scored golden-set evaluation for model quality. No provider was called.

### Branch and rollout state

- TalentOS: `codex/ai-agents-glm-20261212`, based on PR #168; implementation commit `3625d48b` was fast-forwarded to PR #168's `codex/captcha-lease-20261211` head.
- Worker: `codex/ai-agents-worker-20261212`, based on worker PR #8; navigator and CI commits through `c75e2af` were fast-forwarded to PR #8's `codex/captcha-worker-20261211` head.
- N1 and follow-up work are on PR #168. Worker PR #8 was not changed in this turn. Both PRs remain unmerged and undeployed. Production rollout must apply migrations 163–183 before web deployment and worker installation. Migration 182 belongs to PR #169; migration 183 adds the candidate-question loop. A real reset flow, lab-PC focus check, and real-portal pilot remain outstanding.

## V2 N1 — durable ticket orchestration — 2026-12-12

Source instruction: [`CODEX_AGENT_SYSTEM_V2_2026-12-12.md`](CODEX_AGENT_SYSTEM_V2_2026-12-12.md), supplied on `claude/affectionate-bardeen-w8mtny` at `bc0a9386`. The spec is copied here for the active PR.

### Connected workflow

- Migrations 175 and 176 add append-only `ai_apply_ticket_events`, retryable `ai_apply_outbox`, and configurable per-agent hourly caps (60 by default; 4 for the lab digest).
- State changes write their timeline event and eligible outbox rows in the same SQL transaction. Events include successful review handoffs, ticket routing, and accepted worker results. Replays and rejected worker results do not create duplicate events.
- Current subscriptions queue the posting screener and shadow destination resolver on `ticket_routed`; answer matcher, blocker triage, and manual-review checker on `worker_result_stored`; answer drafter on `agent_answer_matched`; receipt matcher on verified `email_triaged`; question writer on an AE-requested question event; and reply parser on a system-bound candidate reply event. The reply parser stores a review suggestion; no parsed answer is auto-approved. Gmail source events use stable idempotency keys so mailbox reprocessing does not repeat agent work. The destination resolver remains shadow-only and receives a static posting snapshot; dynamic or authenticated aggregator pages still need lab validation.
- The minute dispatcher runs as awaited cron work behind `CRON_SECRET`; it uses a global advisory lock, `FOR UPDATE SKIP LOCKED`, four jobs per batch, no more than two concurrent jobs per agent, a 12-claim minute budget, per-agent hourly caps, lease recovery, and 1/5/30-minute retries before terminal failure after the fourth attempt.
- The shared ticket context reads only requested sections, excludes credential secrets, bounds/redacts event and job data, strips URL queries/fragments, and uses a short cache with explicit invalidation. Worker question labels stay in the immutable worker result; the timeline stores only counts and the dispatcher fetches the labels by the bound ticket/request identity.
- Dispatcher results append a timeline event and complete the outbox row atomically. Failures never change ticket status.

### Verification

- `npm run typecheck` passed. `npm run lint` passed with existing repository warnings. The AI Apply suite plus the browser queue loopback suite passed **29 files / 201 tests**.
- Loopback PostgreSQL covered migrations 173–176, event rollback/deduplication/append-only enforcement, routing and worker-result hooks, redacted question storage, and dispatcher per-agent batch limits.
- `node scripts/test-scheduled-logging-cron.mjs` and `bash scripts/secret-scan-ai-agents.sh` passed. The combined Bash wrapper could not find Node on its Bash PATH, so its checks were run directly.
- No live model provider, production database, Gmail, Cloudflare request, lab PC, portal, or candidate submission was used.

### Not part of N1

Destination resolution, pre-PC question forecasting, candidate questionnaires, account orchestration and email-code reading, portal memory/plan replay, confirmation observation, the Apply board, answer curation, ops supervision, quality audits, and metrics remain later phases. Password resets remain non-executable until redemption, vault-write, and verified-sign-in flows are implemented; LinkedIn and Indeed remain excluded.

### Rollout

Migrations 163–183 must be applied and verified before deploying the web code and worker scheduler. Migration 182 comes from release PR #169; migration 183 is the candidate-question loop. Deploy with ticket events and the dispatcher disabled; enable event recording only after schema health is confirmed, then enable the dispatcher. PR #168 is open and unmerged on `codex/captcha-lease-20261211`. Worker PR #8 remains separate. No deployment has occurred.

## Follow-up: forwarded reset mail and AE suggestion review — 2026-12-12

- The owner approved a fail-closed rule after a metadata-only review of ten forwarded reset messages. Findings and the exact checks are recorded in [`FORWARDED_MAIL.md`](FORWARDED_MAIL.md); no body, reset link, code, or attachment was read or retained.
- `employerAccountRecoveryEmailLocator` now accepts forwarded messages only when candidate `To`, the configured shared mailbox's `X-Forwarded-To`, the two exact `Delivered-To` addresses, the exact sender allowlist/authentication-domain pair, Gmail's ARC pass, complete Google ARC structure, original-sender ARC authentication, and final Gmail DKIM/DMARC authentication all match. It continues to enforce the ticket-bound identity, time window, unique-message requirement, and metadata-only Gmail reads. Every mismatch abstains for AE review.
- A shared Gmail account may be used only when it is the configured active shared account. The candidate's approved portal login email remains bound to the ticket and message.
- The AE desk now lists proposed agent suggestions for assigned tickets (managers/admins may review all) and supports accept, edit, or reject with audit records. These buttons only record a review decision; they do not apply a suggestion, change candidate facts, fill forms, or submit an application.
- Verification: the full Vitest suite passed **2,476 tests across 297 files** (163 skipped); after the final atomic assignment-guard change, the affected focused suites passed **26/26** and typecheck passed. Lint exited 0 with existing repository warnings; the cron fixture, secret scan, and `git diff --check` passed. The full suite ran immediately before that final small SQL guard change. No local database was available for a DB-backed test of the suggestion-decision update.
- No password reset was executed, no message body or link was accessed, and no production database or live portal was changed.
- These changes are local pending verification and push. Reset-link redemption and verified sign-in are still not implemented; the existing encrypted vault is not yet connected to reset completion. Forwarded-email discovery alone is not an autonomous reset flow.

### Release sequence after N1 fixes

- Apply and verify migrations 163–183, in numeric order, on the target database before deploying the web application.
- Deploy the web application with `AI_APPLY_TICKET_EVENTS_ENABLED=false` and `AI_APPLY_AGENTS_ENABLED=false`.
- After confirming the event, outbox, and agent-settings tables are installed and healthy, enable ticket event recording.
- Set `AI_APPLY_AGENTS_ENABLED=true` only after event recording is verified; keep final-Apply automation disabled throughout.
- Required loopback verification command: `AI_APPLY_TICKET_TEST_DB=<loopback disposable PostgreSQL URL> bash scripts/verify-ai-agents.sh`. The database suites must report zero skipped tests.

## M1/M2 goal run — 2026-12-12

### Completed in this pass

- Ticket-event writes are behind `AI_APPLY_TICKET_EVENTS_ENABLED`. The default-off route and worker-result SQL preserve their legacy statements and parameters. When enabled, a cached `to_regclass` check requires the event, outbox, and agent-settings tables before any event CTE runs; missing tables fail open to the ordinary queue flow and log one fixed warning. Loopback tests cover both missing-table behavior and enabled event/outbox writes.
- The disposable-database verifier now runs the actual local DB suites and enforces zero skips. A Windows PowerShell runner, `scripts/verify-ai-agents.ps1`, supplies the loopback URL to all suites and requires the worker checkout plus Chromium so the browser scenarios cannot silently skip.
- The recovery-mail matcher now binds forwarded senders to the ticket's ATS host family. Synthetic tests pass for Workday matching, Paycom-to-Workday mismatch, the four mapped roots, unmapped referral/employer senders, and unchanged direct mail. See [`FORWARDED_MAIL.md`](FORWARDED_MAIL.md).
- In the AE desk, accepting an answer match calls the existing ticket answer endpoint with the current application, question, run, and suggestion IDs; that saves the answer candidate-scoped and triggers the existing answer-recovery/recheck path. Accepting a drafter suggestion opens the existing answer form prefilled with cited sources; drafts requiring candidate input cannot be saved until the AE records candidate confirmation. Neither action can submit an application.

### Local verification

- `scripts/verify-ai-agents.ps1` passed on the Windows checkout: typecheck, lint (existing warnings only), 151 AI-agent tests, scheduled-cron fixture, offline evaluator, worker build, 8 PostgreSQL-backed test files (**96 passed, 0 skipped**), and secret scan.
- Focused forwarded-mail and answer-match tests passed **24/24** before the answer-drafter form-prefill change. Re-run the full verifier after the current UI change before treating M1 as passed.
- The offline evaluator still reports **zero golden examples**, so its exit status is not evidence of agent quality. N2 remains incomplete.
- No 90-day ATS-family ticket count was claimed. The connected TalentOS tool exposes only approved business tables and does not expose the AI queue/event tables or allow the join needed to count tickets by portal family. This needs a reviewed analytics query on a local/disposable snapshot or an approved aggregate tool.

### Still blocking M1/M2

- Build target-quality fixture sets and pass thresholds for every agent, then make the evaluator require those fixtures.
- Complete one-use, 10-minute reset-link redemption and verified sign-in orchestration; the encrypted credential vault already supports AE/worker capture, but reset completion is not connected to it yet.
- Complete the destination resolver and the remaining required agent subscriptions/actions, rerun the all-PR CI, and push the reviewed heads.
- M2 is not started: run the listed scenarios visibly on the lab PC only after M1 is green. No production writes, live model calls, password reset, portal login, or application submission occurred in this pass.

### N1 fail-open and verifier follow-up — 2026-12-12

- Event recording is controlled by `AI_APPLY_TICKET_EVENTS_ENABLED` and defaults off. When enabled, the service checks the event, outbox, and agent-settings tables plus migration 180's idempotency column; absent schema or a failed readiness check logs once and skips only event recording so routing, worker-result, and review writes preserve their pre-N1 SQL behavior.
- The loopback regression suite verifies missing-table writes for routing, worker results, and reviews, and snapshots flag-off SQL/parameters. The verifier now runs the required database suites and worker/browser checks when a loopback database is configured, and fails if any required DB case skips.
- Latest local verification: `bash scripts/verify-ai-agents.sh` with `AI_APPLY_TICKET_TEST_DB` pointing to a disposable loopback PostgreSQL instance and the worker checkout/browser configured. Typecheck, lint, 157 AI Apply tests, worker build, cron fixture, secret scan, and all required database tests passed; database skip count was 0.
- `worker_result_stored` queues answer matcher, blocker triage, and answer drafter. The drafter loads question labels from the immutable worker result under the bound application/candidate/request IDs. Other proposed triggers remain off until the related input sources and complete handler contracts are in place; see the section above.

### Goal-loop checkpoint — 2026-12-12

- The full verifier `bash scripts/verify-ai-agents.sh` ran against a disposable loopback PostgreSQL database and passed typecheck, lint (repository warnings only), 157 AI Apply tests, cron fixture, worker build, all required DB-backed suites (**0 skipped**), and secret scan. No production database was used.
- The offline evaluator previously exited successfully with zero examples. The fail-closed change is pushed separately on `codex/ai-agent-eval-gate-20261212` at `75e20a43`: it fails on an empty set and requires 40 fixtures per each of the eleven automation IDs. Its expected local result is failure while the repository has zero fixtures. No model calls were made; fixture counts alone are not quality scores.
- Reset email matching is pushed on `codex/ai-agents-reset-20261212` at `1c86bd95`; focused forwarded-mail and account tests passed **26/26**. AE answer-match/draft review is pushed on `codex/ai-agents-suggestions-20261212` at `f3b407a0`; focused tests passed **4/4** and typecheck passed. Both branches are based on PR #168 head `2aa8907c`; no new PRs were created. Final Apply remains manual.
- PR #168 CI is pending for committed head `07ec2d2e`. Worker PR #8 remains green at `c75e2af`.
- Still blocking M1: the eleven per-agent scored evaluation sets; an executable reset workflow (the encrypted vault is not connected to reset completion); an implemented and tested destination resolver; and trusted source events/contracts for the remaining unsubscribed agents. The separate evaluation-gate branch prevents zero-fixture results from being mistaken for a pass; no golden fixtures exist yet.
- M2 has not started. It requires the M1 blockers to be resolved, then the visible lab-PC scenario run. No production writes, live provider calls, reset attempts, live portal logins, or application submissions occurred.

### Follow-up after the goal-loop checkpoint — 2026-12-12

- F1 is covered for both missing event tables and the partial-deploy case where migrations 175–176 exist but migration 180's idempotency column is absent. A loopback PostgreSQL test exercises route, worker-result, and review writes in both states.
- F2 now discovers every test file bound to `AI_APPLY_TICKET_TEST_DB`, includes the handoff suite, and fails the gate on skipped or non-passing cases. The local loopback run passed **127/127 tests in 13 files**, with zero skips.
- F3 connects the six requested agent triggers and uses source idempotency keys for candidate-question requests, candidate replies, and receipt emails. The reply parser only emits review suggestions; it never approves facts. It now declines to send authentication or financial secrets/questions to the model.
- Candidate-question/reply integration gaps remain: the writer creates a `candidate_fact_request` draft suggestion but does not send email; the thread-binding endpoint requires a synced outbound Gmail message but has no AE UI caller; and generic suggestion acceptance only changes the suggestion decision. A `candidate_email_answer` suggestion must be routed through the existing fact-approval path and `afterAiAnswerApproval` before it is learned and the ticket is resumed.
- Migration 180 supplies database-enforced idempotency. Release docs now require migrations 163–183, then a disabled web/worker rollout, event recording after schema verification, and dispatcher enablement after event recording is healthy.
- Local checks after these changes: full Vitest ran before the last two fact-reply guard cases and reported **2,531 passed / 169 skipped**; the two added cases then passed in the focused run. The full suite's skips are optional database cases in an unconfigured run. Focused changed-feature tests passed **44/44**; offline guard evaluation passed **585 synthetic cases, with no model calls**; lint and typecheck passed. The explicit PostgreSQL gate separately ran **127/127 with zero skips**.
- The destination resolver remains shadow-only and static-page based; dynamic or authenticated aggregator pages still need lab validation. The reset workflow still lacks a completed end-to-end reset and verified-sign-in pass. These changes are local and unpushed at this checkpoint; PR #168 CI must run on the final pushed head.

### Goal-loop checkpoint — M1/M2 integration — 2026-12-12

- The integrated goal-check passed **T1–T12**: typecheck/lint, full Vitest suite, zero-skip loopback DB suites, event-flag parity, agent/event wiring, 585 offline fixtures, reset and email-code paths, forwarded-mail portal binding, answer acceptance/requeue, final-Apply guard/secret scan, cron, and migrations 173–181. The broker lifecycle suite was integrated immediately after that run and passed **46/46** across its focused recovery set; rerun the complete goal-check after the next commit before calling this the final M1 result.
- Offline evaluation: **585/585** expected outputs passed guards; **585/585** deliberately wrong variants were rejected; review-mismatch checks passed **20/20**; false flags were **0**. No provider or live model calls were made.
- Reset broker local-PostgreSQL tests cover link single-use, wrong-lease denial, pending password storage, verified promotion, rejection invalidation, TTL cleanup, the two-per-24-hour cap, and LinkedIn/Indeed refusal. Worker fake portal/mailbox tests pass **7/7**; no real portal or candidate mailbox was used.
- **W8 90-day ATS-family counts:** the connected read-only MCP found 11,155 application records in the 90-day window beginning 2026-09-13 and more than 700 distinct job IDs, but cannot join the approved application/job tables or batch-fetch all job IDs. Exact ATS-family counts remain blocked pending an owner-provided sanitized aggregate or authorization for a bounded read-only production aggregate; production data was not queried directly.
- Release order for any later deployment: apply migrations **163–183**, deploy the TalentOS server, then install the worker; keep AI Apply and recovery flags off until the local pilot is approved. No production migration or deployment is part of this goal.
- M2 remains unstarted until the final M1 checks and both PR CI runs are green. The required scenarios will run on `DESKTOP-P6QQ682` in visible interactive sessions against synthetic profiles, the local database and portal/mailbox simulators, with zero submit/apply requests.

### N1 follow-up fixes from review — 2026-12-12

- F1: event writes remain default-off and fail open when the event tables or migration 180's idempotency column/index are missing. The preserved legacy worker-result and routing statements are covered by loopback PostgreSQL tests for absent tables and partial migration state.
- F2: `scripts/goal-check.sh` discovers AI Apply DB-bound suites, includes the handoff DB suite, and fails if a required suite fails or skips. The loopback run caught and fixed migration-181 fixture issues and a non-matcher answer SQL parameter gap.
- F3: requested event subscriptions are wired for posting screening, answer drafting, review checking, receipt matching, candidate-question writing, and candidate-reply parsing. Candidate replies are guarded to the latest live request and bound candidate/thread; the remaining candidate email-send and AE approval-to-fact-learning flow is not complete.
- F4: reset and suggestion changes are integrated on the local PR #168 branch for review; no external reset or email action was performed.
- F5: release prerequisites are migrations 163–183 in order, followed by web deployment with event recording and dispatcher disabled; enable event recording only after schema checks pass, then enable the dispatcher after event flow is verified. Do not deploy or merge until local DB tests and PR CI are green.
- Migration 181 adds per-question answer-match decisions. The acceptance route revalidates the exact worker question, proposal source, and still-approved answer server-side; decisions are stored per match so accepting one proposal does not consume sibling questions.
- Final local verification for this update: TypeScript check passed; lint passed with existing repository warnings; full Vitest passed **2,549 tests** (174 optional DB skips without DB env); configured PostgreSQL suites passed **131/131 with zero skips** across 14 files; the six-flow wiring check passed; focused answer/question/event tests passed **35/35**. GitHub CI must still run on the pushed head.

### Visible M1/M2 verification — 2026-12-12

- TalentOS PR #168 is pushed at `a2a371315c201b264ce5b81eaffab1de13844f2e`; GitHub CI passed on that exact head. The goal verifier passed T1–T12 and T14 on a fresh disposable loopback PostgreSQL database. T3 ran the required database suites with **zero skips**. The only non-pass in that run was T13 while GitHub CI was still pending; T13 was rechecked after the run and is green for the same head.
- Worker PR #8 is pushed at `56a73dd07f2781df6bab51ea2d99b9e52ca76bec`; CI is green. K1 passed build plus **83/83** unit tests. On `DESKTOP-P6QQ682`, K2 passed **76/76** tests with zero skips, and K5 passed **56/56** existing-browser tests using visible Brave (`TALENTOS_TEST_HEADED=1`), not Chrome.
- The visible synthetic status test showed a red tab-group label `Parked · CAPTCHA · AE action required`. The three-profile focus test verified Candidate B was the Windows foreground window with A and C unchanged. The synthetic ticket test reported **0 page requests** and **0 final actions**. All browser pages were local fixtures; no employer portal was opened.
- K3 reset workflow tests passed **7/7**, including one-use/expiry, email-code verification, throttle behavior, and LinkedIn/Indeed refusal. K4 form and final-action checks passed **32/32**. These used fake mailboxes and simulator pages; no real reset email was consumed and no application was submitted.
- The latest worker test fixes make K2 pass its isolated registry through an environment variable and clear the synthetic Brave debug-port marker after shutdown. Headed visibility cases now opt in with `TALENTOS_TEST_HEADED=1` and use the installed Brave executable.
- Live provider calls, production writes, live candidate accounts, real password resets, and final Apply actions remain outside this verification. The destination resolver was exercised with synthetic aggregator/redirect fixtures; authenticated dynamic aggregator pages still need a later supervised validation. Candidate-question email sending and its outbound-thread UI binding remain incomplete follow-up work. Final Apply remains owner-controlled.
- W8 ATS-family counts remain pending an owner-approved sanitized aggregate or bounded read-only data access. The connected read-only MCP cannot join the 90-day application rows to job source fields within its query limits.

### Destination acceptance follow-up — 2026-12-12

- S19's AE action is now connected: the assigned AE can accept only a resolver proposal whose source is a known aggregator and whose HTTPS destination revalidates to its stated supported ATS/employer family. LinkedIn/Indeed, malformed hosts, changed source URLs, stale proposals, and unassigned AEs fail closed.
- Acceptance updates the shared job's `apply_url` while preserving `source_url`, marks the suggestion accepted, and requests the normal AI Apply routing path with an idempotency key. It never submits an application; the worker preparation flow still stops at Review. The desk labels this action explicitly and reports whether routing queued or needs attention.
- The generic suggestion decision query cannot accept a destination proposal without executing the dedicated action. This prevents a direct API caller from making the suggestion disappear without applying its approved destination.
- Focused verification passed: **17/17** suggestion, destination-resolver, and AE API tests; TypeScript typecheck passed. The goal verifier's T9 now includes the new API route test.
- S19 now also passes as an end-to-end loopback PostgreSQL scenario in `aiApplyRoutingLocalDb.test.ts`: a synthetic aggregator proposal is accepted, the canonical Greenhouse URL is routed to a preparation-capable worker, and the worker's `final_review_ready` result leaves the ticket at Review with **zero submission attempts**. The new scenario ran successfully on the disposable database.
- The previously logged visible K1–K5 run on `DESKTOP-P6QQ682` remains valid for the unchanged worker code: headed Brave, tab status colors, exact-profile focus, preparation-only behavior, and zero final actions. The destination proposal itself was tested with synthetic local data and no employer portal was opened.

### Final goal verification — 2026-12-12

- The M1/M2 verifier passed **T1–T14** on TalentOS commit `c6ec467a653641100961313a56fba0b0f08661d1`. The full Vitest suite reported **2,684 passed / 46 optional skips**; the configured disposable PostgreSQL suites reported **133/133 passed across 29 suites with zero skips**. The detailed verifier log is `docs/ai-apply-agents/goal-runs/20261212T120115Z.txt` (local, gitignored).
- The new S19 loopback PostgreSQL scenario passed: accept a synthetic aggregator destination, retain source provenance, route to the supported ATS worker, and stop at Review with zero submission attempts.
- PR #168 CI is green on `c6ec467a`; worker PR #8 CI is green on `56a73dd07f2781df6bab51ea2d99b9e52ca76bec`.
- The visible `DESKTOP-P6QQ682` Brave scenarios K1–K5 remain verified as recorded above; no worker code changed after that headed run. The browser tests used local fixtures, and the exact-profile focus and preparation-only checks recorded zero page requests and zero final actions.
- No production writes, live model calls, real portal actions, password resets, or application submissions were performed. Authenticated dynamic aggregator pages and the bounded ATS-family counts remain later follow-up items.

### Candidate-question migration numbering — 2026-12-12

- The candidate-question send/reply migration is **183** (`183_ai_apply_candidate_question_loop.sql`); migration **182** (`182_automation_controls.sql`) is owned by release PR #169.
- Migration 183 is independent of `automation_controls`. This pre-merge M3 server checkout intentionally omits PR #169's migration file, so the loopback migration test applies migrations 173–181 plus 183. After merging the current `neon-cloudflare-migration` base, include 182 in the local migration sequence and rerun the full 173–183 test.
- Release guidance now covers migrations 163–183 in numeric order. No production migration was applied.
