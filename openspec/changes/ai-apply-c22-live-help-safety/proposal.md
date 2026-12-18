# Proposal

## Why

C2.2 EC-104 contradicts the existing Pause all promise: pausing hides an open browser handoff, blocks its worker and AE, and skips expiry. Source review also found missing ticket-to-attempt bindings and expired acknowledgment replays; isolated PostgreSQL regressions reproduced those gaps.

## What Changes

- Keep gate creation, new AE claims and parked-ticket resume on the effective environment + DB + no-pause gate.
- Let an owned, authenticated, current in-flight handoff finish during Pause all while the environment ceiling and DB dial remain enabled.
- Permit only authenticated terminal park/close and assigned staff cancellation/unresolved cleanup when the feature is hard-off; active actions and lease renewal remain disabled.
- Enforce ticket worker/attempt/profile binding, live deadlines and worker revocation; retain safe duplicate acknowledgments.
- Run scheduled expiry during pause/off when the handoff schema exists, and disable only new-work AE buttons during pause.
- Add deterministic unit and isolated PostgreSQL coverage, including independent park limits, without stage or submission writes.

## Capabilities

### New Capabilities

- `browser-handoff-safety`: Lifecycle safety for existing bound live browser help across pause, feature-off, expiry and retries. Existing runtime capability is being specified for the first time; `openspec list --specs` returned no canonical specs.

### Modified Capabilities

None.

## Impact

`browserHandoffService.ts`, browser-handoffs cron, three AE desk lines and narrow tests. No schema, protocol, recruiting-stage, portal-scope or worker implementation changes. Existing general queue/credential tests provide separate C2.2 evidence. Changes remain local; no push, deployment, live query, pilot or feature activation.
