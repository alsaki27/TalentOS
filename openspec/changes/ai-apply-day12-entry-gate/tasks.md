# Tasks

## 1. Existing READY behavior

- [x] 1.1 Add missing EC-03 through EC-07 behavior cases in `entryGate.localDb.test.ts`; verify real queue outcomes and unchanged protected records using the fresh loopback database.
- [x] 1.2 Add EC-08 new AI routing exclusions and manual-lane characterization and an allowed ATS positive control; verify legacy LinkedIn fixtures remain valid and no new provider route is enabled.
- [x] 1.3 Run the unchanged static entry-gate suite and full local entry-gate suite; record counts, zero database skips, and a named EC-01 through EC-08 coverage map in `talentos-docs/C0.2_ENTRY_GATE_2026-12-14.md`.

## 2. Scoped review and local record

- [x] 2.1 Independently review the diff and test isolation, verify no production predicate/deferred reliability code changed, and run `git diff --check` plus strict OpenSpec validation.
- [x] 2.2 Save the scoped local commit and update Day 1-2 progress without marking C0.1 clean or pushing code.

## Owner clarification and follow-up

The initial owner answer was to retain current pickup and document the limitation. Tests characterize that behavior without changing the protocol: an explicit manual LinkedIn request with NULL browser_policy remains claimable despite empty advertised submission origins. The owner subsequently asked to fix this limitation if possible. A separate, source-verified opt-in preparation-only contract will address it while preserving the default for existing workers. This test-only record does not claim full EC-08 isolation or authorize a pilot.
