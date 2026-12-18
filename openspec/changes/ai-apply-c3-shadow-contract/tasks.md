# Tasks

## 1. Claim contract

- [x] 1.1 Read current settings/claim source and implement the navigator-only fail-closed helper with disabled runtime budgets; verify navigatorBudget.test.ts (16 passed).
- [x] 1.2 Attach the contract to actual claim output while preserving queue errors and current ATS eligibility; verify navigatorClaim.test.ts (8 passed, attachment omission mutation produced 7 failures).
- [x] 1.3 Document disabled sentinels and unresolved OD-3 values in design.md and talentos-docs/C3_SHADOW_CONTRACT_2026-12-14.md; compare against current source.

## 2. Worker shadow boundary

- [x] 2.1 Add strict optional-compatible parsing and transport gating; verify form-navigator.spec.ts plus dedicated-browser-worker.spec.ts (113 passed).
- [x] 2.2 Verify final CJS ATS/local-flag/positive-shadow client gate and unchanged zero-execution proposal guards with node --test scripts/test-form-navigator.cjs scripts/test-dedicated-worker.cjs; preserve original ATS reason on invalid proposals.
- [x] 2.3 Deliver sibling worker scope/evidence documentation that distinguishes positive synthetic fixtures from operational configuration.

## 3. Answer-step safety evidence

- [x] 3.1 Verify 0.919 refusal/0.92 AE-proposal acceptance, auto-mode nonapplication and sensitive global-answer refusal with answerMatcherBatch.test.ts and answerMatcher.test.ts.
- [x] 3.2 Map matcher/dispatcher/batch and drafter/AE-form callers; document the separate missing matcher applyAuto integration follow-up without implementing it; verify existing drafter/prefill/runner cases in the focused 67-case run.

## 4. Integration verification

- [x] 4.1 Run strict OpenSpec validation and agent wiring/fixture/eval-output checks, preserving exact results in the evidence record.
- [x] 4.2 Root completes independent review, required full project gates and local evidence/context closure; record skips/blockers and leave C0.1/physical rollout/OD-3 separate.

## Workflow follow-up

- Keep all reviewed commits local. No push, deployment, feature activation or pilot.
- Any positive settings/schema, non-shadow executor, C3.3 executed telemetry, C3.4 ladder budgets/escalation and C3.6 evaluation require separate authorized work and applicable OD-3 decisions.
