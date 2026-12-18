# Proposal

## Why

Verified main-database metadata contains both the original queue result CHECK and its parked-aware replacement. The original permits empty results only for queued/leased rows, so a real CAPTCHA park fails despite the intended migration 170 contract. Existing minimal handoff fixtures did not include the original migration 145 constraints.

## What Changes

- Add one guarded migration 186, removing only the exact obsolete result check after validating the exact parked replacement.
- Bound table-lock and statement time; fail closed on drift, missing/unvalidated replacement or unexpected table inheritance.
- Add isolated PostgreSQL regressions using the actual historical migrations, and record the precise backup/apply boundary.

## Capabilities

### New Capabilities

- `queue-park-result-constraint`: Preserve the established queue result invariant while removing an incompatible duplicate CHECK.

### Modified Capabilities

None.

## Impact

One existing table constraint is removed. No row, column, index, trigger, function, control, recruiting-stage, worker or application runtime change is part of this migration. Main execution is owned by the coordinating agent after scoped backup and verification; local development does not itself claim execution or deployment.
