# C3 navigator contract and answer-step evidence

Recorded 2026-12-14. Scope: C3.1, C3.2 shadow only and C3.5 coverage on the attached local Day 1-2 branch. Start heads: TalentOS d5f7b0267ffa26bd7cfa10f01d9c0dfe67f7139e; worker 249aa6880ae3bea27152063c46397f81887ba732. Focused implementation checks below have passed; root review/full integration gates and local commit closure remain pending.

## Claim contract

The actual TalentOS claim builder, claimBrowserQueueJob in src/server/services/browserWorkerQueueService.ts, now returns navigatorMode and navigatorBudget. The settings source remains ai_apply_agent_settings through a new navigator-specific helper in aiApplyAgentSettings.ts. No table, column, dependency or live configuration was added.

| State | Returned permission |
|---|---|
| Current supported ATS AI claim, feature ceiling on, valid existing shadow setting, not paused | shadow; maxRounds:0, maxMinutes:0; minConfidence from the existing validated nullable setting |
| Missing/unreadable/malformed setting; off/suggest/auto; absent environment ceiling; Pause all; ineligible/manual/unbound/excluded claim | off; maxRounds:0, maxMinutes:0, minConfidence:null |

Zero rounds/minutes are disabled sentinels permitted by C3.1. They deliberately configure no operational model requests. Nullable confidence preserves the unanswered threshold rather than inventing one. Settings failures are caught only inside the new navigator helper; queue failures still propagate. CurrentBrowserPolicy and the AI/ATS lane determine eligibility after existing queue/lease/binding work.

## Worker boundary

The TypeScript transport freezes a strict off/shadow contract; absent old-server fields and malformed/unsupported modes become off while facts/PDF/preparation remain usable. Rounds/minutes must be finite, nonnegative safe integers; confidence is null or a finite number in [0,1]. Direct navigator requests require an ATS preparation claim, local TALENTOS_FORM_NAVIGATOR_ENABLED=true, explicit shadow mode, positive rounds/minutes and a non-null threshold. The CJS runner repeats the ATS/local-flag/positive-shadow permission gate before supplying its navigator client.

All positive budgets are marked synthetic parser/transport fixtures. No positive runtime settings/storage, repeated-round/time/confidence enforcement or escalation is implemented. C3.4 is still separate and OD-3 remains unanswered. Existing shadow proposal handling continues to validate actions and return executionCount:0, including when a response advertises auto. It never mutates controls, uploads or clicks. Invalid/13-action proposals keep the original ATS stop reason; the owner-accepted missing_required_answers behavior is unchanged.

## C3.5 source-backed wiring and limitation

- Matching: aiApplyOutboxDispatcher::handleAnswerMatcher calls runAnswerMatcher for worker-result questions; answerMatcherBatch calls it for the existing AE reuse proposal path. The batch exposes suggestions only in suggest mode at confidence >=0.92, with exact supplied values/options. Tests now name 0.919 refusal and 0.92 acceptance.
- Sensitive/global boundary: guardAnswerMatches refuses a global answer for identity, eligibility/visa, EEO and salary questions even at confidence1. Candidate-scoped approved facts are a different path; these tests do not claim every personal approved fact is universally refused.
- Drafting: dispatcher handleAnswerDrafterAfterMatch calls runAnswerDrafterAgent only for unmatched questions. The wrapper has autoAllowed:false and no applyAuto callback. Existing drafter guards require supported citations/options, strip personal unverified values/citations, and set needsCandidate. Existing AE assist/automation desks open the cited draft in the answer form; canSaveAiApplyAnswerDraft enforces candidate confirmation where required. Opening a draft is not approval or an answer save.
- Separate follow-up C3.5-F1: runAnswerMatcher has no applyAuto business-action callback. Its auto-mode setting does not implement automatic answer application; batch deliberately produces no AE reuse proposal for auto mode. Current wiring proves callers and proposals, not an active automatic match ladder step. Do not silently add that caller here. Any later integration must enforce >=0.92 and all sensitive-class/approved-source/binding/AE rules before a new automatic mutation path exists.

## Focused verification

Tests were written before runtime edits. RED: navigator helper16 failures for missing implementation; worker parser/transport24 failures; CJS missing-contract permission called once instead of zero. An attachment-omission mutation reproduced7 failures/1 pass, then was restored. A further explicit non-ATS client case failed once before the ATS gate was added. No mutation remains.

| Command | Fresh result |
|---|---|
| npx.cmd vitest run src/test/ai-apply-agents/navigatorBudget.test.ts src/test/ai-apply-agents/navigatorClaim.test.ts src/test/ai-apply-agents/answerMatcher.test.ts src/test/ai-apply-agents/answerMatcherBatch.test.ts src/test/ai-apply-agents/answerDrafter.test.ts src/test/ai-apply-agents/answerDraftPrefill.test.ts src/test/ai-apply-agents/runner.test.ts | 7 files, 67 passed, zero failures/skips |
| Worker npx.cmd jest --runInBand form-navigator.spec.ts dedicated-browser-worker.spec.ts | 2 files, 113 passed, zero failures/skips |
| Worker node --test scripts/test-form-navigator.cjs scripts/test-dedicated-worker.cjs | 27 passed, zero failures/skips; tmp/c3/navigator-runtime.log |
| node scripts/check-ai-apply-agent-wiring.mjs | PASS: 6 required flows have subscriptions, handlers, expected events and producers |
| node scripts/check-ai-apply-agent-fixture-quality.mjs | PASS: all 12 agents meet fixture-quality rules |
| npx.cmd --offline tsx scripts/eval-ai-apply-agents.ts, then node scripts/check-ai-apply-agent-eval-output.mjs tmp/c3/offline-eval.log | 585 deterministic synthetic fixtures passed; output/targets passed; no live inference/provider calls |

The output-check script was first invoked without its required log argument and failed with evaluator log missing. The corrected command above uses a freshly generated offline log. This was a command invocation error, not a model evaluation failure.

Strict OpenSpec validation passed for ai-apply-c3-shadow-contract. Root review/full gates are recorded separately when executed. No real PC/profile/employer/model was used and no live feature was activated. This is not C0.1 qualification, three-PC readiness, a pilot, C3.3/C3.4/C3.6 completion or an OD-3 decision. All changes/commits remain local; no push or deployment.

Root closure: independent review and required serial engineering gates are recorded in DAY12_LOCAL_DELIVERY_2026-12-14.md (TalentOS talentos-docs or worker docs/ai-auto-apply). Local commit closes implementation only; actual browser/liveCI/formatting qualification limits remain explicit. Main migration186 is separately applied/verified in MAIN_DB_M186_2026-12-14.md/json. No push/code deployment.
