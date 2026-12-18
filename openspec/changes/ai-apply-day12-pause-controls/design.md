# Design

## Context

Architecture plan C0.3, EC-23 and EC-90 specify no new AI claim while paused, acceptance of an already leased result, and missing controls default-off without breaking core manual routing. Current source was verified against real isolated PostgreSQL before repair.

## Decisions

- Filter paused queued AI-lane rows in the candidate CTE before UPDATE; retain expired-lease settlement and manual lanes.
- Add a default-false internal pause exception to DB-pilot SQL scope. Use true only in the result UPDATE already protected by worker credentials, active lease/token/expiry and READY/BOUND. The exception retains the DB switch, environment ceiling, pilot table and current active membership.
- Prime the current controls snapshot at result entry, including a fresh isolate with ticket events off. Keep the established cache semantics; no new control store or protocol is introduced.
- Do not extend this repair to live-help, recovery or other lease-bound APIs; their behavior is separate plan scope.

## Verification

Preserved RED: 11 PostgreSQL cases had 9 pass/2 fail; cached-control unit had 12 pass/1 fail. After the bounded repair, 66 focused tests and four existing real-control DB tests passed without skips. Review and consolidated type/lint/unit checks follow. Revoke scope via removed/inactive membership, disabled DB switch/ceiling or missing controls: result remains rejected. Paused manual pickup/result and ordinary expired-lease settlement are preserved.

## Operational limits

Read-only Cloudflare settings evidence records environment ceilings only. AI_APPLY_ROLLOUT is secret_text and unreadable; OD-10 remains unresolved. Effective DB dials and real lab readiness are not established. No live values changed.
