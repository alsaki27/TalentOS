# Proposal

## Why

Architecture chunk C0.2 asks for named executable evidence for EC-01 through EC-08. The existing stage/applied tests do not independently prove every reviewed-ticket prerequisite or distinguish new workers advertising ATS preparation origins from legacy LinkedIn-capable workers.

## What Changes

- Add missing PostgreSQL behavior tests to the existing entry-gate suite, with eligible positive controls and protected-record checks.
- Record each EC requirement's named passing test or a concrete uncovered failure.
- Preserve the current READY predicate, production routing and legacy provider behavior.
- Follow the owner's latest order: Day 1-2 engineering first; resume-upload, Windows browser and CI reliability repairs later. Those failures remain open qualification blockers.

## Capabilities

### New Capabilities

None. This change verifies existing behavior and sets `skip_specs: true`; it introduces no runtime capability or policy requirement.

### Modified Capabilities

None. Existing application requirements and architecture remain unchanged.

## Impact

The existing `src/test/automation/entryGate.localDb.test.ts`, its verification record, and development planning artifacts. No production code, schema, browser action, deployment, live switch or owner decision changes.

## Owner clarification and follow-up

The initial owner answer was to retain current pickup and document the limitation. Tests characterize that behavior without changing the protocol: an explicit manual LinkedIn request with NULL browser_policy remains claimable despite empty advertised submission origins. The owner subsequently asked to fix this limitation if possible. A separate, source-verified opt-in preparation-only contract will address it while preserving the default for existing workers. This test-only record does not claim full EC-08 isolation or authorize a pilot.
