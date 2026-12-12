# AI Apply M3 — Current status

Last updated: 2026-12-12. Work is on the PR #168 integration line. M3 plans: [`CODEX_MASTER_PLAN_2026-12-12.md`](https://github.com/alsaki27/TalentOS/blob/claude/affectionate-bardeen-w8mtny/CODEX_MASTER_PLAN_2026-12-12.md) and [`CODEX_GOAL_M3_2026-12-12.md`](https://github.com/alsaki27/TalentOS/blob/claude/affectionate-bardeen-w8mtny/CODEX_GOAL_M3_2026-12-12.md), source commit `46a2e13c`.

| Item | State | Evidence | Last verified commit |
|---|---|---|---|
| M1 code and checks | Verified | Prior T1–T14 goal run and PR #168 CI passed; see [history](PROGRESS_HISTORY.md) | `b608c99e` |
| M2 visible headed worker checks K1–K5 | Verified, partial M2 only | Prior Brave run on `DESKTOP-P6QQ682`; see history. This did not prove the full local stack. | `56a73dd0` |
| X1 / T15 realistic golden sets | In progress; old sets are filler | Verifier check-first branch and server fixture rewrite underway | `b608c99e` |
| X2 / S1–S21 local stack and T16 | In progress; no full-stack scenarios passed yet | Worker/lab builder is implementing simulator, seed, and run scripts; SSH now authenticates | `b608c99e` |
| X3 candidate question / reply loop | In progress; prior implementation incomplete | Server builder is adding explicit AE send, thread binding, approved fact learning, and exactly-once resume | `b608c99e` |
| X4 status/history cleanup | In progress | This status table replaces the contradictory historical report; prior text preserved in [PROGRESS_HISTORY.md](PROGRESS_HISTORY.md) | `b608c99e` |
| W8 authorized 90-day counts | Query complete; verifier audit pending | [W8 aggregate output](W8_ATS_COUNTS_2026-12-12.md); read-only, TLS, 60-second timeout, no candidate identifiers | `b608c99e` |
| M4 family shortlist | Provisional: Workday (50) and UKG (26) among recognized unsupported families | W8 aggregate; high-volume unknown hosts remain separately listed for manual family interpretation | `b608c99e` |
| T15, T16, K6 verifier checks | In progress; check-first work underway | Verifier branches; no check is signed off yet | `b608c99e` |
| PR #168 / PR #8 CI | Green on starting heads | [PR #168](https://github.com/alsaki27/TalentOS/pull/168) at `b608c99e`; [PR #8](https://github.com/skarion-dev/talent-os-ai/pull/8) at `56a73dd0` | `b608c99e` / `56a73dd0` |

## W8 result

The authorized aggregate ran at `2026-12-12 19:12 UTC` against the `talentos` database using the local TLS URL. Schema inspection confirmed `applications.created_at`, `applications.job_id`, both application stage columns, and `jobs.apply_url`/`jobs.source_url`. `jobs.url` does not exist, so the query used only `apply_url` then `source_url`. The aggregate joined **11,102** application tickets to jobs in the last 90 days. It returned only portal-family and hostname counts; no candidate names, emails, or job titles were selected.

See the linked evidence file for the full family counts and top unknown hosts. On the recognized families, Workday and UKG are the two highest-volume unsupported types (50 and 26 tickets). `hiringcafe.com` is a high-volume unknown host under the supplied regex (`other`, 1,424 tickets); the regex did not recognize that spelling as an aggregator. Keep the M4 shortlist provisional until the Verifier reviews this query output and the unknown-host interpretation. No second production aggregate has been run.

## Safety boundary

No production writes, migrations, deploys, live model calls, outbound emails, portal submissions, final Apply actions, or candidate-data reads were performed. The M3 local stack has not yet been run. The scratch M1 PostgreSQL cluster was stopped before this milestone.