# Design

## Context

Current source accepts NULL browser_policy as legacy manual preparation, and expired claim candidates bypass origin selection. The worker transport interprets an absent policy as its legacy LinkedIn flow. Origins alone cannot safely encode a new exclusive mode. Existing clients and manual workers must keep their default behavior.

## Contract

Use atsPreparationOnly?: boolean in claims and availability. Absent/false preserves the old contract; nonboolean is invalid. True requires advertised ATS preparation origins. Worker configuration TALENTOS_ATS_PREPARATION_ONLY=true is explicit, rejects malformed values/no ATS origins and omits submission origins.

On TalentOS, filter before mutation across both queued and expired candidate branches and existing eligibility: AI lane, ats_preparation policy, exact advertised origin, then current-policy/READY/BOUND/ceilings. Scope poll-triggered routing/recovery/discovery consistently; an opt-in poll must not run unrelated global legacy recovery. Excluded queue rows remain unchanged.

On the worker, reject any returned legacy/NULL, employer-submit, LinkedIn/Indeed, unadvertised or forged ATS policy before returning a usable claim or fetching facts/artifacts/opening a browser. Preserve exact policy keys, portal-host mapping and URL/origin binding. An older API may reject the unknown field; do not retry without it. If it ignores the field, local validation still refuses excluded work.

## Compatibility limits

This is a per-poll pickup boundary, not a persisted worker mode or staff-routing/UI guarantee. An excluded manual job may still be assigned to the same PC and wait for an appropriate legacy poll; it is not silently cancelled or migrated. No database migration is introduced. Existing ATS-origin validation can return 400 when the configured ATS control is off/paused; graceful paused idling is pre-existing separate behavior, not claimed fixed here. Unknown rollout, real lab access, portal scope and consent decisions remain open.

## Verification

Use RED-before-GREEN tests for the explicit option. Real PostgreSQL proves an eligible ATS row can lease past excluded queued rows. Excluded expired leased rows remain unchanged and retain the existing single-lease block; no second lease is granted until appropriate legacy reconciliation. Default/false still characterizes manual pickup. Exercise public poll fallback side effects. Worker tests capture request bodies, fail configuration before transport, accept valid bound ATS and reject excluded/forged old-server responses with no artifact/facts/browser call. Verify the actual CJS runner consuming compiled TS too. Review both sides independently before local commits.

Verified lease invariant: the existing one-active-lease-per-PC rule remains. An excluded expired lease can hold that PC until the appropriate existing worker/reconciliation path settles it. This option prevents wrong pickup; it does not silently settle or migrate excluded in-flight legacy work.

Independent review triage: worker port/DNS/length alignment was tightened only in the opt-in branch. Canonical reset/discovery/recovery now carry the optional poll scope, lock the posting and guard stale cleanup plus all later writes against a policy change. Three deterministic actual-PG boundary tests failed before this repair and all34 pass after it. Default calls add no scope lock/guard and retain existing behavior.
