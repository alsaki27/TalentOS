> `wrangler.toml` now sets `JOB_APPLICATION_ROUTES_ENABLED=verified-external` and `AI_APPLY_PORTAL_PLAYBOOKS_ENABLED=true`. No record that migrations 189–192 were applied was found; see [current state](CURRENT_STATE.md#production-schema-record).

# Job application route release checklist

This checklist does not authorize production work. Keep route observation,
route dispatch, and managed-playbook web switches off, along with all Windows
route and playbook flags, until the checkpoints below are approved.
Connector allowlists and old row counts do not prove which migrations are live;
check the target database catalog directly and recalculate current counts.

## Compatible verified external dispatch

`JOB_APPLICATION_ROUTES_ENABLED=verified-external` dispatches existing, exact
`external` routes only when their destination status is `verified`. It does not
discover or approve links. Routing still checks the candidate, ticket, posting,
reviewed PDF, destination policy, enrolled worker, supported origin and any
portal permission. The claim pins the route ID, version, posting key and exact
destination; every protected read rechecks that pin. Changing or revoking a
route invalidates its existing request, even if the saved Apply URL equals the
old destination.

Tickets without a matching verified external route continue through the
existing direct ATS, public HTTPS or legacy LinkedIn handoff policy. They
receive no new destination grant. A verified route to an unsupported destination is held for
staff rather than falling back to a different route. The previous `true` value
continues to require central routes for every ticket; `false` disables route
dispatch and prevents pinned requests from accessing protected data. Existing
route migrations must already be installed before enabling either mode. This
release adds no database migration or account-creation permission.

Central route cases are recorded only while
`JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED=true`. While it is off, an
unresolved route, unsupported destination or missing route-capable PC is an
ordinary staff handoff with a staff notice: no observation or case is written,
and neither staff routing nor a PC's work check fails.

Backlog discovery and staff-reset pickup judge a ticket with a matching verified
external route by its destination, as routing does, so a board source such as
Indeed or Glassdoor can be picked up for a supported employer destination by a
PC that reports route support. An unsupported destination is reported as
`application_route_platform_not_qualified`. Tickets already held as
`unsupported_platform` stay held until staff reset them.

Native LinkedIn Easy Apply preparation remains independent of external
dispatch. A signed-in registered profile and an enabled preparation policy are
required. The worker retains a local proof of its exact prepared draft and
stops before final submission. A missing sign-in or real verification prompt
needs staff. This release does not add native Indeed preparation.

## 1. Preflight and backup

- [ ] Confirm target database/service, role, schema, deployment revision,
  maintenance window, and rollback owner. Check installed dependencies in
  `information_schema`/`pg_catalog`: 189 platform registry prerequisites; 190
  portal coverage prerequisites (`users`, `applications`, and existing
  browser-worker queue tables); 191 source-key plus 189 prerequisites; and 192
  queue-binding tables.
- [ ] Record fresh counts for jobs, applications, workers, route rows, and
  queued/leased requests. Do not use historic totals as release criteria.
- [ ] Back up the affected existing tables before DDL: `jobs`, existing
  platform registry/tag data, Easy Apply checks/rechecks, and browser-worker
  workers/jobs. Include only tables confirmed present; separately back up route
  tables on reruns. Verify archive checksum, row counts, and restore owner.
  Use a protected PostgreSQL service with verified TLS.
- [ ] Obtain scoped approval naming exactly migrations 189, 190, 191, 192,
  affected tables (including portal profiles/playbooks/cases and queue tables),
  target database, and verified backup ID.

## 2. Schema, gates off

Keep these unset or `false`:

```text
JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED=false
JOB_APPLICATION_ROUTES_ENABLED=false
AI_APPLY_PORTAL_PLAYBOOKS_ENABLED=false
```

After preflight, backup, and scoped approval, apply 189 → 190 → 191 → 192.
Migration 190 adds portal coverage and queue pin support; it does not enable
routing. It depends on existing user/application/queue tables, not route schema.
Migration 189 is run in one transaction; run 190 in one transaction; 191/192
contain their own `BEGIN`/`COMMIT`. Use `psql` and stop on the first error. Do
not use `apply-migration-pg.mjs` for release DDL because it disables TLS
certificate verification.

```powershell
psql "service=<approved_service>" -X -v ON_ERROR_STOP=1 --single-transaction -f sql/neon_fixes/189_job_platform_registry.sql
psql "service=<approved_service>" -X -v ON_ERROR_STOP=1 --single-transaction -f sql/neon_fixes/190_portal_coverage.sql
psql "service=<approved_service>" -X -v ON_ERROR_STOP=1 -f sql/neon_fixes/191_job_application_routes.sql
psql "service=<approved_service>" -X -v ON_ERROR_STOP=1 -f sql/neon_fixes/192_application_route_queue_binding.sql
```

After each file, verify expected tables, columns, functions, triggers, and
constraints in the catalog. Migration 189 installs the source-tag trigger for
new and updated jobs. Keep all three switches off for application routing and
playbook dispatch.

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

The web revision can land before the schema with the switches below off.
Existing ingestion and queues use the legacy schema during that period.
Platform overrides and Portal Coverage controls become available once their
schema is installed.

- [ ] Deploy the reviewed web revision with route and portal-playbook switches
  off. Check legacy compatibility and verify pinned work holds with the switches
  off.
- [ ] In a disposable environment with the web playbook switch on, exercise
  Portal Coverage before approving the live switch:
  enroll the exact HTTPS origin/path and owner; import a local synthetic or
  authorized attended fingerprint-only capture; review and approve that capture;
  create a typed playbook proposal bound to it; inspect and independently approve
  the proposal as the current version. On a synthetic discovery case, assign
  ownership, propose the matching playbook, approve it, link the approved version
  to the case, and verify the case and durable event history. Never approve
  executable steps or applicant data.
- [ ] Run the managed portal local fixture before any opt-in:
  `npm test -- src/test/services/portalCoverage.localDb.test.ts src/test/automation/atsPreparationOnly.localDb.test.ts`
  with `AI_APPLY_TICKET_TEST_DB` pointing only to the disposable loopback
  PostgreSQL fixture. Confirm exact origin/path resolution, unknown-route case
  dedupe, approved version lookup, assignment/link/resolve actions, exact managed
  claim pin and revocation hold, and rejection of stale or cross-worker bindings.
- [ ] With separate switch approval, enable web
  `AI_APPLY_PORTAL_PLAYBOOKS_ENABLED=true` while every Windows
  `TALENTOS_PORTAL_PLAYBOOKS_ENABLED` remains off. Confirm Portal Coverage shows
  Off/Waiting/Ready accurately, unknown or ambiguous scopes hold, and a synthetic
  approved route reaches preparation only with the exact profile/playbook pin.
  Change a fixture fingerprint/version and confirm it holds and records a case.
- [ ] Only after web compatibility and status checks, opt one approved Windows
  PC into `TALENTOS_PORTAL_PLAYBOOKS_ENABLED=true`; verify check-in reports
  `portal_playbook_support=true`, the exact approved profile/version is pinned,
  and no credentials/account autofill or final Apply/Submit is performed.
- [ ] With separate switch approval, enable
  `JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED=true`; keep route reads/dispatch
  off. Verify sanitized capture and durable cases. Have a staff reviewer claim
  and release a case, then claim it again and propose a corrected link. Verify
  the case retains the proposal and the canonical route stays in review until
  the exact observation is approved.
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

- [ ] In the selected pilot, capture one full posting through the visible Job
  Capture side panel. Confirm its observation reaches TalentOS with the exact
  source observation ID and that an external destination remains in review
  until verified. The local Chromium smoke opened a real side-panel context;
  its automation could drive the same observation function only from an
  inactive extension tab. With the exact fixture posting active, that function
  followed a loopback-only Lever-to-Ashby redirect, sent the final URL to the
  mock API, and received `needs_review`. A login redirect remained unresolved,
  and both temporary tabs closed.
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
2. Stop managed playbook pickup on every Windows PC:
   `TALENTOS_PORTAL_PLAYBOOKS_ENABLED=false`.
3. Disable web managed playbooks: `AI_APPLY_PORTAL_PLAYBOOKS_ENABLED=false`.
   Pinned managed work must hold and never downgrade to a legacy route.
4. Disable web dispatch: `JOB_APPLICATION_ROUTES_ENABLED=false`. Pinned work must
   hold; it must not downgrade to a legacy URL.
5. Stop writes: `JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED=false`.
6. Preserve plans, journals, backups, route rows/cases, portal profiles/playbooks,
   and queue snapshots.
   Run only the approved digest/run-scoped rollback when its preconditions hold.
   Do not auto-resume held work; use the normal staff recovery workflow.
