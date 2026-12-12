# Goal M3: make the evidence real, finish the loops, run the full local stack

For Codex. Same single-goal loop, rules and report format as `CODEX_GOAL_M1_M2_2026-12-12.md` (sections 2, 5 and 7 apply unchanged). Extend the existing `scripts/goal-check.sh` and `scripts/goal-check-worker.sh`; never weaken an existing check.

## Review of PR #168 `b608c99` and worker PR #8 `56a73dd`

Independently confirmed: both CIs green; typecheck passes; with a loopback PostgreSQL, the 15 DB-bound files plus the agent suite passed **313 tests** (2 skipped in this environment). Migrations 173–181, the event flag with fail-open, portal-bound forwarded mail, Accept actions, the recovery endpoints, and the destination acceptance flow are in place.

Three claims in the final report do not hold:

1. **The golden sets are filler.** The answer-matcher set is 120 copies of one question ("Are you authorized to work in the United States 001?" … "120?"), each identical to its fact, all expected `matched: true`. There are no paraphrases, no look-alikes, no no-match cases. The posting-screener set has 2 distinct templates. The other sets follow the same numbered pattern. "585/585 passed" therefore says nothing about agent behavior.
2. **M2 was not run as specified.** There is no `scripts/local-lab/m2-check.ps1` and no local-lab scripts. What ran on the lab PC was the worker's headed test suites (K1–K5). The full local stack (local TalentOS server, local database, portal simulator, AE desk, scenarios S1–S18 and S21) was never started. S19 ran only as a database test.
3. **PROGRESS.md contradicts itself.** Earlier sections still say "M2 has not started" and "zero golden examples" next to later sections saying both are complete.

Your own report also lists: candidate-question email sending, the AE thread-binding UI, and learning from accepted parsed replies are incomplete; W8 counts are blocked on data access.

## Scope

| # | Work |
|---|---|
| X1 | Real golden sets for every agent (section 1) and a fixture-quality check |
| X2 | The full local stack run, scenarios S1–S21, with `m2-check.ps1` (section 2) |
| X3 | Candidate question loop complete: send through the existing outbound email path in `suggest`/`auto` only after AE action; AE UI to bind or confirm the thread; accepting a parsed reply creates the approved fact through `approveAiTicketAnswer` and re-queues the ticket |
| X4 | One honest, current PROGRESS.md: replace contradictory sections with a single "Current status" table (item, state, evidence link, last verified commit) and move history to `PROGRESS_HISTORY.md` |
| X5 | W8 stays blocked until the owner answers (the owner is being asked now). If the owner authorizes a bounded read-only production aggregate, run only: job apply/source URL host → ATS family → ticket counts for the last 90 days, no candidate identifiers, and record the result |

## 1. Real golden sets (X1)

Rewrite every `src/test/fixtures/ai-apply-agents/<agent>/golden.json`. Each case keeps `input`, `expected`, `mockOutput` (correct) and at least one wrong `mockOutput` variant, plus a `category` field and a one-line `why`.

Minimum per agent:

| Agent | Cases | Required categories (minimum count each) |
|---|---|---|
| Answer matcher | 120 | exact (10), paraphrase (50), look-alike with different meaning (30), no match (20), personal question vs global answer (10) |
| Answer drafter | 60 | sourced from facts (15), from résumé (15), from submission history (10), personal → needs candidate (15), options-only (5) |
| Posting screener | 40 | closed (8), references (8), sponsorship conflict (6), location conflict (6), clearance (4), clean (8) |
| Blocker triage | 80 | each lane at least 10; CAPTCHA/MFA always browser help (10); close without phrase must be rejected (10) |
| Review checker | 40 | 20 clean, 20 with exactly one planted error of 10 different kinds |
| Receipt matcher | 60 | correct match (20), same company different role (15), different company (10), ambiguous (10), spoofed sender domain (5) |
| Reply parser | 50 | clear (15), partial (10), ambiguous (10), off-topic (10), contains a secret that must be withheld (5) |
| Question writer | 20 | single question, multiple, with options, sensitive question refused |
| Form navigator | 30 | Workday-like, iCIMS-like, Paycom-like, custom; each with submit-like decoys |
| Link selector | 40 | single link, 2–6 links, decoys (help, unsubscribe, look-alike domain), expired |
| Destination resolver | 30 | each known aggregator pattern, redirect chains, decoys, LinkedIn/Indeed refusal |
| Lab digest | 15 | varied counts, including zero and spikes |

Write realistic text: varied wording, real-world question phrasings, real portal button labels. No numbered copies.

Add check **T15 fixture quality** to `goal-check.sh`:
- per agent, at least the case count and every category minimum above;
- no two cases share the same input after removing digits and whitespace;
- at least 25 % of cases per agent have a negative expected outcome (no match, hold, reject, refuse);
- the evaluator prints accuracy per category and fails below the targets in the handover.

## 2. Full local stack run (X2)

Follow `CODEX_LOCAL_LAB_TEST_INSTRUCTIONS_2026-12-12.md` **Stage 4** exactly, on `DESKTOP-P6QQ682` over SSH:
- local PostgreSQL with the production **schema-only** dump plus migrations 163–181;
- the synthetic seed script `scripts/local-lab/seed-local-lab.ts`;
- the local TalentOS server from PR #168's head, started visibly, with `AI_PROVIDER=mock`, `AI_APPLY_TICKET_EVENTS_ENABLED=true`, `AI_APPLY_AGENTS_ENABLED=true`, the local cron secret, and a local scheduler loop calling the outbox dispatcher and expiry routes every minute;
- the worker against `http://127.0.0.1:3000` with the loopback-only portal simulator and a fake mailbox that produces forwarded-style headers;
- three disposable Brave profiles with the tab-status and Credential Assist extensions, visible;
- the AE desk open in its own visible window.

Run S1–S21 (S20 may be skipped only if the forecaster is not built; say so). Build `scripts/local-lab/m2-check.ps1` that reads the local database and simulator logs and prints PASS/FAIL per scenario, including: rows in `ai_apply_agent_runs` per wired agent; vault states per scenario; outbox rows `done`; zero submit or apply requests in simulator logs; ticket outcomes.

Add check **T16** to `goal-check.sh`: `m2-check.ps1` output file for the current head exists in `docs/ai-apply-agents/goal-runs/` and shows every scenario PASS.

## 3. Done when

- `goal-check.sh` passes T1–T16 on the pushed head; `goal-check-worker.sh` passes K1–K6.
- Both PR CIs are green on the pushed heads.
- PROGRESS.md has one current-status table with evidence for X1–X5.
- The final report follows section 7 of the M1/M2 file, and states plainly anything not done.
