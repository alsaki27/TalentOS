# Job application route release checklist

This checklist does not authorize production work. Keep both web switches and
all Windows worker route flags off until the checkpoints below are approved.
Connector allowlists and old row counts do not prove which migrations are live;
check the target database catalog directly and recalculate current counts.

## 1. Preflight and backup

- [ ] Confirm target database/service, role, schema, deployment revision,
  maintenance window, and rollback owner. Check installed dependencies in
  `information_schema`/`pg_catalog`: 189 platform registry prerequisites,
  191 source-key and 189 prerequisites, and 192 browser-worker queue tables.
- [ ] Record fresh counts for jobs, applications, workers, route rows, and
  queued/leased requests. Do not use historic totals as release criteria.
- [ ] Back up the affected existing tables before DDL: `jobs`, existing
  platform registry/tag data, Easy Apply checks/rechecks, and browser-worker
  workers/jobs. Include only tables confirmed present; separately back up route
  tables on reruns. Verify archive checksum, row counts, and restore owner.
  Use a protected PostgreSQL service with verified TLS.
- [ ] Obtain scoped approval naming exactly migrations 189, 191, 192, the
  affected tables, target database, and verified backup ID.

## 2. Schema, gates off

Keep these unset or `false`:

```text
JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED=false
JOB_APPLICATION_ROUTES_ENABLED=false
```

After preflight, backup, and scoped approval, apply 189 → 191 → 192. Migration
189 is run in one transaction; 191/192 contain their own `BEGIN`/`COMMIT`.
Use `psql` and stop on the first error. Do not use `apply-migration-pg.mjs`
for release DDL because it disables TLS certificate verification.

```powershell
psql "service=<approved_service>" -X -v ON_ERROR_STOP=1 --single-transaction -f sql/neon_fixes/189_job_platform_registry.sql
psql "service=<approved_service>" -X -v ON_ERROR_STOP=1 -f sql/neon_fixes/191_job_application_routes.sql
psql "service=<approved_service>" -X -v ON_ERROR_STOP=1 -f sql/neon_fixes/192_application_route_queue_binding.sql
```

After each file, verify expected tables, columns, functions, triggers, and
constraints in the catalog. Keep both switches off.

## 3. Separate plan and digest approvals

Inject the approved `DATABASE_URL` for the platform commands through the secret
manager. Use `sslmode=verify-full` for both backfill connections. Create a
protected output folder.
First review the platform plan's scope, classifier parity, changes, and digest;
approve that exact digest separately before apply:

```powershell
New-Item -ItemType Directory -Force outputs/job-route-release | Out-Null
npx tsx scripts/backfill-job-platforms.ts --dry-run --plan=outputs/job-route-release/platforms.json
npx tsx scripts/backfill-job-platforms.ts --apply --plan=outputs/job-route-release/platforms.json '--expected-sha256=<approved-platform-plan-sha256>'
```

Review the route/source-observation plan and digest independently (posting
keys, legacy Easy Apply matches, unresolved outcomes). Route-plan approval is a
separate checkpoint; it does not follow from platform-plan approval.

```powershell
npx tsx scripts/backfill-job-application-routes.ts --output outputs/job-route-release/routes.json --batch-size 100
npx tsx scripts/backfill-job-application-routes.ts --apply --plan outputs/job-route-release/routes.json --expected-sha256 '<approved-route-plan-sha256>' --journal outputs/job-route-release/routes.journal.json
```

Inject `JOB_APPLICATION_ROUTE_BACKFILL_DATABASE_URL` through the secret
manager for the route commands. Platform rollback requires the same approved
plan and digest, using `--rollback` in place of `--apply`. Route rollback is
run-scoped and uses the approved plan's ID:

```powershell
npx tsx scripts/backfill-job-platforms.ts --rollback --plan=outputs/job-route-release/platforms.json '--expected-sha256=<approved-platform-plan-sha256>'
npx tsx scripts/backfill-job-application-routes.ts --rollback --confirm-rollback --run-id '<approved-route-plan-run-id>'
```

Rollback is not pre-approved. Check later route observations/cases and expected
deletion counts first. DDL rollback needs separate scoped approval; do not drop
schema as part of this procedure.

## 4. Web, switches, then Windows

- [ ] Deploy the reviewed web revision with both route switches off. Check
  legacy compatibility and that pinned work never falls back to `apply_url`.
- [ ] With separate switch approval, enable
  `JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED=true`; keep route reads/dispatch
  off. Verify sanitized capture, durable cases, and staff review.
- [ ] Review route backlog. Only trusted verification or staff review may set
  `verified`; hints and host labels remain unresolved.
- [ ] After route data and queue compatibility checks, approve and enable
  `JOB_APPLICATION_ROUTES_ENABLED=true`. Confirm only current exact verified
  destinations are clickable/routable.
- [ ] Only then opt one approved Windows PC into
  `TALENTOS_APPLICATION_ROUTES_ENABLED=true`. Confirm check-in reports route
  support and its approved ATS origin. Keep other PCs off/unset. Existing ATS
  preparation policy still applies; the worker stops before final Apply/Submit.

## 5. Postchecks and pilot

- [ ] Reconcile schema, backups, approved digests, plan applied/skipped/conflict
  counts, route versions/cases, and active-worker capability from live data.
- [ ] Verify unknown route → central case; approved route → exact source key,
  route ID/version/destination at queue and claim; changed/revoked route → lease
  stops before facts/files. Confirm no applicant data in cases/logs and no
  submission attempt from preparation.
- [ ] Start with a small named, manually reviewed pilot on that single PC.
  Check source/destination links, freshness, approved facts/PDF, and Review
  handoff. AE performs final Apply/Submit. Pause on any mismatch or missing case.

## Rollback order

1. Stop Windows pickup: set `TALENTOS_APPLICATION_ROUTES_ENABLED=false`.
2. Disable web dispatch: `JOB_APPLICATION_ROUTES_ENABLED=false`. Pinned work must
   hold; it must not downgrade to a legacy URL.
3. Stop writes: `JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED=false`.
4. Preserve plans, journals, backups, route rows/cases, and queue snapshots.
   Run only the approved digest/run-scoped rollback when its preconditions hold.
   Do not auto-resume held work; use the normal staff recovery workflow.
