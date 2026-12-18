# M186 queue park constraint repair — 14 December 2026

Local implementation and focused verification are ready for review. **The implementing agent did not connect to or change main.** Root owns backup, live target/constraint confirmation and any separately recorded apply result.

## Verified problem

Root's saved read-only main inventory reports 21 related tables, 251 columns, 159 constraints and 69 indexes. Comparison found no missing field among 116 scoped required fields. It did find both:

- `browser_worker_queue_jobs_check1`: empty completion/result fields permitted only for queued/leased.
- `browser_worker_queue_park_result_check`: empty completion/result fields permitted for queued/leased/parked.

Both apply, so the old constraint rejects an actual park UPDATE. This is not evidence that all migrations 163–185 are pending. The guessed `ai_apply_agent_hourly_calls` table is not required: migration 176 adds `ai_apply_agent_settings.max_calls_per_hour`, and the dispatcher counts `ai_apply_agent_runs`.

## Change and scope

`sql/neon_fixes/186_remove_legacy_queue_result_check.sql` removes only the exact old result CHECK from `public.browser_worker_queue_jobs`. It verifies the exact validated replacement first; rejects drift, wrong/missing/unvalidated replacement, inheritance/partition layouts; and permits replay only when the replacement still matches. A transaction uses 3-second lock/10-second statement bounds and an ACCESS EXCLUSIVE lock protecting the catalog checks/drop. It does not change rows, stages, controls, indexes, triggers, functions or final-submit permission. Number 186 was verified free in both attached and original checkout before creation.

## Test evidence

The dedicated test creates its own random `migration186_<uuid>` database only on the root-owned loopback PostgreSQL cluster, loads real migrations 145/152/154/165/170, and drops that database after closing clients. It does not modify the shared public schema or stop the root cluster.

An initial fixture run failed from a UUID/text parameter inference error; that was corrected, not counted as production RED. With the repair temporarily held aside and a test-only no-op fallback, the corrected run produced 9 failed/2 passed cases and the baseline explicitly proved the old CHECK violation. The fallback was removed before final verification; tests now require the actual SQL file.

Final focused run: **14 passed, 0 skipped, exit 0**. It covers:

1. Actual historical coexistence and the pre-repair park failure.
2. Exactly one constraint removed; all existing queue rows, indexes and functions unchanged.
3. Real park UPDATE with NULL result/completion fields and unchanged application stage.
4. Queued/leased/parked versus terminal result invariants, invalid status and lease/snapshot/profile guards.
5. Repeat idempotency with exact validated replacement.
6. Unexpected old definition; missing/wrong/unvalidated replacement; absent old check with invalid replacement.
7. Inheritance refusal and a competing table lock timing out with unchanged constraints.
8. Exact rejection of quoted-literal whitespace drift (`park ed` replacement and `q ueued` legacy).

Independent root review found that the first guard stripped whitespace inside quoted literals. Two targeted regressions reproduced the unsafe acceptance (2 failed, 12 deselected); the guard now compares canonical text exactly and the complete 14-case suite passes. The review failure is retained in `m186-literal-red.log`.

Logs: `tmp/day12-remainder/m186-red.log` (initial fixture failure), `m186-corrected-red.log`, `m186-green.log`, `m186-green.json`. Final command:

```text
vitest run src/test/services/browserQueueParkConstraintMigration.localDb.test.ts --maxWorkers=1 --reporter=default --reporter=json --outputFile.json=tmp/day12-remainder/m186-green.json
```

## Before main apply

Root must verify replacement validation, ordinary table shape, exact current definitions and applicable functions/triggers, and back up the affected portion first. Minimum changed-table backup is `public.browser_worker_queue_jobs` data/schema, with current constraint/index/trigger and queue function definitions saved. Broader verified AI portion backup may be retained as root chooses; use discovered names rather than the guessed hourly table. Verify archive integrity and distinguish `pg_restore --list` from an actual isolated restore rehearsal.

Do not replay old trigger-function migrations or change controls to perform this repair. Do not run synthetic mutation probes against main. Verify the single constraint delta plus preserved rows/counts/configuration after any authorized apply. Recreating the obsolete CHECK would reintroduce the bug and can fail once valid parked rows exist; do not restore stale queue rows over concurrent live work.

Pending: independent SQL review, final local project gates, root backup/live verification and root's main execution/result record. No push or code deployment is authorized or claimed.

Root closure: independent review and required serial engineering gates are recorded in DAY12_LOCAL_DELIVERY_2026-12-14.md (TalentOS talentos-docs or worker docs/ai-auto-apply). Local commit closes implementation only; actual browser/liveCI/formatting qualification limits remain explicit. Main migration186 is separately applied/verified in MAIN_DB_M186_2026-12-14.md/json. No push/code deployment.
