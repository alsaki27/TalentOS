---
title: C0.2 READY gate coverage
type: chore
ticket: ''
created: '2026-12-14'
status: done
baseline_revision: '81bb6686e79b6f83439b41914a20b189d5791e9a'
route: full
route_source: auto
risk: low
review: quick
review_source: pinned
lenses_ran: []
review_loop_iteration: 0
context:
  - AGENTS.md
  - docs/ai-auto-apply/CONTEXT.md
  - openspec/changes/ai-apply-day12-entry-gate/design.md
---

<frozen-after-approval reason="Owner supplied C0.2 and explicitly authorized step-by-step execution; no new behavior or architecture choice">

## Intent

**Traces:** C0.2, EC-01 through EC-08, R1, INV-3.

**Problem:** Current tests prove key stage/applied restrictions but do not independently cover every READY condition or new AI routing and the legacy manual origin boundary. Missing coverage could allow a future change to lease an unreviewed or ineligible application.

**Approach:** Extend existing PostgreSQL behavior tests with one-prerequisite negative cases and eligible positive controls. Success means each EC has a named passing executable check, without changes to current product code.

## Boundaries & Constraints

**Always:** Preserve the working TalentOS architecture, recruiting stages, candidate/job/profile/PDF binding and human final Apply. Use only the new loopback test cluster and synthetic records. Record failures truthfully.

**Never:** Change the READY predicate, globally remove legacy LinkedIn behavior, activate automation, choose unresolved OD decisions, or repair the deferred resume-upload/Windows/CI paths in this chunk.

## I/O & Edge-Case Matrix

| ID | Input/state | Expected behavior |
|---|---|---|
| EC-01 | Stage outside Ready | No routing/lease |
| EC-02 | Either applied timestamp set | No lease |
| EC-03 | Review not approved/not_required | No lease |
| EC-04 | Candidate inactive or not applying | No lease |
| EC-05 | Job inactive or resume unapproved | No lease |
| EC-06 | Empty, over-bound or control-character company | No lease; valid boundary control still leases |
| EC-07 | Manual-ready ticket missing URL | No enqueue |
| EC-08 | Advertised ATS capabilities and legacy manual requests | New AI routing exclusions and policy-bearing origin checks hold; current NULL-policy manual pickup is characterized, with isolation repair tracked separately |

</frozen-after-approval>

## Code Map

- `src/test/automation/entryGate.localDb.test.ts`: reuse its synthetic world, pinned job, poll and protected-record snapshot helpers; add behavior cases.
- `src/test/automation/entryGate.static.test.ts`: retain the existing contract checks and run them.
- `src/server/services/browserWorkerQueueService.ts`: read-only READY/BOUND predicates and claim contract.
- `src/server/services/aiApplyBacklogService.ts` and `aiApplyRoutingService.ts`: existing routing path under test; do not modify.

## Tasks & Acceptance

**Execution:**
- [x] `src/test/automation/entryGate.localDb.test.ts` - add missing prerequisite, advertised-capability and manual compatibility cases with literal outcomes and positive controls.
- [x] `talentos-docs/C0.2_ENTRY_GATE_2026-12-14.md` - map all eight EC rows to actual named tests and fresh results.
- [x] Review and commit the bounded test-only diff after targeted verification.

**Acceptance Criteria:**
- WHEN any READY prerequisite fails, the claim service shall issue no lease for that ticket.
- WHEN new AI routing sees an unsupported origin, it shall create no work; a policy-bearing LinkedIn AI request shall not be leased without its advertised origin. The legacy NULL-policy manual exception is explicit evidence, not full isolation.
- WHEN the allowed ATS positive control is eligible, it shall be leased without changing another ticket's business records.

## Implementation Notes

Owner priority explicitly defers three baseline reliability repairs. This allows independent test engineering to proceed; it does not close C0.1 or enable a pilot. Existing-behavior coverage need not introduce failing production behavior artificially.

## Plan Change Log

2026-12-14: Owner explicitly chose to retain current pickup and record the NULL-policy manual exception. Updated EC-08 to describe executable evidence truthfully. The later owner request to fix that limitation is a separate bounded compatibility change; no implicit mode was invented in this test-only patch.

## Review Triage Log

Independent context-free Quick review found three coverage gaps. (1) Added 14 queued-then-invalidated EC-03 through EC-06 cases, proving claim-time checks rather than an empty queue. (2) Reproduced the public manual enqueue/poll exception, recorded the owner decision and kept a positive characterization; follow-up isolation is separate. (3) Added protected business-record snapshots around the allowed ATS route/claim. No findings remain hidden or treated as an already-fixed protocol.

## Verification

- `vitest run src/test/automation/entryGate.static.test.ts`: all existing static checks pass.
- `vitest run src/test/automation/entryGate.localDb.test.ts` with the fresh loopback test DB: all behavioral checks pass with zero skips.
- `git diff --check` and scoped source diff: no whitespace defects or product-code changes.

Final paired run: 169 passed (149 PostgreSQL + 20 static), zero skipped, exit 0. Scoped ESLint and whitespace checks passed. Raw evidence: tmp/day12-steps/c02-owner*.
