# AI Apply M3 — Current status

Last updated: 2026-12-12. M3 changes remain on separate local branches; nothing has been pushed to PR #169's release branch. PR #169 owns migration 182, so every new M3 migration is numbered 183 or higher. M3 plans: [`CODEX_MASTER_PLAN_2026-12-12.md`](https://github.com/alsaki27/TalentOS/blob/claude/affectionate-bardeen-w8mtny/CODEX_MASTER_PLAN_2026-12-12.md) and [`CODEX_GOAL_M3_2026-12-12.md`](https://github.com/alsaki27/TalentOS/blob/claude/affectionate-bardeen-w8mtny/CODEX_GOAL_M3_2026-12-12.md), source commit `46a2e13c`.

| Item | State | Evidence | Last verified commit |
|---|---|---|---|
| M1 code and checks | Verified | Prior T1–T14 goal run and PR #168 CI passed; see [history](PROGRESS_HISTORY.md) | `b608c99e` |
| M2 visible headed worker checks K1–K5 | Verified, partial M2 only | Prior Brave run on `DESKTOP-P6QQ682`; see history. This did not prove the full local stack. | `56a73dd0` |
| X1 / T15 realistic golden sets | Verified | Independent verifier signed off the sensitive-data, semantic, output-contract, exact-count, and seeded review gates; 585 synthetic fixtures across 12 agents, no live AI calls | `e83f87a6` |
| X2 / S1–S21 local stack and T16 | Not complete | Worker safety suite 37 pass with 3 Brave-only skips; no full S1–S21 visible run on the lab PC yet | worker `4ee76672` |
| X3 candidate question / reply loop | Implemented and server-tested | Disposable loopback PostgreSQL tests cover binding, idempotent triage, mock reply parsing, AE approval, candidate-attested provenance, and one requeue; broader server suite 243 tests across 47 files, zero skips | `e83f87a6` |
| X4 status/history cleanup | In progress | This status table replaces the contradictory historical report; prior text preserved in [PROGRESS_HISTORY.md](PROGRESS_HISTORY.md) | local M3 branch |
| W8 authorized 90-day counts | Query retained; one-row reconciliation discrepancy unresolved | [W8 evidence](W8_ATS_COUNTS_2026-12-12.md); read-only, aggregate-only; no second production aggregate | `b608c99e` |
| HiringCafe destination sample | Completed; all 200 unresolved | Seeded sample from 2,487 active HiringCafe-linked job rows. It is not the exact 90-day ticket join; resolver identified no ATS families. | `e83f87a6` |
| M4 family shortlist | Not final | Workday (50) and UKG (26) remain provisional. HiringCafe sample was 100% unresolved, so the aggregator's destination mix is still unknown. | local M3 branch |
| T15 / server checks | Verified | Typecheck, 47 focused Vitest files / 243 tests with zero skips on disposable loopback PostgreSQL, and 585-fixture offline evaluation pass | `e83f87a6` |
| Worker PR #8 checks | Partially verified; lab gates remain | Local safety suite 37 pass / 3 Brave-only skips; focused fixes 8/8; K2 needs the synthetic profile registry and visible Brave checks on the lab PC | worker `4ee76672` |
| Release / PR routing | Waiting on PR #169 R1 | Keep M3 server changes separate. After #169 merges to `neon-cloudflare-migration`, merge that base into one M3 branch and open one M3 PR; no rebase or force-push. | local M3 branches |

## Goal-loop checkpoint

M3 server fixture work has independent signoff, but the full visible S1–S21 local run, K2 lab-only gates, the worker PR update, fresh CI, migration-number correction, and release-base integration remain. No M3 completion is claimed.

## W8 90-day ATS-family counts:

The authorized aggregate ran at `2026-12-12 19:12 UTC` against the `talentos` database using the local TLS URL. Schema inspection confirmed `applications.created_at`, `applications.job_id`, both application stage columns, and `jobs.apply_url`/`jobs.source_url`. `jobs.url` does not exist, so the query used only `apply_url` then `source_url`. The query reported **11,102** joined application tickets, but the family rows in the retained aggregate document sum to **11,103**. The exact row to correct is not available from retained evidence, so this discrepancy remains unresolved. The output contains only portal-family and hostname counts; no candidate names, emails, or job titles were selected. No second production aggregate was run.

### HiringCafe sample

Used only `public.jobs` fields `id`, `apply_url`, and `source_url`: preferred `apply_url`, deduplicated 2,487 active effective HiringCafe URLs, stripped query strings/fragments, then selected 200 without replacement with seeded Fisher–Yates shuffle seed `20261212`. The sample had 199 `/job/{one-segment}` paths and one root path; no raw paths were retained. This is an active-job sample, not an exact sample of the 1,424 rows from the 90-day application-ticket join; the connected read-only interface cannot perform that join, and no arbitrary SQL or second production count was used. No candidate fields were read. The deterministic resolver made bounded HTTPS GET requests (no browser or model calls) for all 200: **0 resolved, 0 ambiguous, 200 unresolved (100%)**, all with `method: none`. The resolver converts transport failures to `unresolved`, so the run did not distinguish transport failures from pages with no extractable destination. No ATS family mix was identified; Workday and UKG remain provisional, and M4 must wait for resolver diagnosis.

See the linked evidence file for the reported family counts, top unknown hosts, and the HiringCafe sample. Workday and UKG are the largest recognized unsupported families (50 and 26 tickets), with zero ready now, but their M4 selection is provisional: the 200-link HiringCafe sample yielded no resolved destinations. The retained family rows also still sum to 11,103 versus the reported total of 11,102. Do not finalize M4 until the deterministic resolver can explain or resolve the HiringCafe links and the reconciliation discrepancy is addressed. No second production aggregate has been run.

## Safety boundary

No production writes, migrations, deploys, live model calls, outbound emails, portal submissions, final Apply actions, or candidate-data reads were performed. The full M3 local stack has not yet been run. The scratch M1 PostgreSQL cluster was stopped before this milestone.
