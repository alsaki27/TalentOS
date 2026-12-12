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
- N1 is on PR #168. Separate forwarded-mail and suggestion-desk edits remain only in the local worktree and are not part of this N1 change. Worker PR #8 was not changed in this turn. Both PRs remain unmerged and undeployed. Production rollout must apply migrations 173–176 before web deployment and worker installation. A real reset flow, lab-PC focus check, and real-portal pilot remain outstanding.

## V2 N1 — durable ticket orchestration — 2026-12-12

Source instruction: [`CODEX_AGENT_SYSTEM_V2_2026-12-12.md`](CODEX_AGENT_SYSTEM_V2_2026-12-12.md), supplied on `claude/affectionate-bardeen-w8mtny` at `bc0a9386`. The spec is copied here for the active PR.

### Connected workflow

- Migrations 175 and 176 add append-only `ai_apply_ticket_events`, retryable `ai_apply_outbox`, and configurable per-agent hourly caps (60 by default; 4 for the lab digest).
- State changes write their timeline event and eligible outbox rows in the same SQL transaction. Events include successful review handoffs, ticket routing, and accepted worker results. Replays and rejected worker results do not create duplicate events.
- Only complete dispatcher contracts are subscribed today: `worker_result_stored` queues the answer matcher and blocker triage. `ticket_routed` is recorded on the timeline, but no agent is queued until its handler exists. The answer drafter and posting screener are not yet wired to the dispatcher.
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

Migrations 175 and 176 must be applied before deploying the web code and worker scheduler. PR #168 is open and unmerged on `codex/captcha-lease-20261211`. Worker PR #8 remains separate. No deployment has occurred.

## Follow-up: forwarded reset mail and AE suggestion review — 2026-12-12

- The owner approved a fail-closed rule after a metadata-only review of ten forwarded reset messages. Findings and the exact checks are recorded in [`FORWARDED_MAIL.md`](FORWARDED_MAIL.md); no body, reset link, code, or attachment was read or retained.
- `employerAccountRecoveryEmailLocator` now accepts forwarded messages only when candidate `To`, the configured shared mailbox's `X-Forwarded-To`, the two exact `Delivered-To` addresses, the exact sender allowlist/authentication-domain pair, Gmail's ARC pass, complete Google ARC structure, original-sender ARC authentication, and final Gmail DKIM/DMARC authentication all match. It continues to enforce the ticket-bound identity, time window, unique-message requirement, and metadata-only Gmail reads. Every mismatch abstains for AE review.
- A shared Gmail account may be used only when it is the configured active shared account. The candidate's approved portal login email remains bound to the ticket and message.
- The AE desk now lists proposed agent suggestions for assigned tickets (managers/admins may review all) and supports accept, edit, or reject with audit records. These buttons only record a review decision; they do not apply a suggestion, change candidate facts, fill forms, or submit an application.
- Verification: the full Vitest suite passed **2,476 tests across 297 files** (163 skipped); after the final atomic assignment-guard change, the affected focused suites passed **26/26** and typecheck passed. Lint exited 0 with existing repository warnings; the cron fixture, secret scan, and `git diff --check` passed. The full suite ran immediately before that final small SQL guard change. No local database was available for a DB-backed test of the suggestion-decision update.
- No password reset was executed, no message body or link was accessed, and no production database or live portal was changed.
- These changes are local pending verification and push. Reset-link redemption, password-vault write, and verified sign-in are still not implemented; forwarded-email discovery alone is not an autonomous reset flow.
