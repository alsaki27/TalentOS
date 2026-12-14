# Proposal

## Why

C3.1 lacks an explicit claim permission/budget contract: the worker currently offers the navigator callback based on its environment flag alone. Day 1-2 needs default-off groundwork and proof that shadow proposals execute zero actions while OD-3 remains unanswered.

## What Changes

- Add explicit shadow/off mode and a budget to claims; zero runtime rounds/minutes are disabled sentinels, not selected OD-3 operational values.
- Read the existing navigator setting through a bounded fail-closed helper; missing/unreadable/malformed settings, Pause all, absent environment ceiling and ineligible claims keep navigation off while core preparation continues.
- Parse older/malformed worker claims as navigation off and require ATS preparation, local ceiling and explicit positive shadow permission before requesting a proposal. No active executor or positive runtime configuration is added.
- Strengthen C3.5 threshold/sensitive-global-answer coverage and record the missing matcher auto-business-action caller as a separate follow-up.

## Capabilities

### New Capabilities

- `navigator-claim-policy`: Claim-bound, fail-closed navigator permission and disabled-budget compatibility for preparation workers.

### Modified Capabilities

None. C3.5 coverage characterizes existing answer behavior; it adds no automatic application capability.

## Impact

TalentOS navigator settings helper and queue claim payload; sibling worker transport/parser/client gates and synthetic tests; BMAD/OpenSpec/evidence records. No schema, runtime dependency, recruiting-stage change, model action executor, live control enablement, push or deployment. OD-3 operational settings, C3.3 execution telemetry, C3.4 escalation and C3.6 evaluation remain outside this chunk.
