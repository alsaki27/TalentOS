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
| A4 question writer / A5 reply parser | Done | Synthetic question/reply handling only; no Gmail read/send integration and no automatic fact approval. |
| A6 blocker triage | Done | Classifies a stop and suggests a lane; does not close, retry, or resume a ticket. |
| A7 form navigator | Done, shadow only | Lease-bound, redacted page model and guarded proposal. Server rejects LinkedIn/Indeed hosts, including country domains and subdomains. Worker never executes a proposal, including if the server says `auto`. |
| A8 pre-Apply review checker | Done | Display-only discrepancy checks; no route to final Apply. |
| A9 receipt matcher | Done | Evidence-only and bound to the selected application/company/portal; never changes application status. |
| A10 lab digest | Done | Bounded workstation identifiers and aggregate counters only; deterministic AE-attention ordering, no live lab feed. |
| A11 recovery link selector | Partial, non-executable | Suggests an opaque key among deterministic HTTPS/allowlisted/single-use/expiry-filtered links. LinkedIn/Indeed are hard-blocked. No Gmail fetch, redemption, password change, vault write, or verified sign-in. A one-use 10-minute redemption gate must be built before any reset execution. |

### Verification on feature branches

- TalentOS: `bash scripts/verify-ai-agents.sh` passed with a Windows Node shim and the loopback-only `AI_APPLY_TICKET_TEST_DB`. Typecheck passed; lint exited 0 with existing repository warnings; 22 test files / 123 tests passed; scheduled-cron fixture passed; secret scan passed. Migrations 173 and 174 were applied twice in a disposable loopback schema and verified to seed eleven shadow agents and twenty-two routes.
- Worker: `npm run build` passed; Jest passed 83/83; synthetic form-navigator tests passed 8/8. GitHub Actions run `48950211946` passed after CI was updated to install Chromium and execute the navigator tests. The tests confirm zero page mutations and no submit/final-Apply action, even when the server response says `auto`. The worker validator mirrors the server’s fill-fact role/state, select-control, sensitive resume-control, and submit-like-control checks.
- Cross-review found no final-Apply path. The worker remains shadow-only; any later execution enablement still needs a separately reviewed implementation and lab validation.
- Offline evaluation currently has zero fixtures. The parser/guard behavior is covered by unit tests, but there is not yet a scored golden-set evaluation for model quality. No provider was called.

### Branch and rollout state

- TalentOS: `codex/ai-agents-glm-20261212`, based on PR #168; implementation commit `3625d48b` was fast-forwarded to PR #168's `codex/captcha-lease-20261211` head.
- Worker: `codex/ai-agents-worker-20261212`, based on worker PR #8; navigator and CI commits through `c75e2af` were fast-forwarded to PR #8's `codex/captcha-worker-20261211` head.
- Both existing PRs now contain these commits. They are not merged or deployed. Production still needs migrations 173/174, web deployment, and worker installation in that order. The real forwarded-mail test, lab-PC focus check, real-portal pilot, and end-to-end reset execution remain outstanding.

## V2 N1 — durable ticket orchestration — 2026-12-12

Source instruction: [`CODEX_AGENT_SYSTEM_V2_2026-12-12.md`](CODEX_AGENT_SYSTEM_V2_2026-12-12.md), supplied on `claude/affectionate-bardeen-w8mtny` at `bc0a9386`. It is copied into this repository so the active PR and later work use the same design.

### Connected workflow shipped in code

- Migrations 175 and 176 add append-only `ai_apply_ticket_events`, retryable `ai_apply_outbox`, and configurable per-agent hourly caps (60 default; 4 for the lab digest); an event/agent pair is unique.
- `emitTicketEvent` and its transition-CTE companion write the event and eligible outbox rows in the same transaction as the parent state change. Event payloads are allowlisted, redacted and bounded. `off` agents get no outbox row.
- Product transitions now emit `review_ready` only when the review handoff actually succeeds, and `worker_result_stored` only for accepted AI Apply worker results. Invalid/replayed results do not create duplicate events.
- `subscriptions.ts` currently subscribes only two complete input contracts: `worker_result_stored` → answer matcher and blocker triage. Other agents/events are intentionally not subscribed until their inputs are ready.
- The minute dispatcher is awaited from `worker-entry.mjs` and uses a CRON_SECRET-protected route. It claims with `FOR UPDATE SKIP LOCKED` and a transaction advisory lock; handler work is bounded to four concurrent calls, at most two per agent. Limits are 12 claims per minute and per-agent hourly caps from settings. Failures back off 1, 5 and 30 minutes, then become terminal after the fourth failed execution (initial attempt plus three retries). Expired leases are recovered.
- `buildTicketContext(applicationId, needs[])` centralizes requested facts, active global answers, bounded job excerpt/URL, portal knowledge, recent events and non-secret account state. URLs drop query strings/fragments; passwords and credential secrets are excluded. Cache is short-lived and explicitly invalidatable.
- Dispatcher completion appends an agent-result event and marks its outbox row done in the same transaction. Handler failures do not alter ticket state and leave a durable retry/failure result.

### N1 verification

- Verification components run separately with loopback-only `AI_APPLY_TICKET_TEST_DB`: typecheck passed, lint exited 0 with existing repository warnings, 28 test files / 196 tests passed, cron fixture passed, secret scan passed. The Bash wrapper could not find Node on the Bash PATH, so its component checks were run directly. Offline model-quality evaluation still has 0 golden fixtures; no provider was called.
- Loopback PostgreSQL tests passed for migration idempotence/seeding, event rollback, off-mode subscription suppression, event/outbox deduplication and append-only enforcement.
- `src/test/services/aiApplyRoutingLocalDb.test.ts` passed 55/55 against the disposable loopback PostgreSQL after adding event assertions for accepted review handoffs and accepted/replayed/stale worker results.
- Scheduler fixture passed with the minute dispatcher invocation and failure isolation.
- Still not tested: production migration, real Cloudflare request scheduling, live AI calls, actual candidate mail, a lab PC or a real portal.

### Not part of N1 yet

- Pre-PC answer matching requires question forecasting or another safe source of predicted questions.
- Destination resolver, questionnaire, account orchestrator/code reader, portal memory/plan replay, confirmation observer, Apply board, curator, ops supervisor, quality auditor and metrics remain later phases from the V2 order.
- Recovery link selection remains non-executable until one-use 10-minute redemption, vault writes and verified sign-in exist. LinkedIn/Indeed stay excluded.

### Rollout

Apply migrations 175 and 176 before deploying the web code and worker scheduler. Nothing has been merged or deployed. N1 changes are being added to TalentOS PR #168; worker PR #8 is separate because it is a separate repository.
