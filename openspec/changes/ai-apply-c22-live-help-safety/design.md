# Design

## Context

See proposal.md for motivation. At TalentOS d5f7b0267ffa26bd7cfa10f01d9c0dfe67f7139e, browserHandoffService.ts used a single effective-control guard for both new and existing work. listAeAssist hid open tickets during pause, and browser-handoffs cron skipped expiry. Existing automationControls.ts already exposes an environment-plus-DB helper that ignores only Pause all. Current handoff SQL authenticated worker tokens but omitted ticket worker/attempt/profile equality; acknowledgment replay omitted deadline and lease expiry. Real isolated PostgreSQL regressions reproduced these issues before their SQL repairs.

## Goals / Non-Goals

**Goals:** Match the existing pause promise for bound in-flight work while retaining hard-off safety, snapshot ownership and expiry. Keep effective state visible to the UI so it disables new claims and parked resumes.

**Non-Goals:** New handoff states, stage changes, submission, portal support, remote access, browser/lab activation, schema changes and queue redesign. OD-1 through OD-13 and deferred upload/Windows/CI work remain outside this focused service repair.

## Decisions

1. Keep enabled() effective by default; its inFlight option uses isAutomationEnabledIgnoringPause. Apply that exception only to existing poll/worker acknowledgments/owned AE interactions/list availability. New gate reports and AE claims use the original gate. A paused resume skips the parked-to-queued branch and can only use the existing owned-live transition. Denied parked resumes return an explanatory 409.
2. Hard-off worker park/closed and assigned AE cancel/unresolved bypass the feature gate solely to reach existing guarded terminal transitions. They require current authenticated/assigned ticket access and do not renew a lease. Active hard-off polling retains404; no new protocol response or worker change is needed.
3. Add ticket worker/attempt/profile equality to all current and parked mutation/replay paths; preserve token, active lease, deadline, current AE lease and assignment predicates. Require an unrevoked worker for live AE interactions and parked requeue. Tighten active acknowledgment replay deadlines. Expiry can retire a mismatched handoff without writing a different queue snapshot.
4. Scheduled expiry is cleanup rather than new work. Probe the four handoff/queue tables before expiry, independent of automation controls, so pause/off cannot strand deadlines and pre-migration environments still skip safely. Authentication/error handling remain unchanged.
5. listAeAssist returns effective enabled:false during pause while still returning existing handoffs when the ceiling and DB dial remain on. The AE desk disables queued Claim and parked Resume only; owned existing interactions stay usable. Its notice distinguishes paused completion from terminal cleanup after hard-off.

Alternatives: leaving404 on all pause calls contradicted existing copy; allowing all calls after hard-off would violate the environment ceiling; unconditional cron expiry broke migration-absent compatibility. No new mode/schema/state is introduced.

## Risks / Trade-offs

- Existing automation-control caching retains its established 30-second snapshot behavior; this change adds no immediate invalidation mechanism.
- A queued handoff cannot acquire a new AE owner during pause. It can still be closed/parked by its valid worker or expire normally.
- Feature hard-off hides live listings as before; authenticated existing terminal API cleanup and scheduled expiry remain available. This is not a new hard-off rescue UI.
- Isolated PostgreSQL tests exercise the real services and migrations 165/170/182 with synthetic fixtures; they do not establish actual lab readiness, deployed settings, a real browser handoff or pilot qualification.

## Migration Plan

No database migration or live change. Keep local until owner-authorized review/publication. Root owns the final serial integration gates and local commit. Reverting the scoped service/cron/UI patch restores previous runtime behavior; tests document the corrected contract.

## Verification

Unit RED preceded the gate repair; SQL RED was6 failures/8 passes, then the additional revoked parked-resume regression was1 failure/14 passes before its guard. The final focused run passed 51 tests in 5 files with no skips. See talentos-docs/C2.2_LIVE_HELP_SAFETY_2026-12-14.md for exact commands, preserved logs and outstanding root gates.
