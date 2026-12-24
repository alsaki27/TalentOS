> **Historical record.** For how things are now, see [the current state page](../docs/CURRENT_STATE.md).

# AI Apply Day 1-2 blockers

## B-C0.1-01: synthetic prepared-to-AE-review browser fixture fails at resume upload

- Status: open, observed 2026-12-14 (Asia/Dhaka).
- Application source: `6572c7f93e069ecec8d0b2a07c6f1c30ba8a7fc2`; framework-only setup commit `7e1d5d6c` has no application/source diff.
- Check: the existing goal-checker discovery set of 18 PostgreSQL test files, with Vitest `--maxWorkers=1`, on a newly initialized loopback-only PostgreSQL 17.11 cluster.
- Result: 252 passed, 1 failed, 0 skipped. The full non-DB Vitest run passed separately (2,765 passed / 321 conditional skips / 0 failed).
- Failing scenario: `src/test/services/browserWorkerSubmission.test.ts:490`, `submission lifecycle on disposable PostgreSQL` -> `prepares a reviewed synthetic form and leaves the final Apply action for the AE`.
- Expected: synthetic worker preparation reaches the prepared/manual-review result and leaves final Apply for the AE.
- Observed: `needs_human` with reason `resume_upload_failed`. The resume chooser diagnostic reports `operation_failed`, unverified ownership, and `filesSetStarted: false`, `filesSetCompleted: false`.
- Browser: installed Brave executable, headless, fresh synthetic Playwright context; no candidate or personal profile. The isolated worker checkout supplied Playwright and worker code.
- Evidence: ignored `tmp/day12-baseline/db.log`, `db-report.json`, and `db-result.json` in this checkout. These contain only synthetic test data and are not committed wholesale.
- Cause: unverified. This observation does not establish whether the defect is in the fixture, browser environment, or worker upload handling.
- Consequence: C0.1 is not a clean baseline. Do not declare downstream Day 1-2 chunks complete from this run. Investigate this bounded scenario in a separate fix/qualification chunk; preserve the existing website, architecture, recruiting workflow and final-submit boundary.

No production data, switch, rollout, profile registry, migration or deployment was changed. No fix was folded into C0.1.

## Worker verification blockers

- **K2 headed synthetic ticket:** the expected `synthetic_focus_ready` result was `chrome_window_not_ready`. The separate three-profile focus probe timed out launching PowerShell. Root causes remain to be characterized; no candidate profiles were used. The extended headless subset passed 111/111, and the disposable tab-status extension probe passed.
- **K5 Windows preflight:** three tests failed before launching Brave because `test-brave-existing-window.cjs` passes a path with spaces after a PowerShell `-Command` expression. The observed parser error treats `C:/Program Files/...` as command text. Two other checks passed. Record and repair this test-runner problem in a separate bounded chunk with the existing failing path as evidence.
- **K6 CI gate:** `gh` is unavailable in this environment, and `scripts/goal-check-worker.sh` hardcodes PR #8. No CI result for the new local setup commit is established. A future verification-tooling chunk must select and verify the actual pushed HEAD/PR rather than repurposing old evidence.

Worker detail: `talent-os-ai/docs/ai-apply-agents/DAY12_WORKER_BASELINE_2026-12-14.md`. Full synthetic probe output remains under that checkout's ignored `tmp/day12-baseline/`.

## Current disposition after local delivery and main migration

2026-12-14: upload passed unchanged twice; original cause remains unverified. K5metadata and K6PRselection tooling defects repaired and verified locally. Native focus and actual3x5Brave qualification remain owner-deferred due observed low RAM; liveCI is BLOCKED2 becausegh is unavailable/no local push. Existing worker formatter debt is explicitly recorded. C0.1 remains unqualified; no historical failure evidence was erased. MainDBprecheck independently found one obsolete parked-state CHECK; migration186 was backup-tested/applied/post-commit verified with627rows/allotherguards/controlsoff unchanged. See DAY12_LOCAL_DELIVERY_2026-12-14.md and MAIN_DB_M186_2026-12-14.md.
