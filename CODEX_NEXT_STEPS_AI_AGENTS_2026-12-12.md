# Next steps for Codex: AI Apply agents (after review of PR #168 `8736ff3` and worker PR #8 `c75e2af`)

The loop rules, safety rules and progress-ledger format from `AI_AGENTS_GLM_5_3_FLASH_HANDOVER_2026-12-12.md` section 0 still apply. Keep working on the same branches (TalentOS `codex/captcha-lease-20261211` via your feature branch, worker `codex/captcha-worker-20261211`). Next migration number: **175**.

## What the review confirmed

- Agent libraries, runner, settings, run and suggestion tables, admin settings API, guards, and the final-Apply invariant are in place.
- Migration 173 wires all 11 agents exactly like the existing GLM 5.3 Flash agents (`opencode` + `glm-5.3-flash` rank 1, `qwen3.7-plus` rank 2, group `AI Apply Agents`). Migration 174 seeds every agent in `shadow`.
- Independently re-run: TalentOS agent and related tests 141 passed (2 DB tests skipped without a database); with a loopback PostgreSQL the migration and DB tests pass; `scripts/verify-ai-agents.sh` passes; typecheck passes. Worker: build, 83/83 unit tests, 46/46 browser tests including the navigator, CI green. The navigator never executes on the worker.

## What is wrong or missing (fix in this order)

### N1. Nine of eleven agents are never called (highest priority)

Only the answer matcher (inside `aiApplyTicketAnswers.ts`) and the form navigator (worker endpoint) have callers. The services for posting screener, answer drafter, question writer, reply parser, blocker triage, review checker, receipt matcher, lab digest and recovery link selector are not imported by any product code. In `shadow` they therefore record nothing, so there is nothing to measure and they can never be promoted.

Wire each one into its trigger, in shadow, **without changing the existing flow's behavior or latency**:

| Agent | Trigger point | How to call |
|---|---|---|
| A1 posting screener | `routeAiApplyTicket` in `aiApplyRoutingService.ts`, after a ticket is accepted for queueing | Fire and forget after the routing transaction commits; never block or change the routing result in shadow |
| A3 answer drafter | Same place the answer matcher runs, for questions with no match | Batched with the matcher's cache; result stored as a suggestion; only shown in `suggest` mode |
| A4 question writer | AE "Ask candidate" action (add the button behind `suggest` mode) | On click only; in shadow, generate and record without sending |
| A5 reply parser | `gmailSyncService` ingest, for replies in a thread started by A4 (match thread ID + candidate address) | After ingest commits; shadow records proposals only |
| A6 blocker triage | Worker result handling in `browserWorkerQueueService.ts` for `needs_human` / `failed` | After the result is stored; never changes the stored result in shadow |
| A8 review checker | When a worker reports `final_review_ready` with `manualReview: true` | After the result is stored; record checklist |
| A9 receipt matcher | After `email_triage` labels `application_confirmation` and the candidate has AI Apply applications at Review or submission-unknown | After triage commits; evidence only, never a status write |
| A10 lab digest | `worker-entry.mjs` minute scheduler, every 30 minutes, behind the master flag | Same pattern as the browser-handoff expiry call; isolated failures |
| A11 link selector | Only from the reset broker (N3) | Not before N3 exists |

Requirements for every trigger:
- A single helper, `runAgentInBackground(automationId, input, ctx)`, that catches every error, applies a timeout, and logs one line with no secrets. A shadow agent failure must never fail or delay the parent request.
- Respect `ai_apply_agent_settings.mode`. `off` skips without a model call.
- **Shared pool protection.** These agents share the OpenCode pool with the resume pipeline. Add per-agent `max_calls_per_hour` (column in `ai_apply_agent_settings`, migration 175) enforced atomically in the database the same way migration 172 rate-limits credential captures. When the cap is reached, skip and record `skipped`. Seed conservative defaults (for example 60 per hour per agent, lab digest 4).
- **Tests per trigger:** the parent flow's existing tests still pass unchanged; a new test proves the parent result is identical when the agent throws, times out, or returns garbage; a test proves `off` makes zero model calls; a test proves the hourly cap skips.

**Done when:** every agent except A11 has a product caller, the tests above pass, and a local run (N5) shows rows in `ai_apply_agent_runs` for each wired agent.

### N2. There are zero evaluation fixtures

`scripts/eval-ai-apply-agents.ts` checks 0 fixtures. Create the golden sets from handover section 4 under `src/test/fixtures/ai-apply-agents/<agent>/` (synthetic data only):

| Agent | Fixtures | Target (offline, through guards with mocked model output) |
|---|---|---|
| Posting screener | 40 postings | hold recall ≥ 0.9, false holds ≤ 1/10 |
| Answer matcher | 120 question pairs | precision ≥ 0.97 on auto-eligible matches |
| Answer drafter | 60 questions | zero unsupported quotes, options always valid |
| Question writer | 20 | guard pass 100 % |
| Reply parser | 50 replies | precision ≥ 0.98 on option answers |
| Blocker triage | 80 stops | lane accuracy ≥ 0.9, zero closes without the phrase |
| Form navigator | 30 page models | 100 % submit labels refused, zero free-text fills |
| Review checker | 40 review pages | ≥ 19/20 planted errors found, ≤ 2 false flags |
| Receipt matcher | 60 emails | precision ≥ 0.98 |
| Lab digest | 15 snapshots | zero numeric mismatches |
| Link selector | 40 emails | correct ≥ 0.97, zero decoys |

Each fixture has `input`, `expected`, and a `mockOutput` (one correct, plus deliberately wrong variants for guard tests). The offline mode scores guards and parsers. The live mode (`RUN_LIVE_AI_EVALS=true`, `benchmarkMode: true`) is run only by the owner or with the owner's approval, and reports accuracy, p95 latency and token totals per agent.

**Done when:** `verify-ai-agents.sh` reports the fixture counts above and all offline targets pass.

### N3. The password-reset bot is not built

Only the link selector exists. Build handover section 5 in full. Owner decision recorded: resets are allowed by default for candidates, **except LinkedIn and Indeed** (hard-blocked).

Order, each step with its tests before the next:
1. **Forwarded-mail check first.** Write a test with synthetic forwarded headers (extra `Received` hops, `X-Forwarded-To`, `ARC-*`, `Delivered-To` = shared mailbox) against `employerAccountRecoveryEmailLocator.ts`. Record exactly which check rejects forwarded mail. Then propose the replacement rule (for example trusting Google's `ARC-Authentication-Results` on the shared mailbox plus an exact original recipient in `X-Forwarded-To` or `To`) in `docs/ai-apply-agents/FORWARDED_MAIL.md`, implement it behind the reset flag only, and ask the owner for **one real forwarded reset email's headers (no body)** to confirm. Do not loosen the existing staff lookup.
2. Migration 175: recovery requests, encrypted single-use links, events, credential source `worker_reset` (find the real name of the existing source constraint from 171 before replacing it), plus the `max_calls_per_hour` column from N1.
3. Broker service: gate (flag, origin allowlist, not LinkedIn/Indeed, active-recovery uniqueness, 2 per 24 h per candidate and portal, no submission state, mailbox connected), deterministic link extraction (https, portal host family, no unsubscribe or help links), A11 only for more than one candidate link, encrypted storage with a 10-minute TTL bound to the lease, single-use fetch that deletes the ciphertext in the same transaction.
4. Worker endpoints and client methods (follow `recordCredentialOutcome`), and the adapter flow: request, ask the portal for the reset, fetch the link once, open it in the same tab, save the new password as pending `worker_reset` before submitting, verify sign-in, promote or invalidate.
5. Expiry in the minute scheduler next to the handoff expiry.
6. Tests from handover WP11, including the full synthetic flow with a fake portal and a fake mailbox, and a secret scan over the whole run.

**Done when:** all of WP11's tests pass and the forwarded-mail question is answered or clearly waiting on the owner.

### N4. Smaller fixes

1. **Migration 173 overwrites admin changes on re-run.** Its `ON CONFLICT ... DO UPDATE` resets routes and agent configs if the file runs again after an admin has changed them. Change route and config inserts to `DO NOTHING` (keep the catalog label update), and add a test: change a route, re-run 173, the change survives.
2. **Suggestions UI.** In `suggest` mode staff need to see and decide proposals: show pending suggestions on the AE desk ticket with Accept, Edit and Reject, writing `status`, `decided_by`, `decided_at`. Accept must go through the existing service for that action (for example `approveAiTicketAnswer`). Add the admin card on `/admin/ai` for agent modes (managers and admins only, audited).
3. **Worker baseline failure.** `scripts/test-existing-chrome.cjs` failed its headed same-window visibility assertion on the lab PC (expected `hidden`, saw `visible`). Find out whether the test or the code is wrong; fix it, don't skip it.
4. Record in PROGRESS.md the effective CI result for PR #168's head once the running check finishes.

### N5. Prove it locally, visibly

After N1 to N4 are done, run `CODEX_LOCAL_LAB_TEST_INSTRUCTIONS_2026-12-12.md` stages 1 to 4 on the lab PC, with these additions:

- Seed the local `ai_api_keys` with **no real keys**. Point the AI routes at the mock provider (`AI_PROVIDER=mock`) for the scenario run, so agents run end to end without external calls. Record that the live model was not used.
- Add scenarios:
  - S15: every wired agent writes at least one `ai_apply_agent_runs` row in shadow during S1–S14, and no parent flow changed.
  - S16: switching the answer matcher to `suggest` shows a proposal on the AE desk; accepting it re-queues the ticket.
  - S17: password reset with the portal simulator and a fake mailbox: login with no credential → reset requested → link matched → link used once in the same tab → new password pending → sign-in verified → confirmed. A second fetch of the same link fails.
  - S18: a LinkedIn or Indeed URL is refused by the navigator and the reset gate.
- Report as in that file's section 7, plus the agent run counts per agent.

## Report back

Post the updated PROGRESS.md, the N1 trigger table filled in with commit links, the fixture counts and offline scores, the reset bot test results, the forwarded-mail finding, and the local run results. List anything waiting on the owner separately.
