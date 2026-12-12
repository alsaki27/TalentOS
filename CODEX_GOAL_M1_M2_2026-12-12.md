# One goal, one loop: finish AI Apply agents (M1) and prove them on the lab PC (M2)

For Codex. This is a single goal-based task. Do not report back until the goal check passes or only owner-blocked items remain. Everything you need is in this file and the files it names.

Read in this order: this file → `CODEX_FIXES_ROUND3_2026-12-12.md` (R1–R4 details) → `CODEX_FIXES_AFTER_N1_2026-12-12.md` (F1–F5) → `CODEX_NEXT_STEPS_AI_AGENTS_2026-12-12.md` (N2, N3) → `CODEX_AGENT_SYSTEM_V2_2026-12-12.md` (sections 2, 4.1, 4.4, 4.5) → `CODEX_LOCAL_LAB_TEST_INSTRUCTIONS_2026-12-12.md` (for M2). Safety rules from `AI_AGENTS_GLM_5_3_FLASH_HANDOVER_2026-12-12.md` section 0 apply throughout.

---

## 1. The goal

**M1 (code complete):** PR #168 and worker PR #8 contain all the work below, every check in `scripts/goal-check.sh` passes, and both PRs' GitHub CI runs are green.

**M2 (proven on the lab PC):** the local lab stack runs the listed scenarios visibly on the lab PC, `scripts/local-lab/m2-check.ps1` passes, and the evidence is recorded.

You are done only when M1 and M2 both pass, or every remaining failure is listed in `docs/ai-apply-agents/BLOCKERS.md` as needing the owner.

## 2. Decisions already made (do not ask again)

- No production deploy, no production writes, no production migrations. Production is read-only for the schema-only dump.
- Final Apply is never clicked. No agent or code path may reach submit, grant, attempt or receipt-write routes.
- Password resets and email verification by bot are allowed for all candidates, **except LinkedIn and Indeed** (hard-blocked).
- The forwarded-mail rule in `FORWARDED_MAIL.md` is approved, with the portal-binding fix in R2.
- All agents use `opencode` + `glm-5.3-flash` rank 1, `qwen3.7-plus` rank 2, group `AI Apply Agents`, mode `shadow` by default. No live model calls during tests or the lab run (`AI_PROVIDER=mock` for M2).
- CAPTCHA and SMS/authenticator MFA are never automated.

Ask the owner only for: a secret you cannot obtain, a physical action on the lab PC that SSH and interactive scheduled tasks cannot do, or a decision that is not covered above. Put the question in BLOCKERS.md and keep working on everything else.

## 3. Scope (all of it, in this order of priority)

| # | Work | Source |
|---|---|---|
| W1 | Event emission behind `AI_APPLY_TICKET_EVENTS_ENABLED` (default false) with table probe; core SQL unchanged when off; correct routing actor | F1 |
| W2 | Verify script runs every local-DB suite with zero skips when a loopback DB is configured | F2 |
| W3 | Forwarded reset mail bound to the ticket's portal via sender→portal-host mapping | R2 |
| W4 | Suggestion Accept performs the action for matcher (and drafter via the form); others record only | R3 |
| W5 | Remaining subscriptions: `ticket_routed` → screener; `agent_answer_matched` (unmatched) → drafter; `worker_result_stored` (final review) → review checker; `email_triaged` (confirmation) → receipt matcher; `candidate_question_requested` → question writer; `candidate_reply_ingested` → reply parser | F3 |
| W6 | Push the local-only branches (reset and suggestions work) | F4 |
| W7 | Release-order note in docs | F5 |
| W8 | ATS family counts for the last 90 days (read-only), in PROGRESS.md | R4 |
| W9 | Golden fixtures and offline eval targets for every agent | N2 |
| W10 | Reset bot complete: migration for recovery requests and single-use links plus `worker_reset` source; broker gate; deterministic link extraction; link selector only when >1 link; encrypted 10-minute single-use lease-bound links; worker endpoints and client; adapter flow; new password saved pending before submit; verified sign-in promotes or invalidates; expiry in the scheduler | N3, handover §5 |
| W11 | Account orchestrator (state machine) and email code reader | v2 §4.4, §4.5 |
| W12 | Destination resolver (aggregator → employer ATS), shadow, with fixtures | v2 §4.1 |
| W13 | M2 lab run | §6 below |

## 4. The goal check (build this first, then never weaken it)

Create `scripts/goal-check.sh` (TalentOS repo) and `scripts/goal-check-worker.sh` (worker repo). Each prints one line per check, `PASS` or `FAIL <reason>`, and exits non-zero if any check fails. It must be runnable from a clean checkout with only a loopback PostgreSQL URL in `AI_APPLY_TICKET_TEST_DB`.

### TalentOS checks

| ID | Check | How it is verified |
|---|---|---|
| T1 | Typecheck and lint pass | `npm run typecheck`, `npm run lint` exit 0 |
| T2 | Full test suite passes | `npx vitest run` exit 0 |
| T3 | Local-DB suites run with zero skips | Run `browserHandoffLocalDb`, `browserWorkerSubmission`, `aiApplyRoutingLocalDb`, `aiApplyTicketAnswersLocalDb`, `browserWorkerCredentialLocalDb` and every `src/test/ai-apply-agents/*.localDb.test.ts` with `--reporter=json --outputFile`; parse the JSON; fail if any test is skipped or failed |
| T4 | Event flag protects core writes | A test proving the routing and worker-result SQL with the flag off equals the pre-N1 text, and a local-DB test proving both writes succeed with the flag on and the event tables absent |
| T5 | Every agent is wired | A test that statically scans product code (not tests) and fails if any agent ID other than `ai_apply_lab_digest` and `account_recovery_link_selector` lacks an outbox subscription or direct product caller, and that `subscriptions.ts` contains every W5 pair |
| T6 | Fixtures and offline eval | `scripts/eval-ai-apply-agents.ts` exits 0, reports at least the fixture counts in N2 per agent, and meets each offline target |
| T7 | Reset bot | The WP11 test list exists and passes, including: single-use link (second fetch fails), TTL expiry, lease binding, ciphertext deleted after use, new password saved pending before submit, verified sign-in promotes, rejection invalidates, LinkedIn/Indeed refused, 2-per-24h cap, secret scan over a full synthetic run |
| T8 | Forwarded mail portal binding | Tests: mismatched sender/portal rejected, mapped pair accepted, unmapped allowlisted sender rejected, direct mail unchanged |
| T9 | Suggestion Accept | Accepting a matcher suggestion creates the approved fact and re-queues; second accept is a no-op; unassigned AE gets 403 (local-DB test) |
| T10 | Final-Apply invariant and secret scan | `finalApplyInvariant` passes; `scripts/secret-scan-ai-agents.sh` passes |
| T11 | Scheduler fixture | `node scripts/test-scheduled-logging-cron.mjs` passes, including the outbox and recovery-expiry calls |
| T12 | Migrations | Every new migration applied twice on a schema built from 163 onward; second run is a no-op (test) |
| T13 | CI green | `gh api repos/alsaki27/TalentOS/commits/<head>/check-runs` shows every check `success` for the pushed head |
| T14 | Docs | PROGRESS.md contains the goal-check output for the final head and the W8 counts; BLOCKERS.md exists (may be empty) |

### Worker checks

| ID | Check |
|---|---|
| K1 | `npm run build` and `npm test -- --runInBand` pass |
| K2 | Every `scripts/test-*.cjs` touched or added since PR #8 base passes with `node --test` (list them explicitly in the script) |
| K3 | Reset flow synthetic test (fake portal + fake mailbox) passes end to end |
| K4 | Navigator and account flows never click a submit-like control (existing denylist tests plus the reset flow) |
| K5 | `scripts/test-existing-chrome.cjs` passes (fix the visibility assertion properly, do not skip it) |
| K6 | CI green on PR #8's pushed head |

## 5. The loop

```
0. Build goal-check scripts (T*/K* checks may fail at first; that is expected).
1. Run both goal checks. Save the output to docs/ai-apply-agents/goal-runs/<timestamp>.txt.
2. Pick the highest-priority failing check (order: T1–T4, T10, T12, then the rest).
3. Fix it with the smallest correct change and a test. Commit: "goal: <check id> <summary>".
4. Rerun that check, then the full goal checks.
5. Repeat until every check passes.
```

Rules:
- **Never** weaken, delete or skip a check or a test to get a pass. If a check itself is wrong, fix it in a separate commit titled "goal-check: fix <id>" with the reason in PROGRESS.md.
- **Attempt limit:** if the same check still fails after 5 fix attempts, write it in BLOCKERS.md (check ID, error, attempts, hypothesis, what the owner must decide) and continue with the other checks.
- **No partial reports.** Do not stop to summarize progress until §7 applies.
- Push after every 3 commits or at least every 30 minutes, so CI runs early.
- When CI fails, read the job log (`gh api .../actions/jobs/<id>/logs`) and treat it as a failing check.

### Parallel agents (you may run up to 4)

Split by file ownership to avoid conflicts; one **integrator** (you) owns `goal-check` scripts, merges, runs the full checks and pushes.

| Agent | Owns | Work |
|---|---|---|
| Integrator | goal-check scripts, PROGRESS.md, BLOCKERS.md, merges | W1, W2, W6, W7, T13/K6 |
| Agent B | `src/server/services/accountRecovery/**`, recovery migration, worker recovery files | W3, W10, W11 |
| Agent C | `src/lib/ai/ai-apply-agents/**` handlers, `subscriptions.ts`, fixtures, eval script | W5, W9, W12 |
| Agent D | AE desk and suggestion files, W8 query | W4, W8 |

Each agent runs the relevant subset of checks before handing work to the integrator. The integrator runs the full goal checks after every merge.

## 6. M2: the lab PC run (after M1 passes)

Follow `CODEX_LOCAL_LAB_TEST_INSTRUCTIONS_2026-12-12.md` stages 1–4 on the lab PC over SSH, using interactive scheduled tasks for anything visible, with `AI_PROVIDER=mock`, `AI_APPLY_TICKET_EVENTS_ENABLED=true` and `AI_APPLY_AGENTS_ENABLED=true` on the local stack only.

Scenarios required: S1–S14 from that file, plus:
- S15 every wired agent writes at least one `ai_apply_agent_runs` row in shadow, and no parent flow changed;
- S16 matcher in `suggest`: AE accepts on the desk, fact is created, ticket re-queues;
- S17 reset with the portal simulator and fake mailbox (forwarded-style headers), single-use link, pending password, verified sign-in;
- S18 LinkedIn/Indeed refused by navigator, reset gate and destination resolver;
- S19 aggregator link → destination resolver proposal → accepted → Review;
- S21 email verification by code → code used once → account active.

Write `scripts/local-lab/m2-check.ps1` that reads the local database and simulator logs and prints PASS/FAIL per scenario (for example: rows in `ai_apply_agent_runs` per agent, vault states, zero submit requests in simulator logs, ticket outcomes). M2 passes when every scenario is PASS. Same loop and attempt limits as §5.

## 7. Final report (only once)

When M1 and M2 pass, or only BLOCKERS.md items remain, post once:

1. Final goal-check output for both repos and `m2-check.ps1` output.
2. PR #168 and #8 head SHAs with their CI results.
3. A table of W1–W13: done / blocked, with commit links.
4. BLOCKERS.md contents, each with the exact owner decision needed.
5. Confirmations: no production writes, no live model calls, no submit or apply request anywhere, no secrets in logs or commits, all lab browsers ran in the interactive session.
