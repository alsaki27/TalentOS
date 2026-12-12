# Employer account ledger

## What it records

The Submission Recorder extension observes employer portal signup, sign-in, password-reset, email-verification, and challenge pages while a candidate is selected. It records the portal, visible login email, whether a password field was present, the step observed, time, browser instance, and team member. A submitted step means a form submission was observed; it does **not** prove the employer created an account, sent a reset email, or accepted a sign-in.

The Submission Recorder account-observation feature never reads passwords, reset links, one-time codes, or verification tokens. Its popup asks operators to save passwords in the candidate's browser profile when the browser offers to do so. `credential_location` stays `unknown` until a separate verification workflow confirms it. An operator should not infer a saved password or successful login from `password_field_seen`. Credential Assist is a separate, explicitly armed workflow described below; do not infer its vault state from Submission Recorder observations.

The dedicated AI Apply worker has a separate encrypted credential flow in migration 168. It writes a candidate/site scoped password to `candidate_employer_credentials` using AES-GCM and the existing `AI_KEYS_ENCRYPTION_SECRET`; the database stores only ciphertext. A worker can retrieve it only while holding the live lease for an AI Apply ticket for that candidate. No staff list or extension account observation response returns passwords. Signup is two phase: the worker may store a `pending` credential before submitting signup, but the ledger becomes `signup_confirmed` only when the worker observes the employer's explicit success state and sends `signupConfirmed: true`. Email verification, CAPTCHA, and MFA remain separate gates.

The worker API is `POST /api/browser-worker/v3/jobs/{requestId}/credential` with `{portalOrigin, loginEmail, password, signupConfirmed}` and `GET` on the same route with `?portalOrigin=https://employer.example`. Both require the registered worker bearer token and active lease. `signupConfirmed` is false before the attempt and true only after visible success. GET returns the password to that worker for its current candidate and site only, plus `accountState` from the account ledger even when no credential exists. Only `signup_confirmed` means account creation was verified; any other non-null state blocks a second signup until the worker follows sign-in/recovery or requests AE review. Responses are private and no-store. The existing deployment secret `AI_KEYS_ENCRYPTION_SECRET` is already required; no additional key is introduced.

Credential Assist captures an AE-entered password only after the AE arms capture on a supported ATS page. Its write-only extension key is issued by an administrator at `/admin/extension-keys`, with the exclusive `extension:credentials:write` scope, one active-candidate binding, and an active AE owner. The popup lists active AI Apply tickets for that candidate so the AE selects the ticket rather than typing an application UUID. Every capture must match the ticket's pinned portal origin and candidate-approved login email; the password is encrypted before storage in the versioned credential table from migration 171. There is no extension read endpoint. Migration 172 adds an atomic per-AE minute counter shared across Cloudflare instances and independent of credential history pruning. The limit check fails closed if the database is unavailable.

For supported same-origin HTML forms, Credential Assist blocks submit events and supported submit-button clicks until TalentOS confirms the pending credential save, then resumes the action. A rejected or unreachable save, mismatched email, or changed form remains blocked and shows **NOT SAVED**. It generates common character classes and respects visible HTML length limits. Custom password patterns, iframe forms, detached `form.submit()` calls, and cross-origin login transitions are unsupported and must stay on manual AE handling. Welcome text alone never promotes a pending password: promotion requires ATS-specific signed-in indicators or an explicit AE attestation. The `worker-entry.mjs` Cloudflare minute schedule calls `/api/cron/browser-handoffs` with `CRON_SECRET`; this is the production expiry path for parked handoffs.

## Data and access

Migration `sql/neon_fixes/163_candidate_employer_account_ledger.sql` adds `candidate_employer_account_events` and the current-state `candidate_employer_accounts` table. Each candidate and portal has one current row; the event table retains the observed sequence. The portal key keeps a Paycom tenant or Ashby/Greenhouse company slug where known. Other paths collapse to the origin to avoid storing URL tokens. Query strings and fragments are rejected at the API.

`POST /api/extension/v1/submission-records/accounts` accepts one observation. `GET` with `candidate_id` lists the candidate's latest 50 portal rows. Both require an active team-owned extension key with `extension:submission-records:write`, and both enforce its candidate binding. The insert rechecks active candidate, owner, key, and scope in SQL. Replaying an identical `(instance_id,event_id)` is idempotent; a changed event with the same identity is rejected.

The extension keeps account observations in its own IndexedDB queue until the API acknowledges each one. Connection changes to a different server or owner are blocked while either form answers or account observations remain queued. The popup shows the account queue count and the observed portal states. The same browser profile and candidate selection rules as Submission Recorder apply.

## Rollout

1. Apply migration 163 to the **approved** TalentOS database.
2. Deploy the matching TalentOS app release with the accounts API.
3. Install or update Submission Recorder version 2.2.1 from `public/downloads/talentos-submission-recorder.zip` in each candidate browser profile.
4. Start recording for the intended candidate; Chrome controls any password-save prompt. Review the popup's Employer accounts section and clear any sync error.

Deploy the API before updating the extension. Existing extension installs continue to record form answers. The new extension queues account observations offline until the matching API is available; do not clear extension data while its queue is nonzero.

The extension cannot automatically verify a completed signup, solve a CAPTCHA, create an employer account by itself, or prove that Chrome saved a password. It records operator/browser activity for review. Unknown employer portal formats may be grouped by origin until a safe tenant key is added.

## Login gates and mail latency

Treat a CAPTCHA or MFA prompt as an operator handoff in the same candidate browser profile. Resume the job only after the employer site confirms the human step succeeded. A login page alone does not prove the account exists or that a reset is appropriate; the ledger should first show a matching portal and login email, and the operator must follow the site's ordinary recovery flow.

TalentOS stores candidate email addresses, but an address is not permission to read that inbox. The active Gmail sync reads one connected shared mailbox and only mail forwarded to it. Its main inbox intentionally suppresses account-verification and password-reset messages. Migration 164 adds a separate **Account mail** category containing sender, candidate match, type, and time only. Codes, reset links, subjects, snippets, and bodies stay in Gmail. The staff panel provides a search link to the shared mailbox. New mail is indexed on push; the scheduled sync automatically backfills recent mail in bounded batches over subsequent runs. An unmatched message is shown as unmatched rather than attributed to a guessed candidate.

Gmail push watches and the Pub/Sub webhook are the low-latency path; the five-minute scheduled sync is recovery. One-second polling is unnecessary and cannot guarantee one-second delivery. The webhook retries when another sync owns the mailbox lock or a provider error occurs. History cursors advance only after the fetched messages are handled, and watch renewal preserves the last committed cursor.

Apply `sql/neon_fixes/164_candidate_account_mail_events.sql` to the approved database before deploying the matching app release. It creates a metadata table and a one-time backfill cursor table. The deployment workflow has a targeted `apply_candidate_account_mail` input. No account recovery link is opened automatically, and no employer password is reset by this category.

## Checks

Run `npm run typecheck`, `npx vitest run src/test/api/employerAccounts.test.ts`, `node --test extensions/submission-recorder/tests/*.test.mjs`, and `python scripts/package-submission-recorder.py`.
