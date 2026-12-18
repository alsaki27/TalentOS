---
title: C2.2 stop and live-help safety
type: bugfix
created: '2026-12-14'
status: review-pending
baseline_revision: 'd5f7b0267ffa26bd7cfa10f01d9c0dfe67f7139e'
route: full
risk: medium
review: quick
context:
  - AGENTS.md
  - docs/ai-auto-apply/CONTEXT.md
  - openspec/changes/ai-apply-c22-live-help-safety/design.md
---

## Intent

C2.2; EC-12 through EC-16, EC-20, EC-22, EC-53, EC-58, EC-86, EC-104; INV-3, INV-8, INV-9. Repair the reproduced EC-104 pause contradiction in existing handoff paths and keep leases/tickets bound. The separate general queue/credential evidence remains owned by the coordinating agent.

## Boundaries and constraints

Preserve the working TalentOS design and separate browser worker. New work requires the environment ceiling, enabled DB dial and no Pause all. Existing owned live work can finish during pause with ceiling/dial still on. Hard-off permits only authenticated terminal park/close and authorized unresolved/cancel cleanup without worker lease renewal. Preserve human final Apply, current stages, portal scope, candidate/job/profile/PDF bindings and open owner decisions. No schema/protocol change, new state, real browser/profile activation, push, deployment or live DB access.

## Source findings and approved approach

One enabled() effective-control guard blocked reports and all existing calls; list hid tickets and cron skipped expiry. Reuse the existing isAutomationEnabledIgnoringPause helper only for current in-flight interactions and visibility. Keep report/new AE claim/parked requeue effective-gated. Retain hard-off 404 poll; the worker exits and its existing finally close can now settle a valid ticket.

Real SQL regressions demonstrated omitted ticket worker/attempt/profile binding, revoked worker AE claim and expired acknowledgment replay. Add current snapshot equality, deadlines and revocation guards, including parked requeue. Terminal retries never reopen browser work. Expiry can retire invalid handoff snapshots without changing a different queue snapshot; cron probes schema before independent cleanup. The AE desk disables only queued Claim and parked Resume during pause and explains the narrower hard-off cleanup behavior.

## Edge-case matrix

| Scenario | Expected observation | Evidence |
|---|---|---|
| EC-104 pause with owned focused gate | Visible, enabled:false, new work denied; existing poll/resume/resolved succeeds | New real PostgreSQL suite + unit tests |
| Hard-off environment or DB dial | Poll404 with unchanged lease; authenticated park releases lease, safe duplicate | New PostgreSQL suite |
| Foreign worker/attempt/profile ticket | Poll/mutation/AE claim409; queue lease and stage unchanged | New PostgreSQL suite |
| Revoked live/parked worker | No AE claim or parked requeue | New PostgreSQL suite |
| Expired lease/deadline replay |409, no state revival | New PostgreSQL suite |
| EC-53 separate three parks /48h /deadline | needs_human, exact exhausted/expired reason, handoff expired | New PostgreSQL suite |
| EC-58 repeated/new gate | Same gate idempotent, next resolved challenge creates a new ticket | New PostgreSQL suite |
| EC-86 AE owner | One claim winner; stale AE claim expires; worker park invalidates token | Existing handoff PostgreSQL transaction |
| No recruiting/submission changes | Stage/applied timestamps unchanged; submission actions refused | Both handoff PostgreSQL suites + existing service tests |
| Missing schema | Authenticated cron skips, review/core desk survives env-off | Cron and existing desk units |

## Tasks and acceptance

- [x] Source audit and design confirmation before runtime changes.
- [x] Unit RED before gate/cron changes; real PostgreSQL RED before binding/revocation/replay changes.
- [x] Minimal runtime/UI repair and deterministic narrow regressions.
- [x] Focused five-file run:51 passed, zero skipped; scoped ESLint exit0.
- [x] Save scoped plan, OpenSpec artifacts and evidence; strict OpenSpec validation.
- [x] Coordinating agent independent review and final serial full project gates.
- [x] Coordinating agent shared context/progress update and local commit after verification.

## Verification and evidence

See talentos-docs/C2.2_LIVE_HELP_SAFETY_2026-12-14.md. Root owns the loopback PostgreSQL cluster, current test settings, final heavy gates and commits. Tests create/drop only their own random schemas and use synthetic fixtures. Existing dated evidence is not a live qualification claim.

BMAD tooling note: the prescribed bmad-build render command was attempted once; uv --no-cache failed after retries fetching jinja2 from pypi.org because DNS/network was unavailable. This artifact follows the existing local plan structure; no claim that a new BMAD render/review passed. Existing owner authorization remains in force; no framework installation or network repair was attempted.
