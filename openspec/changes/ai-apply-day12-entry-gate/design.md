# Design

## Context

See proposal.md for motivation. The owner already supplied C0.2 and now explicitly requests independent Day 1-2 steps before the three reliability repairs. The application baseline is unchanged; C0.1 remains unqualified and no operational activation follows from these tests.

## Goals / Non-Goals

Cover each existing READY prerequisite through real queue/database behavior. Retain the current static tests and fixtures; add narrowly scoped cases in `entryGate.localDb.test.ts`. Production SQL, worker capabilities, enrollment semantics and existing recruiting workflows remain unchanged.

## Decisions

- Exercise actual queue services against a new loopback PostgreSQL cluster. Keep the existing mocked external DB transport, which forwards real SQL to the isolated schema; avoid a mocked READY outcome.
- Use an eligible positive control before invalidating one prerequisite. Check the returned claim, lease/attempt state and protected business records, so an empty queue cannot make a negative test pass accidentally.
- Test the new worker advertising ATS preparation origins separately from legacy LinkedIn submission capabilities. LinkedIn/Indeed exclusions must not disable an existing legacy route globally.
- Add coverage for existing behavior, not a new behavior change. Tests may pass immediately; do not manufacture RED by changing correct production code. If a new assertion exposes a real predicate failure, record it and stop that behavior change as C0.2 requires.

| Case | Observable acceptance |
|---|---|
| EC-01 | A non-Ready ticket is not routed or claimed. |
| EC-02 | Applied timestamps prohibit pickup. |
| EC-03 | Unapproved review prohibits pickup. |
| EC-04 | Inactive/non-applying candidate prohibits pickup. |
| EC-05 | Inactive job or unapproved resume prohibits pickup. |
| EC-06 | Invalid company metadata prohibits pickup; valid boundary controls remain eligible. |
| EC-07 | Missing posting URL prevents manual-ready enqueue. |
| EC-08 | New AI routing rejects unsupported LinkedIn/Indeed work; policy-bearing legacy AI requests are skipped when their origins are not advertised. A NULL-policy manual request remains claimable in the current protocol. |

## Risks / Trade-offs

- Legacy provider policy can confound excluded-origin tests: keep the old fixtures and add explicit explicit advertised-capability controls.
- A passed source-text check is not database behavior evidence: use the executable suite for the missing cases.
- Historical baseline upload/focus/CI failures remain deferred. A passed C0.2 suite is scoped engineering evidence, not a pilot or deployment gate.

## Verification

Run the existing static entry-gate suite and the full entry-gate PostgreSQL suite with zero DB skips. Keep raw logs under ignored `tmp/day12-steps/` and a named EC-to-test map in `talentos-docs/C0.2_ENTRY_GATE_2026-12-14.md`. Review the final diff to confirm no product predicate or deferred reliability code changed.

## Owner clarification and follow-up

The initial owner answer was to retain current pickup and document the limitation. Tests characterize that behavior without changing the protocol: an explicit manual LinkedIn request with NULL browser_policy remains claimable despite empty advertised submission origins. The owner subsequently asked to fix this limitation if possible. A separate, source-verified opt-in preparation-only contract will address it while preserving the default for existing workers. This test-only record does not claim full EC-08 isolation or authorize a pilot.
