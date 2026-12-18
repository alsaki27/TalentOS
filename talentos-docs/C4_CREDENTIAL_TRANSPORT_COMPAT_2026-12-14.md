# C4 credential transport fix — 14 December 2026

Owner request: fix the discovered credential compatibility issue before their main-site deployment/test; provide the updated worker ZIP and team instructions. This is a bounded compatibility correction, preserving the current system. Nothing was pushed or deployed; no main DB, browser or automation setting was changed.

## Root cause and repair

getBrowserWorkerCredential returned source=worker_signup for materialized legacy credentials, but exact old 0a92e89 and the current pre-fix worker rejected that label. Updating only new workers would leave older PCs exposed. The API now omits only this optional wire source, preserving versionId, internal worker_signup and audit evidence. Existing ae_signup/ae_reset/ae_login wire sources remain because pending AE promotion uses them. The new worker also accepts explicit string worker_signup and rejects malformed/non-string source coercion.

No lease/site/audit-before-decryption, credential selection, retrieval-bound outcome, reset/pruning, schema, stage or human-final-action behavior changed. New portals/consent/rollout decisions remain unanswered. This compatibility fix needs no new DB migration; main migration186 was the earlier separate completed exception.

## Fresh verification

| Check | Result |
|---|---|
| Server RED | 2 expected failures for pending/confirmed legacy wire source |
| Actual service plus GET route | 13 passed; no-store/private and AE provenance preserved |
| Real disposable loopback credential SQL | 13 passed, 0 skipped/failed; stored worker_signup, invalidation, reset/history/link preservation and binding guards |
| Complete TalentOS unit suite | 3,045 passed, 452 conditional skips, 0 failed |
| TalentOS typecheck | Passed |
| Focused lint for changed service/tests | Passed, no warnings/errors |
| Fresh TalentOS production Next build | Passed on the corrected source; project build skips its own lint phase, separately scoped lint above passed |
| Worker full Jest | 187 passed, 0 skipped/failed |
| Parent fresh worker build and affected runtime/CI/ATS/employer tests | Passed; 71 checks, 0 skipped/failed |
| Exact old/current public credential transport | 8 passed with pinned captures and 8 passed with fresh actual-service captures; included within the 71 check set |
| Extracted source ZIP build | Passed using the existing tested dependency installation via an explicit local verification junction |
| Extracted ZIP offline tests | 16 passed, 0 skipped/failed (8 runtime prerequisites plus 8 compatibility); all4PowerShell wrappers syntax-parsed, none executed |
| OpenSpec strict validation | Passed in both repositories |
| Independent source/fixture and ZIP review | No material findings |

Logs remain ignored in TalentOS tmp/credential-compat, worker tmp/credential-compat-20261214 and the D:worker-package-20261214-credential-fix artifact folder. Full unit conditional skips are not database/live qualification; this turn re-ran the 13 focused real SQL cases, not all prior390 DB cases. Disposable loopback PostgreSQL was stopped and verified (no server running); data/logs remain.

## Compatibility evidence boundary

The portable test pins all five exact old source blobs, verifies hashes/Windows byte preservation, transpiles in memory and invokes real public claim/getEmployerCredential/recordCredentialOutcome methods with an injected fetch restricted to a mock origin. Both pending/confirmed new service envelopes retain the same version-bound outcome. Original worker_signup remains an old-client rejection control. Producer file and synthetic response hashes are recorded. These are actual service/GET outputs with mocked DB/crypto, not main DB or live credentials.

The old transport test's synthetic legacy claim and service credential fixtures are deliberately transport-only, not an actual bound ATS login/READY test. Real SQL cases separately exercise candidate/site/retrieval constraints. No wrong password is entered into a live account.

## Delivery and team test

Worker source commit: 3972a75c54e4677705d24b9c193f4fecde1f1782.
ZIP: TalentOS-AI-Worker-Lab-Setup-2026-12-14-Credential-Fix.zip.
SHA-256: 28715b1a5c4d6c8decaf5e7a6cf3bf6b4e75b60f7e12985c6c20b9802909aef1.
110 entries,395891bytes; every payload/manifest hash and re-extracted file verified. ZIP contains no .env, real worker keys, candidate registries, browser profiles, dependencies or main DB backup. It does not autostart or enable features. Fresh npm ci on each target PC and actual browser qualification remain unperformed.

Follow DAY12_TEAM_TEST_RUNBOOK_2026-12-14.md. Deploy the fixed TalentOS release through the normal authorized process, then install the worker in a separate folder. Keep automation off for website smoke checks. Release owner chooses one eligible Ready supported-ATS ticket, portal and correct profile, with exact candidate/application environment scope and no additive broad DB pilot enrollment. -Once is not a requested-ticket selector. The team performs an explicitly approved attended preparation attempt, checks Review or the correct blocker, tests pause/answer handling and records sanitized evidence. Final Submit remains human and outside this qualification.

The identified credential-source blocker is resolved. This does not qualify actual Brave focus,15realprofiles/threePCs, Ready supply, consent/portal/pilot selection, rollout secret, live CI or active navigator. Earlier low-memory browser deferral remains respected. The owner's no-push preference remains; no code push/deployment/live feature activation occurred.
