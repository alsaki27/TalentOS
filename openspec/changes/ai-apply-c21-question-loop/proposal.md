# Proposal

## Why
C2.1 needs named proof of stale/equal approvals, held-report ordering, and the worker stop/next-job/fresh-facts sequence. Existing approval tests mock recovery callbacks and cannot alone prove canonical requeue.

## What Changes
- Add focused actual-service PostgreSQL and offline synthetic worker tests.
- Verify current candidate/global answer, binding and AE approval guards.
- Record precise EC-66/67 behavior and the actual-versus-planned ATS contact reason; record the owner's explicit choice to preserve current behavior and document the reason distinction.

## Capabilities
### New Capabilities
None. Test/evidence change with skip_specs:true; no runtime policy is introduced.
### Modified Capabilities
None. Any later owner-approved reason change must be recorded explicitly before implementation.

## Impact
Existing question/routing tests, sibling worker local-flow test, BMAD/OpenSpec records and verification/context files. No schema, deployment, production data or deferred reliability fixes.
