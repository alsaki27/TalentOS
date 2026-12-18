---
title: M186 remove the obsolete queue result constraint
type: bugfix
created: '2026-12-14'
status: review-pending
baseline_revision: 'd5f7b0267ffa26bd7cfa10f01d9c0dfe67f7139e'
route: full
risk: medium
review: quick
context:
  - AGENTS.md
  - docs/ai-auto-apply/MAIN_DB_MIGRATION_PRECHECK_2026-12-14.md
  - openspec/changes/ai-apply-m186-queue-park-constraint/design.md
---

## Intent

The owner explicitly requested main-database migration work after a backup of the affected portion. A read-only metadata inventory revealed one real incompatibility: migration 145's anonymous result check remains alongside migration 170's parked-aware result check. Their intersection rejects parked rows with no terminal result. No missing table/column was found among the 116 scoped required fields, and the local C2.2/C3/C4 application changes themselves add no new schema.

## Boundaries

Prepare and test one next-free migration, 186. Drop only `public.browser_worker_queue_jobs.browser_worker_queue_jobs_check1` after verifying its exact known definition and the exact validated parked-aware replacement. Use a transaction and bounded lock/statement timeouts. Refuse unexpected definitions, missing/unvalidated replacement, inherited/partitioned tables and lock contention. If the legacy check is absent, succeed only with the same verified replacement. Do not replay older migrations, change rows/configuration, enable a pilot, push, deploy or modify existing runtime files. Root owns main target/secret resolution, backup/archive verification, independent review and any authorized main apply.

## Tests and acceptance

- [x] Verify migration number 186 is free in attached and original checkouts.
- [x] Reproduce real 145/152/154/165/170 coexistence and rejected park UPDATE in a private loopback database.
- [x] Observe corrected RED before retaining the repair; retain earlier fixture error evidence separately.
- [x] Implement exact scoped guards and the single constraint drop.
- [x] Verify 14 loopback cases: real park, row/schema invariance, state/snapshot guards, repeat, wrong/missing/unvalidated definitions, inherited layout and competing-lock timeout/rollback.
- [x] Write OpenSpec proposal/design/spec/tasks and a precise evidence record.
- [x] Reproduce root review quoted-literal whitespace bypass (2 RED cases) and repair to exact canonical equality; full 14 cases pass.
- [x] Independent SQL review, final lint/type/project checks and strict OpenSpec validation.
- [x] Root verifies current live constraint validation/function/trigger metadata and the scoped backup before any main apply.
- [x] Root records main result (or explicit hold) and local commits; no push/deployment.

## Verification

`src/test/services/browserQueueParkConstraintMigration.localDb.test.ts` creates a uniquely named `migration186_<uuid>` database only on the root-owned loopback cluster, resets only that private public schema, and drops its own database after closing its clients. It never stops the cluster. Corrected RED: 9 failed/2 passed with the repair held aside. Final focused run: 14 passed, 0 skipped, exit 0. Main mutation has not been performed by the implementing agent.

BMAD artifact follows the established local plan structure. The current parent task already recorded the prescribed renderer's PyPI/DNS failure; this document does not claim a new successful renderer or framework review. Existing owner authorization remains in force. See `talentos-docs/M186_QUEUE_PARK_CONSTRAINT_2026-12-14.md`.
