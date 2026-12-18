---
title: C0.3 preserve approved Pause-all behavior
type: fix
created: '2026-12-14'
status: done
baseline_revision: 'f0fd0bce'
route: full
risk: medium
review: quick
---

## Intent and authorization

Real PostgreSQL reproduced paused queued-row mutation and rejection of a valid pre-existing DB-only-pilot result. Repair only queue selection and the existing leased-result enrollment scope; preserve authentication, lease expiry, READY/BOUND, actual ceiling/switch/membership and manual defaults.

The saved architecture chunk and current owner instruction authorize step-by-step local implementation. Preserve the existing design. Resume-upload, Windows-browser and CI repairs remain deferred. No push, deploy, pilot or unresolved OD choice.

## Tasks and acceptance

- [x] Verify affected current source and preserve meaningful failing tests before the source repair.
- [x] Implement the bounded change and run focused tests without DB skips.
- [x] Independently review the final diff and triage concrete findings.
- [x] Run consolidated repository checks and save a scoped local commit/evidence.

See the corresponding OpenSpec proposal, design, scenarios and tasks; raw RED/GREEN evidence is under tmp/day12-steps/. A scoped pass does not close C0.1 or establish operational readiness.

Root combined verification: 499 passed, zero skipped/failed. C0.3 independent review: no findings. C0.4 findings were corrected by raw-Git provenance validation and conservative copy. Keep whole-repository checks separate from this scoped pass.

Final serial unit/type/lint/config/build gates passed on the completed local enhancements. See C0.2 follow-up for exact counts and retained timeout evidence.
