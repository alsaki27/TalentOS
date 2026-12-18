# Tasks

## 1. Reproduce and bound the repair

- [x] 1.1 Audit browserHandoffService.ts, cron, AE desk and worker stop behavior; confirm effective versus existing-in-flight gates and preserve404 for hard-off poll. Verify with source-backed design and paused RED unit regressions.
- [x] 1.2 Reproduce missing worker/attempt/profile binding, revoked AE interaction and expired acknowledgment replay in isolated PostgreSQL before SQL edits. Verify c22-db-red.log shows 6 failures/8 passes and c22-revoked-park-red.log shows 1 failure/14 passes.

## 2. Existing handoff safety

- [x] 2.1 Apply the bounded service/cron repair and three AE desk changes; verify new work remains gated, paused owned work finishes, hard-off permits terminal cleanup only, and schema-absent cron skips.
- [x] 2.2 Add named independent park caps, snapshot/revocation/replay, gate-idempotency and fresh-challenge tests. Verify51 focused tests in 5 files pass without skips and scoped ESLint exits0; preserve no-stage/no-submit evidence in C2.2_LIVE_HELP_SAFETY_2026-12-14.md.
- [x] 2.3 Save BMAD plan and OpenSpec proposal/design/spec/tasks plus actual evidence; validate the OpenSpec change strictly.

## 3. Integration and closure

- [x] 3.1 Root independently reviews the complete scoped diff and addresses material findings; verify current C2.2 acceptance mapping alongside the separate general queue/credential/worker evidence.
- [x] 3.2 Root runs required serial typecheck/full unit/build and relevant isolated PostgreSQL integration gates; record exact counts, skips, existing failures and limits before marking completion.
- [x] 3.3 Root updates shared architecture/context/progress records and saves a local commit after gates; verify no push, deployment, live change or unresolved owner decision was introduced.
