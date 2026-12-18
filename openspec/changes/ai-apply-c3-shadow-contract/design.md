# Design

## Context

Baseline: TalentOS d5f7b0267ffa26bd7cfa10f01d9c0dfe67f7139e; worker 249aa6880ae3bea27152063c46397f81887ba732. See proposal.md for motivation and the preserved December 13 C3.1/C3.2/C3.5 plan for scope.

The claim builder is src/server/services/browserWorkerQueueService.ts::claimBrowserQueueJob. Existing ai_apply_agent_settings stores mode, auto_min_confidence and hourly call cap; it has no rounds/minutes fields. The worker's proposeNavigation callback previously existed on every claim, and CJS wiring checked only its environment flag. scripts/form-navigator.cjs already records metadata with executionCount:0.

## Goals / Non-Goals

Establish explicit optional-compatible claim permission, disabled runtime budget sentinels and source-backed answer-step evidence. Preserve candidate/job/profile/PDF binding and the existing preparation pipeline. Do not add rounds/minutes storage or positive operational values, any action executor, C3.3 execution telemetry, C3.4 repetition/escalation, or C3.6 live evaluation. OD-3 remains unanswered.

## Decisions

1. Add a navigator-specific helper to aiApplyAgentSettings. Catch only its settings lookup, normalizing missing/unreadable/malformed data to off; do not alter the shared agent getter or swallow queue failures. Use the already-read pause state and currentBrowserPolicy eligibility to preserve queue boundaries. Sending no fields was considered but would retain ambiguous worker permission.
2. Server runtime emits maxRounds:0 and maxMinutes:0. minConfidence comes from the validated existing nullable setting. These are disabled sentinels expressly allowed by C3.1, not OD-3 operational choices. Adding schema/configuration now was rejected because operational policy remains unresolved.
3. Worker transport parses off/shadow only and freezes the resulting contract. Missing/malformed/unknown/non-shadow contracts normalize to off. Non-ATS claims and absent local feature ceiling also normalize to off. The CJS runner repeats the ATS/flag/positive-shadow gate before supplying a client, covering injected/older claim implementations.
4. Positive values exist only in synthetic parser/transport fixtures. They prove compatibility and transport validation, not per-round/time/confidence enforcement. No C3.4 budget enforcement or execution path is introduced.
5. Preserve proposal validators, twelve-action maximum, labels-only model, approved-fact references and zero-execution shadow handler. Invalid proposal handling keeps the ATS stop reason. Keep owner-accepted missing_required_answers unchanged.
6. C3.5 remains coverage/evidence. Matcher callers are the dispatcher and answerMatcherBatch. The batch offers AE reuse only in suggest mode at confidence >=0.92; sensitive global answers are refused. The matcher wrapper supplies no applyAuto callback. Drafter uses autoAllowed:false, no applyAuto, cited AE form prefill and confirmation gates. Record missing matcher automatic business-action integration as a separate follow-up, rather than building it here.

## Risks / Trade-offs

- Existing enabled workers now stop requesting proposals for zero/absent contracts. This is intentional fail-closed groundwork; ordinary preparation and original stop reasons remain usable.
- Shadow is represented but no operational rounds/minutes are configured. Do not describe this as active shadow collection, an executing ladder, or completion of OD-3/C3.4.
- Claim permission does not redesign the existing navigator endpoint or add execution telemetry. Existing server-side lease, portal and agent controls remain in force.
- Synthetic positive fixtures are not live PC or pilot evidence. C0.1 and physical rollout qualification remain separate.

## Migration Plan

No database migration, dependency, live switch, push or deployment. Keep changes and any later reviewed commits local. Rollback the scoped source changes or retain off mode; no production action is performed by this chunk.
