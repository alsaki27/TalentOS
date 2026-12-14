# C4 credential capture, reuse and explicit rejection

Recorded 2026-12-14 from the final local source and `tmp/day12-remainder/` logs. Scope: C4.1 and C4.2 on the attached Day 1-2 branch. TalentOS owns the encrypted vault, version history, ticket/lease bindings and audit; the separate worker performs supported-portal form interaction. These are local engineering/test results, not live portal or pilot qualification.

## Resulting behavior

The existing pending-before-signup, verified-confirmation, same-candidate/site reuse and AE capture workflow is preserved. C4 closes the confirmed-password rejection gap: after an explicit password-rejection page, the worker reports `invalid_password` for the exact returned version and stops with `stored_password_failed`. CAPTCHA, timeout and unverified success continue to stop for human handling without invalidating the stored version.

In `browserWorkerQueueService.ts`, retrieval remains restricted to an authenticated active AI Apply lease and its exact HTTPS posting origin. The worker outcome update now accepts a returned pending version, or an explicitly rejected confirmed version, from the supported AE sources (`ae_signup`, `ae_reset`, `ae_login`) or materialized legacy `worker_signup`. It requires `credential_autofilled` evidence for the same version, candidate, current application, worker and request. A credential originally saved on an older ticket can be reused on the same candidate/site only after this current retrieval evidence exists. Unreturned versions, another candidate/site and unsupported CAPTCHA/timeout outcome strings are refused.

A rejection invalidates the selected version, audits the current binding and removes only the matching legacy vault mirror, identified by candidate, portal, login email and ciphertext. It does not delete another credential merely because it shares a site. Public Credential Assist ticket lists, capture acknowledgements and outcome responses contain no password. Existing scoped AE-owned keys, active-owner/candidate binding and approved-email/origin checks remain. The authenticated worker credential GET remains the existing purpose-specific secret-delivery path for sign-in; public-list assertions do not describe that response as secret-free.

## Version identity and retention

`browserWorkerCredentialVersions.ts` materializes the currently retrieved legacy vault entry into the existing version table, using an idempotency identity derived from its ciphertext, then returns an opaque version ID. Repeated reads retain that identity and rejection state. This is materialization on retrieval, not a backfill or a complete historical record of every old signup/reset.

The existing pruning contract is **at most one confirmed plus two nonconfirmed versions per candidate/site**. Normal ranking uses confirmation time for confirmed entries and creation time for other states. The retrieval-specific pruning query preserves the legacy version being served within that same cap, so newer history cannot prune its returned identity before retrieval audit. It may retain the currently served confirmed legacy entry instead of a newer historical confirmed entry; it does not promise the three latest entries regardless of state.

Two review findings were reproduced RED and fixed GREEN:

- **Retention:** a newer confirmed history entry caused pruning to delete the returned legacy identity, then its audit insert failed a foreign key. Retrieval-specific pruning now keeps the served identity within the cap.
- **Lookup-to-audit race:** a version deleted between lookup and retrieval audit produced a foreign-key error. The audit now selects the still-present matching candidate/site/ciphertext/state row with `FOR KEY SHARE` and requires a returned audit row before decryption. A missing row yields a controlled 409 conflict. This does not claim that a version is retained for the entire future lease.

C4 adds no schema or migration. The separate migration 186 parked-queue constraint compatibility repair is documented and qualified independently; its results are not counted as C4 credential cases.

## Focused evidence and limits

The final suites are listed separately because the earlier five-file focused run passed 24 cases before the two review regressions were added. There is no claimed single combined rerun total assembled from different executions.

| Final suite/evidence | Result and boundary |
|---|---|
| `browserWorkerCredentialRejectionLocalDb.test.ts` | **10 passed**, zero skips in final DB discovery. Real credential SQL on throwaway PostgreSQL with an **injected active lease** and mocked crypto; explicitly **not READY/BOUND qualification**. Covers three confirmed AE sources, legacy stable identity/mirror rejection, served-version retention, old-ticket/current-retrieval binding, deletion-before-audit conflict, portal/candidate isolation and refused unsupported/unreturned outcomes. |
| `browserWorkerCredentialLocalDb.test.ts` | **2 passed**. Existing ciphertext/pending/confirmation and one-confirmed-plus-two-other history checks; migration 171 is exercised twice. |
| `browserWorkerCredential.test.ts` | **5 passed**. Worker service capture/retrieval contract with mocked database/crypto boundaries. |
| `employerCredentialAssistService.test.ts` | **5 passed**. AE capture, approved email/site/source, metadata-only acknowledgement and explicit attestation checks. |
| `browserWorkerCredentialRoute.test.ts` | **4 passed**. Existing worker API no-store/payload/service delegation cases. |
| `aiApplyRoutingLocalDb.test.ts`, six named C4 cases | **6 passed** for `employer_account_not_found`, `employer_account_credential_missing`, `employer_account_history_requires_review`, `employer_account_verification_required`, `employer_account_sign_in_required` and `stored_password_failed`. Actual canonical route, claim and result services on throwaway PostgreSQL reach the existing AE-attention projection, keep Ready stages and applied timestamps unchanged, and create zero submission attempts. These are separate from the injected-lease SQL tests. The final complete routing file passed **70 cases**. |

Raw development evidence includes `c4-db-red.log`, `c4-portal-red.log`, `c4-retention-red.log`, `c4-retention-green.log`, `c4-audit-red.log`, `c4-audit-green.log`, `c4-credentials-green.log` and `c4-routing-green.log`. The first combined attempt also exposed six routing-fixture setup failures; the corrected ATS fixture run passed the six C4 cases, and final full routing discovery passed. No initial red run is represented as a final pass.

Final qualification snapshots are in `final-unit.json`, `final-db.json` and `final-m186.json`: TalentOS unit **3,041 passed / 437 skipped / 0 failed**; discovered PostgreSQL **375 passed / 1 owner-blocked Brave scenario skipped / 0 failed**; separate migration 186 **14 passed / 0 skipped / 0 failed**. The blocked DB browser case is `prepares a reviewed synthetic form and leaves the final Apply action for the AE`; the owner chose to finish setup and keep actual browser qualification blocked by low memory. Typecheck, application lint (with existing warnings), Cloudflare config/types, wiring, fixture quality, secret scan and build completed successfully in the parent's final gate logs.

Final worker logs separately show Jest **165**, runtime **100**, employer-account **7**, Credential Assist **13**, local-flow **16**, preflight **8**, retained-lock **3** and selected non-browser metadata **4**, all passed with zero skips. These are named command results, not a summed independent-case claim. Worker scoped logic lint passed using the existing eslintrc compatibility mode with `prettier/prettier` disabled; the newly added navigator spec passed full lint after formatting. The three existing changed TS files have **708 HEAD-baseline Prettier errors** and were not reformatted, so no full formatting-clean claim is made.

## Scope retained

The owner-accepted ATS `missing_required_answers` reason remains unchanged. No Day 3 reset/recovery policy, portal/consent expansion, new navigator executor, automated final Apply/Submit, recruiting-stage change or live feature activation is introduced by C4. Keep credentials and candidate values out of public lists, prompts and logs. All source changes and commits remain local; no push or deployment. Parent review/commit closure and the remaining resource/live-evidence blockers remain in the overall Day 1-2 records.
