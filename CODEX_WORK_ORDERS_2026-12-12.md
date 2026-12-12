# Work orders for Codex, v2 (2026-12-12)

v2 replaces the first version. The owner changed two things:

1. **No automated password resets and no automated email-verification handling for now.** AEs handle both. TalentOS already receives the candidates' mail, so an AE opens the link from the TalentOS inbox.
2. **A browser extension captures credentials when an AE signs up, resets, or logs in**, using a generated, very strong password, and saves them to the same encrypted vault the worker uses. The worker keeps doing autonomous signup. There is one vault and one set of rules.

The first version's WO-4 (Gmail reset broker) and WO-5 items 1 and 2 are removed. Do not build them.

Source: PM review of TalentOS PRs #164, #167, #168 and worker PRs #6, #8.

## Rules for every order

- No production database, deployment, live application, or final Apply click. Use disposable PostgreSQL and synthetic pages only.
- No password, reset link, one-time code, cookie, or page text in logs, ledger rows, events, API responses to staff, screenshots, or test snapshots.
- Stack each change on the PR it fixes (server: #168, worker: #8). Add tests with every change.
- Report each order as: what changed, tests added, exact commands run, results, what was not verified.
- Do not renumber existing migrations. Next free migration is 171.

## Decisions

| # | Decision | Status |
|---|---|---|
| D1 | Automated resets and verification | **Decided by owner: not now. AEs do both.** |
| D2 | LinkedIn legacy submit grant | Open. Recommended: keep dormant behind one flag, default off, with a test that the new ATS path can never reach it. |
| D3 | Remote access | Open. Recommended: Tailscale plus a console-attached viewer (RustDesk, AnyDesk or Chrome Remote Desktop), not plain Windows RDP. Verify on the lab image. |
| D4 | Merge order | Open. Recommended: TalentOS #164, #167, #168; worker #6, #8. Migrations 163 to 171 on a copy first, then web, then worker. |
| D5 | Extension shape | Recommended: **a separate extension** ("TalentOS Credential Assist"), not a change to the Submission Recorder. The Recorder runs on every HTTPS site and deliberately excludes passwords; keep that boundary. The new extension activates only on allowlisted employer portal origins and only for a bound candidate. One installer provisions both. |
| D6 | Candidate identity for capture | Recommended: in lab profiles the candidate comes from the profile's token (profile equals candidate); in any other browser the AE must select the candidate, and the login email on the form must equal the candidate's approved login email or capture is blocked. |
| D7 | Can an AE read a stored password? | Recommended: **never displayed.** The extension may fill it into the page for the bound candidate and exact origin while the AE holds an active claimed ticket (WO-4 phase 2). Every fill is audited. |
| D8 | Old passwords | Recommended: keep the last 3 encrypted versions per candidate and origin, so a wrong capture never destroys a working password. |

## Fastest path to a working pilot

Required for the first supervised pilot: WO-1, WO-2 items 1 to 3, WO-3, WO-4 phase 1, WO-5, WO-6.
Can follow: WO-2 items 4 to 6, WO-4 phase 2, WO-7, WO-8.

## WO-1 Park and resume hardening (TalentOS, on #168)

1. AE can end a parked CAPTCHA: add `unresolved` and `cancel` for `parked` tickets (today every AE action except `resume` requires `leased`). Cancel closes the queue job as `needs_human` with a named reason and releases the application so manual apply is possible.
2. Cap park cycles: at most 3 parks per request and a 48-hour total age. Past either, close as `needs_human` reason `parked_gate_exhausted`.
3. Expiry must not depend on an AE opening the desk: add a cron route, following the existing cron routes, that runs `expireHandoffs`.
4. Migration 170: replace the "drop every CHECK whose text contains `status`" loop with dropping only the named status constraints. Test it on a schema built from migrations 145 to 169, not only the fixture, and assert no earlier integrity rule is lost.
5. DB-backed tests: AE cancel, cycle cap, expiry through cron, resume after a worker restart.

## WO-2 Tab status reliability (worker, on #8)

1. Make the extension non-blocking: if no heartbeat within the wait, warn, continue uncoloured, and show `tab_status: degraded` in the worker status. Keep the hard block only behind `TALENTOS_TAB_STATUS_REQUIRED=true`.
2. Fix the Brave lab early return: `finish()` must publish the final status (`ready`, `answer`, `idle`) before returning when `braveLab` is on. Test that a Review result sets `ready`.
3. Durable parked colour: at worker start, ask the server for this worker's parked tickets (add a lease-authenticated list endpoint if missing) and republish `parked` for each retained tab.
4. Marker survival: re-apply the title marker with a `MutationObserver` installed through `page.addInitScript`. Test with a synthetic SPA that rewrites the title on every route change.
5. Check that the extension really loads on the lab's exact Brave version with `--load-extension`. If not, implement the fallback (managed extension policy) and document it. The credential extension uses the same loader.
6. Record the visible-label observation and the three-profile foreground probe in `docs/TAB_STATUS_HELPER.md`, with Brave version and Windows build.

## WO-3 Prove the final Apply is only the human's (both repos)

1. Inventory every path that can click a final submit or obtain a submission grant (`browser-final-action.ts`, `linkedin-reviewed-submission.cjs`, grant routes and services). Commit a table: path, reachable from the ATS preparation path (yes/no), gating flag, default.
2. Add a standing CI contract test in each repo: the ATS preparation, park and resume code never calls a grant, submission-attempt or receipt route.
3. Fix docs that describe a worker-authorized Submit for ATS flows. Keep LinkedIn text only where D2 keeps it, marked legacy and off by default.
4. CI check: fail if a new route under `/api/browser-worker/v3` mentions grant or submit and is not on an allowlist.

## WO-4 Credential Assist extension (new core work)

### Purpose

When an AE signs up, resets, or logs in for a candidate, the credential ends up in the vault with no manual copy-paste. The AE never sees or types a generated password.

### Server (TalentOS), migration 171

The current vault cannot take extension writes: `created_by_worker_id` is required and references a worker, events require a queue `request_id`, and states are only `pending` and `confirmed`. Add:

1. `source` column: `worker_signup`, `ae_signup`, `ae_reset`, `ae_login`.
2. `created_by_user_id` (nullable); `created_by_worker_id` and event `request_id`/`worker_id` become nullable with a CHECK that exactly one actor is present.
3. States add `invalid` (a stored password failed to sign in) and `superseded`.
4. Version history: keep the last 3 encrypted versions per candidate and origin. A new capture never overwrites a `confirmed` version; it is a pending version that is promoted only after it verifies, and a failed one is marked `invalid` with the previous confirmed version still usable.
5. Event actions add `credential_captured`, `credential_promoted`, `credential_invalidated`, `credential_autofilled`.

New extension-key routes under `/api/extension/v1/credentials` (reuse the existing extension key system, new scope `extension:credentials:write`, restricted to candidates the key may see):

- `POST` save pending credential: `{candidateId, portalOrigin, loginEmail, password, source}`. Write-only. No list, no read.
- `POST` mark worked / failed: `{candidateId, portalOrigin, outcome}`.
- Server rules: `portalOrigin` must be https and on the employer-portal allowlist or already in the ledger for that candidate; `loginEmail` must equal the candidate's approved login email, else 422; body limit 8 KB; rate limit per key; AES-GCM with the existing vault key; nothing secret in the response, logs or events.
- Also post the matching ledger event (`signup_submitted`, `reset_submitted`, `signin_submitted`, `verification_page`) through the existing account-events path.

### Extension (new folder `extensions/credential-assist`, Manifest V3)

1. Least privilege: `storage`, `scripting`, `activeTab`, `alarms`. Host access only to the allowlisted employer origins and the TalentOS origin. No `tabs` permission beyond what activeTab gives. No all-sites content script.
2. Candidate binding per D6. The popup always shows the candidate name and the login email that will be saved. If they do not match the form, the extension refuses and says why.
3. **Signup assist.** On a detected signup form the AE clicks "Generate, fill, and save". The extension:
   - generates the password with `crypto.getRandomValues`, length 32 or more, full character set;
   - fills email, password and any confirm field using native input events so React and Vue forms register it;
   - **saves it to TalentOS as pending before the form is submitted**;
   - shows "Saved to TalentOS" on the toolbar badge.
4. **Portal password rules.** If the portal rejects the password (length, character set), the extension retries with a rule-adapted policy (for example 20 characters with a restricted symbol set) and saves the new version. Keep a small per-ATS rules table.
5. **Reset assist.** On a reset form, same generate, fill and save-before-submit flow for the new password. If the AE chooses their own password, capture it on submit instead (fields with `autocomplete="new-password"`) and save as pending.
6. **Login capture.** When an AE signs in with a password they found, capture the typed password on submit and save as pending. Never capture on a page where the email does not match the candidate.
7. **Confirmation.** Credentials stay `pending` until proven. Promote to `confirmed` when the worker next signs in successfully with it, or when the AE presses "It worked" in the popup. A failed sign-in marks the version `invalid` and raises an AE ticket.
8. Never capture: passwords on non-allowlisted origins, TalentOS itself, payment fields, one-time codes, or anything while no candidate is bound. Never log or persist the password in extension storage beyond the in-flight request; retry only the encrypted request ID, not the plaintext (or hold it in memory and drop it on failure).
9. Distribution: the same installer as the tab-status extension, `--load-extension` or the fallback from WO-2 item 5. Roster enrollment installs it into every candidate profile and fails if missing.

### Worker

1. A credential in `pending` state from an `ae_*` source is usable for sign-in. First successful sign-in promotes it. A failed sign-in marks it `invalid` and raises an AE handoff with reason `stored_password_failed`.
2. Every account reason that stops the adapter (`employer_account_not_found`, `employer_account_credential_missing`, `employer_account_history_requires_review`, `employer_account_verification_required`, `employer_account_sign_in_required`) must create an AE browser-help ticket, not a silent `needs_human`. Test each one.
3. After the AE presses Done, the worker verifies it is signed in (no password field, expected page) and resumes the same tab. Credentials are captured by the extension in the meantime, so the worker does nothing with the password.

### Phase 2 (same extension, after phase 1 is verified)

Autofill: the extension asks TalentOS for the candidate's credential for the exact origin and fills it into the page. Server rules: extension key bound to the candidate, the AE holds an active claimed handoff ticket or is the assigned AE for that application, exact origin match, one use per request, rate limit, `credential_autofilled` event with user and ticket. The password is never returned to the page, popup or logs. Needed so an AE can sign in at a login gate without knowing the generated password.

### Tests

- Server: save pending, mismatched email rejected (422), non-allowlisted origin rejected, confirmed version never overwritten, promote and invalidate, version history capped at 3, write-only (no route returns a password), events contain no secrets, scanned.
- Extension (headless Chromium with the extension loaded, synthetic Greenhouse, Lever, Ashby and a plain portal page): generate and fill on signup, retry on a rejected password, reset capture, login capture, wrong-candidate block, non-allowlisted origin block, no capture when unbound.
- Worker: pending `ae_*` credential signs in and promotes; failed sign-in invalidates and raises a ticket; each account reason creates a ticket.
- A secret-scan test: run the full synthetic flow with a known password and assert it appears nowhere except the encrypted vault column.

## WO-5 AE handling of resets and verification (no automation)

1. On every account-related AE ticket, show: ledger state, the stored credential state (none, pending, confirmed, invalid), the account email, and a one-click "Open matching email in TalentOS inbox". The link opens the inbox filtered to that candidate's address and portal sender, so the AE reads the link where TalentOS already holds it. No automated processing of codes or links.
2. Add the credential state and ledger state to the AE desk ticket.
3. Write the AE runbook (one page): signup, reset, verification, login with a found password, what the extension badge means, what to do when the badge shows an error, when to use "It worked".
4. A staff-only "mark account state" action (signup confirmed, recovery needed, blocked) that writes a ledger event. No passwords involved.

## WO-6 Remote access and lab rollout (needs the owner at the lab PC)

1. After D3: install the network and viewer on one lab PC and write the access runbook (who connects, how a session opens and closes, what the worker does while an AE is connected).
2. Run the three-profile focus probe and the synthetic Brave tab-status script with someone watching. Record Brave version, Windows build, and what was visibly foregrounded.
3. Only one of the 19 lab profiles is initialized for worker routing. Initialize the rest with the roster enrollment script, one PC at a time, checking each candidate UUID against the verified map.

## WO-7 Housekeeping

1. Remove `src/server/graphify-out` (about 2,000 generated lines in #168) and the stale root `graphify-out` from git; add both to `.gitignore`.
2. Fix stale PR numbers and test counts in `AUTOAPPLY_PR_HANDOFF.md`, `AUTOAPPLY_REBUILD_REVIEW.md` and both repos' docs after D4.
3. Close worker PR #2 once its security hardening is ported into #6 or recorded as not needed. List exactly what #6 does not contain.
4. Fix `neon/migrations/0001_initial_schema.sql`: `application_packets.resume_export_id` references `application_resume_exports` before that table exists. Add a test that applies the file to a blank database.
5. Owner action: rotate the database admin credential and create a least-privilege role for the app and the worker. Do not write the new secret into any repo file.
6. #164 targets `neon-cloudflare-migration`. Confirm that base with the owner before merging.

## WO-8 Supervised real-portal pilot (after WO-1 to WO-6)

One real Greenhouse posting, one test candidate, one lab PC, an AE present. Stop at Review.

- Exact approved PDF uploaded and read back; approved answers only.
- A missing answer is routed to the answer lane and approved from the AE desk.
- One intentional CAPTCHA is parked, the PC takes another ticket, the AE solves it and resumes.
- A signup by an AE through the extension saves a pending credential; the worker's next sign-in promotes it.
- A login with a found password is captured and then verified.
- Tab colours are correct at each step.
- No submit, no stage change, no secret in any log.

Capture every blocker and add a fixture for each before widening the origin allowlist.

## Later

- AE autofill for non-lab browsers.
- A model-proposed action layer for unknown forms, inside a strict allowlist (fill an approved fact, click a named control, never submit, never leave the origin), with readback verification. Deterministic ATS adapters stay the default.
- Revisit automated resets and verification only after the AE flow is measured.

---

# Completion checklist

Every line needs evidence (test name and command output, doc path, PR link or a lab observation). Nothing is checked on a claim alone. Owner column: C = Codex, O = owner, L = needs a person at the lab PC.

## A. Decisions recorded

- [ ] D2 LinkedIn legacy submit: decision written in `docs/` (O)
- [ ] D3 Remote access method chosen (O)
- [ ] D4 Merge order confirmed (O)
- [ ] D5, D6, D7, D8 confirmed or changed (O)

## B. TalentOS server

- [ ] WO-1.1 AE can cancel or mark unresolved a parked ticket; test passes (C)
- [ ] WO-1.2 Park cycle and age caps; test passes (C)
- [ ] WO-1.3 Expiry cron route runs without anyone on the desk; test passes (C)
- [ ] WO-1.4 Migration 170 safe on a 145 to 169 schema; test passes (C)
- [ ] WO-1.5 DB-backed park tests for cancel, cap, expiry, restart (C)
- [ ] WO-3.1 Submit-path inventory committed (C)
- [ ] WO-3.2 Standing contract test in CI (C)
- [ ] WO-3.4 Route-allowlist CI check (C)
- [ ] WO-4 Migration 171 applies on a copy and is re-runnable (C)
- [ ] WO-4 Extension credential routes: write-only, email and origin checks, 8 KB limit, rate limit (C)
- [ ] WO-4 Confirmed version never overwritten; history capped at 3 (C)
- [ ] WO-4 Events and responses contain no secrets (scan test) (C)
- [ ] WO-5.1 Inbox deep link and account state on AE tickets (C)
- [ ] WO-5.4 Staff "mark account state" action (C)
- [ ] Typecheck, lint, full test suite and build pass in CI for the final head (C)

## C. Extension

- [ ] Separate `credential-assist` extension exists with the permissions listed in WO-4 (C)
- [ ] Candidate binding shown in the popup; mismatched email refused (C)
- [ ] Signup: generate, fill, save pending before submit (C)
- [ ] Portal password-rule retry works on a synthetic strict portal (C)
- [ ] Reset capture and login capture work (C)
- [ ] No capture on non-allowlisted origins, TalentOS, or when unbound (C)
- [ ] Headless Chromium tests pass against synthetic Greenhouse, Lever, Ashby and a plain page (C)
- [ ] Secret-scan test passes (C)
- [ ] Loads on the lab Brave version with `--load-extension` or the documented fallback (L)
- [ ] Roster enrollment installs it into every profile and fails if missing (C, L)

## D. Worker

- [ ] WO-2.1 Tab status non-blocking with degraded mode; test passes (C)
- [ ] WO-2.2 Final status published in Brave lab mode; test passes (C)
- [ ] WO-2.3 Parked colour restored after worker restart; test passes (C)
- [ ] WO-2.4 Title marker survives a synthetic SPA that rewrites the title (C)
- [ ] WO-2.5 Loader works on the lab Brave (L)
- [ ] WO-3.2 Worker contract test: preparation never calls a grant, attempt or receipt route (C)
- [ ] WO-4 Pending `ae_*` credential signs in and promotes; failure invalidates and raises a ticket (C)
- [ ] WO-4 Every account reason listed creates an AE ticket (C)
- [ ] Worker CI green on the final head of #8 (C)

## E. Docs and runbooks

- [ ] Submit-path doc updated; no doc describes a worker-clicked Submit for ATS (C)
- [ ] AE runbook (signup, reset, verification, login, badge meanings) (C)
- [ ] Remote-access runbook (O, C)
- [ ] `TAB_STATUS_HELPER.md` has the lab observation with versions (L)
- [ ] Stale PR numbers and test counts fixed (C)
- [ ] Migration order document: 163 to 171, with rollback notes (C)

## F. Security review

- [ ] The extension has no read route to any stored password in phase 1 (C)
- [ ] Phase 2 autofill, if built: active claimed ticket, exact origin, audit event, rate limit (C)
- [ ] Nothing secret in logs, events, API responses, screenshots or test snapshots (C)
- [ ] Vault key handling unchanged; keys not in any repo file (C)
- [ ] Database admin credential rotated; least-privilege role in use (O)
- [ ] Graphify output removed from git (C)

## G. Lab and pilot (needs a person)

- [ ] Remote access works to one lab PC and is documented (O, L)
- [ ] Three-profile focus probe observed and recorded (L)
- [ ] Tab-status colours visibly correct on the lab Brave (L)
- [ ] Rest of the 19 profiles initialized against the verified UUID map (L)
- [ ] Supervised pilot passes every bullet in WO-8 (O, L)
- [ ] Blockers from the pilot each have a fixture (C)

## H. Release gates, in order

1. [ ] All of B, C, D, E and F checked.
2. [ ] Migrations 163 to 171 applied to a copy of the real schema; no errors; re-run is a no-op.
3. [ ] D4 merge order followed; PRs retargeted to the right base.
4. [ ] Production flags confirmed off; each flag turned on one at a time with a rollback note.
5. [ ] Matching worker build and extension installed on one lab PC.
6. [ ] Pilot (G) passes before a second PC is added.

## I. Final sign-off

| Area | Evidence link | Signed off by | Date |
|---|---|---|---|
| Server | | | |
| Extension | | | |
| Worker | | | |
| Docs | | | |
| Security | | | |
| Lab pilot | | | |
