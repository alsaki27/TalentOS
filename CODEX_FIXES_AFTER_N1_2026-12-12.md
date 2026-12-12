# Fixes after the N1 outbox push (PR #168 at `50f18bc`)

For Codex. Do F1 and F2 before anything else; F1 is a production-breaking defect. Loop and safety rules from the handover still apply.

## What the review confirmed

- The outbox design matches `CODEX_AGENT_SYSTEM_V2_2026-12-12.md` section 2: an append-only timeline, an outbox with a unique `(event_id, automation_id)`, a lease-based dispatcher, retries, per-agent hourly caps (migration 176), the scheduler call isolated by `Promise.allSettled`, and dispatch off unless `AI_APPLY_AGENTS_ENABLED=true`.
- Independently re-run with a loopback PostgreSQL: 200 tests passed, typecheck passed, cron fixture passed.

## F1. Blocker: core AI Apply writes now fail without the new tables

`recordBrowserQueueResult` (worker results) and `routeAiApplyTicket` (routing) now always append `INSERT INTO ai_apply_ticket_events` / `ai_apply_outbox` CTEs and join `ai_apply_agent_settings`. Nothing gates this. If the web app is deployed before migrations 173–176, or a migration is missing, every worker result and every routing call fails.

Evidence: with `RUN_LOCAL_HANDOFF_DB_TESTS=true` and a loopback database, `src/test/services/browserHandoffLocalDb.test.ts` **fails** on `50f18bc` with `relation "ai_apply_ticket_events" does not exist`, and **passes** on the previous head `8736ff3`. Your verification skipped it because that variable was not set. **GitHub CI on `50f18bc` also fails** in the step "Test browser submission lifecycle on PostgreSQL" with the same error (`relation "ai_apply_ticket_events" does not exist`, many times). Your report said the check was pending; it has since failed.

Fix:
1. Add `AI_APPLY_TICKET_EVENTS_ENABLED` (default **false**). When false, the routing and result SQL must be byte-for-byte what it was before N1 (no event CTEs appended, no extra parameters).
2. When true, check once per process that `ai_apply_ticket_events`, `ai_apply_outbox` and `ai_apply_agent_settings` exist (`to_regclass`), cache the result for a few minutes, and if any is missing: log one error line, emit nothing, and keep the core write working.
3. The event insert must never be able to fail the core write for data reasons: keep the payload sanitizer, and make the event CTE tolerate an empty source (it already does) and an unknown agent (no outbox row).
4. Record the routing actor correctly: `ae` only when a staff user triggered it; `system` for recovery and automatic requeue paths.

Tests:
- `browserHandoffLocalDb.test.ts` passes unchanged with the flag off and the new tables absent.
- New local-DB test: with the flag on and migrations 173–176 applied, one worker result writes exactly one event and the subscribed outbox rows; with the flag on and the tables absent, the worker result still succeeds and no event is written.
- Same pair of tests for `routeAiApplyTicket` (extend `aiApplyRoutingLocalDb.test.ts`).
- A unit test that the SQL text with the flag off equals the pre-N1 text (snapshot of the statement).

## F2. Verification must not silently skip database tests

`scripts/verify-ai-agents.sh` does not set `RUN_LOCAL_HANDOFF_DB_TESTS` or the `AI_APPLY_TEST_PG_*` variables, so local-DB suites skip and the script still passes. That is how F1 got through.

Fix:
1. When `AI_APPLY_TICKET_TEST_DB` is set to a loopback URL, the script also sets `RUN_LOCAL_HANDOFF_DB_TESTS=true` and the `AI_APPLY_TEST_PG_*` variables, and runs these suites in addition to `src/test/ai-apply-agents`: `aiApplyRoutingLocalDb`, `browserWorkerSubmission`, `browserHandoffLocalDb`, `aiApplyTicketAnswersLocalDb`, `browserWorkerCredentialLocalDb`.
2. The script fails if any of those suites reports skipped tests while a database is configured.
3. Record in PROGRESS.md the full command and the skip count (must be 0).

## F3. Finish the subscriptions

Only `worker_result_stored → answer matcher, blocker triage` is subscribed. Add handlers and subscriptions (shadow), each with dispatcher tests:

| Event (emit it where noted) | Agents |
|---|---|
| `ticket_routed` (already emitted) | posting screener |
| `agent_answer_matched` with any unmatched question (emit from the matcher handler) | answer drafter |
| `worker_result_stored` where `manualReview` and reason `final_review_ready` (filter in the handler) | review checker |
| `email_triaged` with category `application_confirmation` (emit in `gmailSyncService` after triage commits, behind the same flag) | receipt matcher |
| `candidate_question_requested` (AE action) | question writer |
| `candidate_reply_ingested` (thread started by the writer) | reply parser |

The lab digest stays on the scheduler, not the outbox. The link selector stays internal to the reset broker.

## F4. Push the local work that is not on any branch

The forwarded-mail recovery work and the AE suggestion-desk edits exist only locally. Push them to `codex/ai-agents-reset-20261212` and `codex/ai-agents-suggestions-20261212` (based on PR #168's head) so they are reviewable and cannot be lost. Record their state in PROGRESS.md.

## F5. Release order note

Add to `docs/AUTOAPPLY_PR_HANDOFF.md` and PROGRESS.md: apply migrations 163–176 in order before deploying this web build; keep `AI_APPLY_TICKET_EVENTS_ENABLED` and `AI_APPLY_AGENTS_ENABLED` false until the migrations are verified, then turn on events first, dispatcher second.

## Then continue

N2 (fixtures), N3 (reset bot, forwarded-mail check first), N4 (smaller fixes), v2 section 4.4/4.5 with N3, the destination resolver, and the local lab run, as already instructed.
