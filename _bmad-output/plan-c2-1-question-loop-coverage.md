---
title: C2.1 question-loop coverage
type: chore
ticket: ''
created: '2026-12-14'
status: done
baseline_revision: '10dfe1033c8fdeb7fac6ddca22c4bd5b7f81b9e7'
worker_baseline_revision: 'eae29352d7d9a0d7ceae2e412e57468d9b3ab9e4'
route: full
route_source: auto
risk: low
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
context:
  - AGENTS.md
  - docs/ai-auto-apply/CONTEXT.md
  - openspec/changes/ai-apply-c21-question-loop/design.md
---

<frozen-after-approval reason="Owner explicitly started the next saved C2.1 chunk; test-only intent is authorized. The ATS contact reason choice remains pending and cannot be invented.">

## Intent

**Traces:** C2.1; G4; G8; EC-59, EC-60, EC-61, EC-62, EC-63, EC-65, EC-66, EC-67; INV-9; INV-11; INV-12.

**Problem:** Current component tests establish approvals and generic recovery but do not explicitly prove stale/equal approval refusal, report ordering or the worker's complete stop/next-job/fresh-facts sequence. A fake recovery callback is not actual requeue evidence.

**Approach:** Add narrow actual-service/PostgreSQL and synthetic-worker behavior tests, map the existing approval/global-answer coverage, and document existing unanswered/ambiguous-reply behavior. Success is a named executed check for each applicable C2.1 scenario, with exact contract gaps preserved rather than silently accepted.

## Boundaries & Constraints

**Always:** Preserve current architecture, Ready/BOUND checks, candidate/job/profile/approved-PDF/answer bindings, real recovery services, one active lease per PC and human final Apply. Use synthetic loopback data/pages only, keep credentials/answers out of logs, and distinguish worker fake-API contract evidence from actual TalentOS services. Scope remains one C2.1 chunk.

**Never:** Change runtime, schema, recruiting stage, feature controls, reminder/expiry, consent, active navigator or auto-approval policy without a verified failure and explicit applicable authorization. Do not repair the deferred upload/Windows/CI issues or C2.2 EC-104. No push, deployment or live pilot.

## I/O & Edge-Case Matrix

| ID | Scenario/state | Observable result |
|---|---|---|
| EC-59/61 | Approved candidate/global answer, candidate override | Worker uses supplied current approved answer; zero final submissions |
| EC-60 | Required question lacks approved answer | Exact question stop is acknowledged; next candidate can run; no submission |
| EC-62 | Approved fact older than or equal to stop report | No fresh queue request or lease; current held run stays unchanged |
| EC-62 control | Approval strictly newer than report | Actual recovery makes one fresh request; claim receives approved answer |
| EC-63 | Two held runs, insertion order opposite report order | Oldest report resumes first; worker-scoped recovery queues one successful run per request; subsequent flow can recover the next |
| EC-65 | Missing approved required email | Owner chose preserve/document current generic ATS reason; both existing codes use AE answers. Keep actual/strict-RED evidence and runtime unchanged |
| EC-66 | No candidate reply | Document viewer-filtered, newest-first, capped followup list; no invented question reminder/expiry |
| EC-67 | Unanswered-only or ambiguous/invalid reply | Existing guard/AE rules prevent answer save/requeue; explain prompt-level ambiguity versus deterministic validation |

</frozen-after-approval>

## Code Map

- `src/server/services/aiApplyStaffRecovery.ts:60-78`: actual strict reviewed_at > completed_at, report ordering and worker-scoped break. Read-only unless a genuine defect is separately authorized.
- `src/test/services/aiApplyRoutingLocalDb.test.ts`: reuse isolated-schema transport and resetFixture/ATS fixtures; add named EC-62/63 tests without contaminating shared bulk-reset fixtures. Approved-answer/claim/result services remain real. Name each wrong production change caught; use explicit timestamps and reversed insertion order.
- `src/test/services/aiApplyTicketAnswersLocalDb.test.ts`, `aiApplyTicketAnswersBatch.test.ts`: existing approval/global-answer gates; the former mocks afterAiAnswerApproval, so do not call its callback count real requeue evidence.
- `src/test/ai-apply-agents/candidateQuestionLoop.test.ts`, `factReplyParser.test.ts`, `factAgentServices.test.ts`, `candidateReplyGmailSync.localDb.test.ts`: current binding/quote/options/AE guard evidence. Add minimal unanswered-only/low-confidence/ambiguous-boolean refusal cases where absent, without runtime edits.
- Sibling worker `scripts/test-talent-os-local-flow.cjs`: add a synthetic ATS stop -> accepted report -> next candidate -> synthetic newer approval -> new claim/facts revision -> filled answer case. Actual server freshness/order is proven separately in PostgreSQL. Require zero submits and no real employer/profile/key.
- Worker `scripts/run-dedicated-worker.cjs`, `existing-chrome.cjs`: existing confirmed-report/next-job/lock-switch guards; do not equate PC available with destroying its retained Chrome connection.
- `talentos-docs/C2.1_QUESTION_LOOP_2026-12-14.md`: named evidence map plus exact EC-65/66/67 findings. Mirror a concise worker record/context pointer only.

## Tasks & Acceptance

- [x] Add/verify EC-62 stale/equal/newer actual-service PostgreSQL cases and EC-63 report-order/one-worker recovery cases.
- [x] Add/verify the real synthetic worker stop/next-job/fresh-facts scenario and relevant existing lock/transport gates.
- [x] Add narrow missing AE-refusal cases if required; run existing parser/approval integration gates.
- [x] Resolve only the pending EC-65 reason question from the owner; otherwise keep qualification explicitly pending. Actual ATS probe returned missing_required_answers with Email address; strict missing_verified_contact expectation failed. Neither path filled, uploaded or submitted.
- [x] Write source-backed EC-66/67 behavior and named EC mapping; leave actual lab/pilot and C0.1 qualification open.
- [x] Independently review, run required focused suites/type/lint and full project unit commands serially, save scoped local commits and stop before C2.2.

## Implementation Notes

Owner approval already covers this saved test chunk, so no repeat framework approval prompt. Existing behavior may pass new tests immediately; do not manufacture a production change to satisfy RED. A controlled ignored test-only mutation probe may demonstrate that a stale-filter/order regression is caught; never retain a production mutation. The only pending behavior question is the existing ATS contact code; root is asking asynchronously while independent tests proceed.

Root owns the fresh loopback PostgreSQL cluster and lifecycle. Settings are in TalentOS `tmp/c21/local-db.json`; construct the local DSN only in a child test environment, never print it or use any inherited DATABASE/NEON/SUPABASE value. Do not stop root's cluster. Run narrow tests during development; root coordinates final heavy gates serially. Root also owns final evidence/context/progress/commits. No need to repeat framework installation or baseline/pilot checks.

## Plan Change Log

## Review Triage Log

Quick lens: zero findings. No implementation patch required. Root checked source-backed EC66/67 nuances and final outputs. The pre-existing EC65 reason distinction is explicitly accepted by the owner; current runtime stays unchanged.


## Verification

- TalentOS: complete changed routing DB file plus aiApplyTicketAnswersLocalDb, Batch, candidateReplyGmailSync.localDb with the dedicated local setting; no DB skips. Run changed/refusal/parser unit suites, scoped ESLint and typecheck. Root runs full npm test serially before closure; no Next build needed if runtime is unchanged.
- Worker: fresh build; `npm run test:local-ai-apply-flow`; relevant runtime/transport/lock cases using synthetic boundaries only. Root runs complete Jest; avoid deferred actual Windows cases.
- Read default and JSON outputs, check exact scenarios and exit codes, diff against both full baseline revisions, validate strict OpenSpec, and verify no runtime, golden, schema, live config or deferred path changed. Root commits only after review and fresh evidence.

Owner decision (2026-12-14): "Yes—keep it unchanged and document the difference (recommended)". This authorizes the frozen EC65 expectation amendment only; no other architecture decision or runtime change is implied.

Fresh final evidence: focused100/no skips, unit2987/406skips/no failures, worker16+32+3+141 pass, typecheck/lint pass. See talentos-docs/C2.1_QUESTION_LOOP_2026-12-14.md. Later chunks remain pending.
