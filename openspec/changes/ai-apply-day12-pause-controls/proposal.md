# Proposal

## Why

The approved C0.3 contract says Pause all stops new AI work and permits a pre-existing leased result. Real PostgreSQL regressions reproduced two violations: polling a paused queued AI job marks it failed; a valid DB-only-pilot leased result is rejected after pause.

## What Changes

- Preserve paused queued AI-lane rows before candidate mutation.
- Accept valid existing leased results through pause while retaining actual DB-pilot scope, ceilings, switches, READY/BOUND, authentication and expiry checks.
- Add real database and cached-control regressions; record read-only deployed ceiling evidence separately from unobserved DB switch state.

## Capabilities

### New Capabilities

- ai-apply-pause: executable requirements for the existing approved pause behavior.

### Modified Capabilities

None; no canonical OpenSpec capability existed for this behavior.

## Impact

Three existing services, focused tests and development evidence. No schema, API field, recruiting-stage, live switch or worker runtime change. The three deferred reliability repairs remain separate.
