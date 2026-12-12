# Synthetic AI Apply loop evidence — 2026-12-11

## Isolation

- PostgreSQL 17 was initialized as a new disposable cluster under the isolated worktree. Before migrations, the connection reported `127.0.0.1`, port `55433`, database `talentos_scratch_20261211`, and user `scratch_admin`.
- The fixture role and `cluster_name=ai_queue_fixture` existed only in that cluster. The test suites created unique schemas, applied their required `sql/neon_fixes` migrations there, and dropped those schemas after use.
- Candidate, job, application, PDF, answer, and worker identities were synthetic. The test used local service calls and no live job portal or production database.
- A stable lab focus ticket used candidate `00000000-0000-4000-8000-00000000a001`, application `...a002`, request `...a003`, and job `...a004`. The lab received only those synthetic IDs and a local fixture envelope.
- After evidence capture, `talentos_scratch_20261211` was dropped and absence was verified. Its temporary PostgreSQL cluster was stopped.

## Loop result

The `aiApplyRoutingLocalDb` integration test starts with a reviewed ATS ticket, queues it, and has a fixture PC claim it. A worker result reports `missing_required_answers`. The ticket stays held until staff approve the exact question; that approval creates a candidate fact and requeues the ticket. The same PC claims the new request, reports `final_review_ready`, and the test verifies that the application remains `ready_for_application` with `applied_at = NULL` and zero browser submission attempts. The final Apply remains human controlled.

The second database integration test loads the built dedicated worker runtime from the isolated worker worktree. It runs that runtime twice against the PostgreSQL-backed app services: the first pass reports the answer gate; staff approve the answer; the second pass reads the approved fact and reports manual Review. It verifies zero final-action calls, zero browser submission attempts, and no applied timestamp. Preparation is scripted and local. A separate worker test uses headless Playwright against a loopback ATS page; no actual employer site was visited. A real interactive Brave profile and visible foreground focus are separate lab checks.

The integration branch also applied migration `170_parked_browser_handoffs.sql` after its prerequisites in the scoped fixtures. Its handoff test parked a CAPTCHA ticket, verified the old lease was invalid, let the same worker hold a second ticket, and resumed the parked request only after an AE action. This verifies the database lease transition; visible browser focus remains a separate lab check.

## Test command and result

With `AI_APPLY_TICKET_TEST_DB` and `DATABASE_URL` pointing to the verified scratch database, `AI_APPLY_TEST_PG_DATABASE=talentos_scratch_20261211`, `AI_APPLY_TEST_PG_PORT=55433`, `AI_APPLY_TEST_PG_PASSWORD` set to the local fixture credential, `RUN_LOCAL_HANDOFF_DB_TESTS=true`, and `AI_APPLY_WORKER_TEST_ROOT` pointing to the isolated, built worker worktree:

```text
vitest run src/test/services/aiApplyRoutingLocalDb.test.ts src/test/services/browserWorkerSubmission.test.ts src/test/services/browserHandoffLocalDb.test.ts src/test/services/aiApplyTicketAnswersLocalDb.test.ts --maxWorkers=1 --no-file-parallelism
Test Files  4 passed (4)
Tests       89 passed | 1 skipped (90)
```

## Schema finding

The historical `neon/migrations/0001_initial_schema.sql` cannot run unchanged on a blank database: `application_packets.resume_export_id` references `application_resume_exports` before that table is created (line 588). The loop used the scoped migration fixtures instead. This base migration ordering needs a separate fix before using that file for a full fresh install.
