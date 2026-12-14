---
title: C4 credential reuse and explicit rejection
type: fix
created: '2026-12-14'
status: in-progress
baseline_revision: d5f7b0267ffa26bd7cfa10f01d9c0dfe67f7139e
worker_baseline_revision: 249aa6880ae3bea27152063c46397f81887ba732
route: full
risk: medium
review: quick
---

## Intent and authorization

The owner requested all remaining Day 1-2 engineering and local synthetic labs in this turn, superseding the earlier one-chunk stop. Implement C4.1/C4.2 within the existing architecture: candidate/site/active-lease credentials, pending sign-up, confirmed reuse, explicit rejection -> invalid version and AE attention; CAPTCHA and timeout preserve state. Keep no-push/no-deployment and unanswered OD decisions. Existing credential versions already support worker_signup/pending/confirmed/invalid; no schema or portal expansion is required.

## Verified starting gap and design

Only pending AE credentials were invalidated. Confirmed versions and the legacy worker vault did not participate. Keep existing sign-up/save/ledger behavior. Materialize the current legacy ciphertext as an opaque worker_signup version on retrieval, with a ciphertext-derived idempotency key, then return the existing optional versionId/source fields. Require current request/worker/candidate/site retrieval evidence before accepting an outcome, including reuse from an older application. Invalidation clears confirmed_at, records an audit and deletes only an exactly matching legacy mirror. Missing/changed versions fail closed before decryption. No passwords enter list/save responses, logs, prompts or notices; the private no-store active-lease GET intentionally supplies the worker password.

The existing retention rule is one confirmed plus two nonconfirmed versions, not indiscriminately the newest three. Legacy materialization uses the original latest-confirmed ranking. A stale legacy version pruned in favor of newer confirmed history produces controlled 409 before decryption; newer history is not deleted to serve it. Worker/recovery capture history is not retroactively reconstructed; materialization is on retrieval. An older server that omits versionId cannot support version invalidation through this client; it still stops on explicit rejection.

## Tests and acceptance

- [x] Observe RED for confirmed AE invalidation, stable worker version, older-ticket reuse and worker explicit rejection.
- [x] Add candidate/site/no-retrieval/CAPTCHA/timeout negatives and real routing for all five EC-51 reasons plus stored_password_failed; preserve stages and zero submission rows.
- [x] Reproduce review P1 (prune deletes returned version) and concurrent-delete audit failure; verify repairs.
- [x] Final independent reinspection, full project/DB/runtime gates, type/lint/build and strict OpenSpec validation.
- [x] Record final evidence and scoped local commits; no push/deploy.

## Review log

Independent review found P1: pruning could remove the returned legacy version before its audit. A deterministic PostgreSQL test failed with FK violation. An initial served-identity prioritizing variant was added, but final cross-flow review proved it could delete a newer verified worker_reset and NULL its completed recovery link. The variant is now removed; the original latest-confirmed policy remains, with a controlled 409 for stale legacy retrieval. Review also identified a concurrent-pruner window. A second deterministic hook deletes the version before audit; audit now selects/locks the current version while inserting, and missing/invalidated versions return controlled 409 before decryption. Both regressions passed after repair. A concurrent deletion after a successful read can still cause a later outcome to conflict; that is a safe retry/escalation, never silent invalidation of a different version.

## Verification boundaries

browserWorkerCredentialRejectionLocalDb uses actual PostgreSQL credential SQL with an explicitly injected active-lease boundary, so it is not READY/BOUND qualification. Existing queue/routing suites separately verify real lease/Ready/PDF/profile checks. EC-51 cases use real route/claim/result/projection services against throwaway PostgreSQL. Worker DOM tests intercept all traffic and exercise the real adapter. Root coordinates serial broad gates after source freeze. Raw evidence lives in tmp/day12-remainder/c4-*.

## Final cross-flow correction

Two deterministic RED cases proved that the served-identity priority deleted newer confirmed worker history and a verified worker_reset with a completed recovery link. The test fixture loads real migration 177 and its ON DELETE SET NULL foreign key; lease/crypto injection remains explicit. Restore only original pruning; leave getter selection and Day 3 recovery policy unchanged. Both conflict cases now assert 409 before decrypt and preserve the newer credential/link. Full changed SQL file 11 plus old vault 2 passed, zero skips/failures; logs c4-crossflow-red.log and c4-crossflow-green.log.

- [x] Reproduce newer-history/reset-link regression, restore original latest-confirmed pruning and verify 13 focused cases.
- [x] Parent scoped review and corrected-source serial gates: unit 3,041 passed/452 skipped/0 failed; 27 local DB suites 390 passed/1 owner-blocked browser skip/0 failed; typecheck and scoped lint exit 0. Logs: post-crossflow-unit, post-crossflow-db, post-crossflow-typecheck.log, post-crossflow-lint.log.
- [x] Parent recorded the separate local follow-up commit 29f917d. No push/deploy or main database writes.

## Credential transport compatibility follow-up (14 December 2026)

The owner explicitly requests fixing the known compatibility issue before they deploy/test the main site, and asks for an updated worker ZIP and team test instructions. This is a bounded correction to C4, preserving the existing system. Earlier no-push/no-code-deployment remains; this step prepares verified local code and instructions, not a main-site activation.

Reproduced root cause: getBrowserWorkerCredential returned worker_signup, outside old/current transport allowlists. The server omits only that optional wire source, preserving versionId, stored provenance and audit. Existing AE sources must remain because pending AE promotion uses them. The new worker additionally accepts explicit worker_signup and rejects non-string source coercion. No schema, credential-selection/pruning, consent, stage, final-submit or portal policy change.

- [x] Capture service RED for pending and confirmed legacy credentials; worker RED for worker_signup and non-string source.
- [x] Apply the minimal API/client correction and pass service/route plus real loopback SQL regressions.
- [x] Pin exact old source and import closure; compare old/current public transports against synthetic actual-service captures with version-bound outcomes.
- [x] Finish fresh combined gates, independent review, checksum-verified ZIP and team test guide; scoped local commit records this follow-up, no push/deployment.
