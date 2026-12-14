---
title: C3 default-off navigator contract and answer safety evidence
type: feat
created: '2026-12-14'
status: done
baseline_revision: 'd5f7b0267ffa26bd7cfa10f01d9c0dfe67f7139e'
worker_baseline_revision: '249aa6880ae3bea27152063c46397f81887ba732'
route: full
risk: medium
review: quick
context:
  - AGENTS.md
  - docs/ai-auto-apply/CONTEXT.md
  - docs/ai-auto-apply/reference/architecture-plan-2026-12-13.md
  - openspec/changes/ai-apply-c3-shadow-contract/design.md
---

<frozen-after-approval reason="Owner explicitly authorized the remaining local Day 1-2 engineering/testing; parent approved this bounded C3 design before runtime edits. No new user permission checkpoint is required.">

## Intent

Trace C3.1, C3.2 shadow only, C3.5, G5/G6, EC-64/68/69/70/71/79 and the zero-final-submission invariant. Add explicit claim-bound shadow permission with default-off compatibility and retain zero action execution. Verify existing matcher/drafter boundaries; record any missing automatic caller as a separate follow-up.

## Boundaries

Preserve the TalentOS system-of-record and separate Windows/Brave preparation-worker design. Keep existing recruiting stages, Ready/BOUND/PDF/profile/answer bindings and owner-accepted missing_required_answers behavior. All operational rounds/minutes remain zero. No schema, positive configuration, active executor, C3.3 action telemetry, C3.4 ladder enforcement/escalation, live enablement, push or deployment. OD-3 values remain unresolved. Model summaries stay labels/reference-only; no credentials or candidate values are introduced.

## Current Source Findings

- T browserWorkerQueueService.ts::claimBrowserQueueJob is the real claim builder; W proposeNavigation was previously always present and CJS used only a local flag.
- Existing agent settings has mode/confidence/hourly cap, no rounds/minutes. New navigator-specific helper must catch only its own read and preserve ordinary queue errors.
- W form-navigator CJS/TS validators already restrict actions/references/roles/labels and cap proposals at 12; requestNavigatorShadowProposal records metadata with executionCount:0 even for response mode auto.
- Matcher callers: answerMatcherBatch (AE reuse >=0.92 in suggest mode), dispatcher handleAnswerMatcher. No applyAuto callback is passed by runAnswerMatcher. Drafter dispatcher path creates cited AE-review proposals; runAnswerDrafterAgent uses autoAllowed:false and no applyAuto.

## Acceptance Matrix

| Scenario | Required observable result | Evidence |
|---|---|---|
| Current ATS AI claim + valid shadow setting/ceiling | Explicit shadow mode, zero rounds/minutes, existing nullable confidence | navigatorBudget + navigatorClaim |
| Missing/unreadable/malformed setting, pause, env absent, ineligible claim | Off budget; ordinary preparation remains usable | navigatorBudget + navigatorClaim |
| Unrelated queue error | Original error propagates | navigatorClaim |
| Missing/malformed/non-shadow worker contract | Navigation off; facts still usable | worker parser/transport |
| Zero budget or local flag absent | No model HTTP request/client | worker transport/CJS runtime |
| Non-ATS claim even with synthetic permission | No navigator client | CJS runtime |
| Shadow or advertised auto proposal | Zero executed actions and no form mutation | test-form-navigator |
| Invalid 13-action proposal | Refusal; original ATS stop reason remains | test-form-navigator |
| Matcher confidence 0.919/0.92 | No AE proposal / one AE proposal | answerMatcherBatch |
| Sensitive global answer even at confidence 1 | Rejected | answerMatcher |
| Drafter output | Existing evidence/AE confirmation gates; never auto | answerDrafter, answerDraftPrefill, runner |

</frozen-after-approval>

## Code Map

T: src/server/services/aiApplyAgents/aiApplyAgentSettings.ts (new helper only), browserWorkerQueueService.ts (claim import/payload only); navigatorBudget.test.ts, navigatorClaim.test.ts, answerMatcher.test.ts, answerMatcherBatch.test.ts. Root owns credentials elsewhere in the same queue service.

W: src/applications/form-navigator.ts/.spec.ts, dedicated-browser-worker.ts/.spec.ts; scripts/form-navigator.cjs, run-dedicated-worker.cjs, test-form-navigator.cjs and test-dedicated-worker.cjs. No handoff/credential/harness files are owned here.

## Tasks and Verification

- [x] Capture RED before implementation: helper16 failures; worker parser/transport24 failures; CJS absent-contract client invokes once instead of zero.
- [x] Implement and narrowly verify T helper/attachment and W parser/transport; attachment-omission mutation produces7 failures/1 pass, then restored.
- [x] Add C3.5 threshold/global matrix and verify the focused T7 files/67 tests.
- [x] Verify final CJS ATS client gate after its specific RED, invalid-proposal preservation, and complete required wiring/quality/eval/OpenSpec checks.
- [x] Root independent review, full gates, final status/evidence update and local commit. Never infer deployment or real-PC readiness.

Use the exact commands and evidence in talentos-docs/C3_SHADOW_CONTRACT_2026-12-14.md. Root coordinates heavy gates after source freeze. Positive budgets are synthetic fixtures only; parser permission is not C3.4 budget enforcement. Source-backed no-auto caller gap is a separate follow-up, not a reason to silently add automatic answer mutation.

Fresh narrow result: T67, worker Jest113, worker CJS27; wiring6 flows; fixture quality12 agents; deterministic offline evaluation585 and output contract PASS; strict OpenSpec PASS. Root integration/review task remains pending.
