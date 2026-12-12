# AI Apply M3 — Current status

Last updated: 2026-12-12. M3 draft [PR #173](https://github.com/alsaki27/TalentOS/pull/173) is open from `codex/m3-ai-apply-20261212` against `neon-cloudflare-migration`. CI passed on exact head `be857a97` (run `49040433845`); its OpenNext build used a loopback synthetic PostgreSQL fixture, not the production database. Release PR #169 merged to that base at `2026-12-12T21:48:26Z`; migration 182 remains owned by release. The M3 branch includes current base `6c08e9b9` by merge, without rebasing. M3 plans: [`CODEX_MASTER_PLAN_2026-12-12.md`](https://github.com/alsaki27/TalentOS/blob/claude/affectionate-bardeen-w8mtny/CODEX_MASTER_PLAN_2026-12-12.md) and [`CODEX_GOAL_M3_2026-12-12.md`](https://github.com/alsaki27/TalentOS/blob/claude/affectionate-bardeen-w8mtny/CODEX_GOAL_M3_2026-12-12.md), source commit `46a2e13c`.

| Item | State | Evidence | Last verified commit |
|---|---|---|---|
| M1 code and checks | Verified | Prior T1–T14 goal run and PR #168 CI passed; see [history](PROGRESS_HISTORY.md) | `b608c99e` |
| M2 visible headed worker checks K1–K5 | Verified, partial M2 only | Prior Brave run on `DESKTOP-P6QQ682`; see history. This did not prove the full local stack. | `56a73dd0` |
| X1 / T15 realistic golden sets | Verified | Independent verifier signed off the sensitive-data, semantic, output-contract, exact-count, and seeded review gates; 585 synthetic fixtures across 12 agents, no live AI calls | `e83f87a6` |
| X2 / S1–S21 local stack and T16 | Not complete | Independent T16 evidence checker is built and now rejects uncommitted code; no full S1–S21 visible run or matching-head lab evidence yet | local M3 branch |
| X3 candidate question / reply loop | Implemented and server-tested | Disposable loopback PostgreSQL tests cover binding, idempotent triage, mock reply parsing, AE approval, candidate-attested provenance, and one requeue; broader server suite 243 tests across 47 files, zero skips | `e83f87a6` |
| X4 status/history cleanup | Updated; verifier review pending | This status table replaces the contradictory historical report; prior text preserved in [PROGRESS_HISTORY.md](PROGRESS_HISTORY.md) | local M3 branch |
| W8 authorized 90-day counts | Query retained; one-row reconciliation discrepancy unresolved | [W8 evidence](W8_ATS_COUNTS_2026-12-12.md); read-only, aggregate-only; no second production aggregate | `b608c99e` |
| HiringCafe destination sample | Completed; all 200 unresolved | Seeded sample from 2,487 active HiringCafe-linked job rows. It is not the exact 90-day ticket join; resolver identified no ATS families. | `e83f87a6` |
| M4 family shortlist | Not final | Workday (50) and UKG (26) remain provisional. HiringCafe sample was 100% unresolved, so the aggregator's destination mix is still unknown. | local M3 branch |
| T15 / server checks | Verified | Fixture-quality and evaluator-output checks pass for 585 cases; typecheck passes; lint passes with existing repository warnings; secret scan passes. Post-base full Vitest: 2,743 passed / 303 skipped with database URL variables cleared (no remote DB; DB-only suites skip). Twelve targeted loopback DB suites pass 200/200 with zero skips, including migrations 173–183 and the candidate-reply loop. | local M3 integration worktree; earlier verifier record `e83f87a6` |
| Worker PR #9 checks | CI and focused checks verified; lab gates remain | Draft PR #9 at `4ee766720eef03967b52887337ca65c6f9ece1ee`; `build-and-test` CI passed. Worker K2 visible profile/Brave checks remain for the lab-PC owner. | worker `4ee76672` |
| K6 worker CI gate | Passed | GitHub check-runs for the exact pushed PR #9 HEAD: one check, `build-and-test`, completed successfully. | worker `4ee76672` |
| Release / PR routing | Draft PR open; CI passed | PR #173 targets `neon-cloudflare-migration`, includes the current base by merge, and does not rebase or force-push. CI run `49040433845` passed at exact head `be857a97`; `AI_APPLY_M3_PR_NUMBER=173` selects it for T13. | branch `be857a97`; base `6c08e9b9` |

## Goal-loop checkpoint

M3 server fixtures and the candidate-question/reply loop have independent signoff and server-side verification. T15 passes; the T16 checker is built and its dirty-code guard was verified, but matching-head S1–S21 lab evidence is absent. Worker PR #9 is open as a draft with green `build-and-test` CI (K6); its visible profile/Brave checks remain. PR #169 and current `neon-cloudflare-migration` base are merged locally; twelve targeted loopback DB suites pass 200/200 with zero skips, including migrations 173–183. M3 draft PR #173 has green web CI at head `be857a97` (run `49040433845`), using a loopback synthetic database in the OpenNext build. No M3 completion is claimed.

### Migration and branch integration

The candidate-question loop migration is **183** (`183_ai_apply_candidate_question_loop.sql`). Migration **182** belongs to release PR #169 (`182_automation_controls.sql`); the M3 migration itself remains numbered 183. The loopback migration test applies the complete sequence 173–183, including release migration 182 before the M3 migration. PR #169 merged to `neon-cloudflare-migration` at `2026-12-12T21:48:26Z`; current base `6c08e9b9` is merged locally without rebasing. M3 draft PR #173 is open from the new base-inclusive branch. Do not force-push, and do not push M3 changes to PR #169's branch.

## W8 90-day ATS-family counts:

The authorized aggregate ran at `2026-12-12 19:12 UTC` against the `talentos` database using the local TLS URL. Schema inspection confirmed `applications.created_at`, `applications.job_id`, both application stage columns, and `jobs.apply_url`/`jobs.source_url`. `jobs.url` does not exist, so the query used only `apply_url` then `source_url`. The query reported **11,102** joined application tickets, but the family rows in the retained aggregate document sum to **11,103**. The exact row to correct is not available from retained evidence, so this discrepancy remains unresolved. The output contains only portal-family and hostname counts; no candidate names, emails, or job titles were selected. No second production aggregate was run.

### HiringCafe sample

Used only `public.jobs` fields `id`, `apply_url`, and `source_url`: preferred `apply_url`, deduplicated 2,487 active effective HiringCafe URLs, stripped query strings/fragments, then selected 200 without replacement with seeded Fisher–Yates shuffle seed `20261212`. The sample had 199 `/job/{one-segment}` paths and one root path; no raw paths were retained. This is an active-job sample, not an exact sample of the 1,424 rows from the 90-day application-ticket join; the connected read-only interface cannot perform that join, and no arbitrary SQL or second production count was used. No candidate fields were read. The deterministic resolver made bounded HTTPS GET requests (no browser or model calls) for all 200: **0 resolved, 0 ambiguous, 200 unresolved (100%)**, all with `method: none`. The resolver converts transport failures to `unresolved`, so the run did not distinguish transport failures from pages with no extractable destination. No ATS family mix was identified; Workday and UKG remain provisional, and M4 must wait for resolver diagnosis.

See the linked evidence file for the reported family counts, top unknown hosts, and the HiringCafe sample. Workday and UKG are the largest recognized unsupported families (50 and 26 tickets), with zero ready now, but their M4 selection is provisional: the 200-link HiringCafe sample yielded no resolved destinations. The retained family rows also still sum to 11,103 versus the reported total of 11,102. Do not finalize M4 until the deterministic resolver can explain or resolve the HiringCafe links and the reconciliation discrepancy is addressed. No second production aggregate has been run.

## Safety boundary

No production writes, migrations, deploys, live model calls, outbound emails, portal submissions, final Apply actions, or candidate-data reads were performed. The full M3 local stack has not yet been run. The scratch M1 PostgreSQL cluster was stopped before this milestone.
