# Proposal

## Why

C0.2 proved that advertised ATS origins and an empty submission-origin list are not an exclusive worker mode. A NULL-policy manually queued LinkedIn request can still be leased. After initially accepting that limitation, the owner explicitly requested a fix if possible. Preserve existing working manual workers while isolating the updated ATS preparation workflow.

## What Changes

- Add an explicit optional atsPreparationOnly boolean to per-poll/availability requests, preserving absent/false behavior.
- Opt in through TALENTOS_ATS_PREPARATION_ONLY=true on the worker; require advertised ATS origins and reject excluded responses locally before browser/artifact/facts access.
- Filter excluded queue rows before mutation and scope poll-triggered discovery/recovery to supported ATS work.
- Verify both current-server selection and an older server ignoring the new request field.

## Capabilities

### New Capabilities

- ats-preparation-only-pickup: an opt-in polling boundary that retains default legacy behavior.

### Modified Capabilities

None; this is a new explicit option, not a reinterpretation of existing capability arrays.

## Impact

TalentOS queue/poll-triggered routing services and worker transport/configuration validation, their focused tests and docs. No schema, persisted exclusive worker mode, new portal, feature activation, final-submit change or deferred upload/Windows/CI repair.
