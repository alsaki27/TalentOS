# Work orders for Codex, 2026-12-12

Source: PM review of TalentOS PRs #164, #167, #168 and worker PRs #6, #8, plus the owner's two concerns:
(1) who or what controls the applications and whether the human-final-Apply rule holds everywhere,
(2) sign up, reuse the login ledger, and recover accounts that are not in the ledger using the shared Gmail, because every candidate's mail is forwarded there.

## Rules for every order

- No production database, deployment, live application, or final Apply click. Use disposable PostgreSQL and synthetic pages only.
- No password, reset link, one-time code, cookie, or page text in logs, ledger rows, events, API responses to staff, or screenshots.
- Stack each change on the PR it fixes (server: #168, worker: #8) unless the order says otherwise. Add tests with every change. Report each order as: what changed, tests added, exact commands run, results, and anything not verified.
- Do not rename existing ledger states or migration numbers. Next free migration is 171.

## Decisions the owner must confirm (my recommendation in bold)

- **D1 Reset automation policy.** Allow automated password reset and email-verification only when the candidate's mailbox is agency-controlled (forwarded to the shared Gmail) and the candidate has the new `account_recovery_consent` flag. Otherwise route to an AE. Cap 2 resets per candidate and portal per 24 hours.
- **D2 LinkedIn legacy submit grant.** Recent PRs (#159 to #163) built an AE-grant plus worker Submit path for LinkedIn. **Keep it dormant behind one flag, default off, with a CI test that fails if the new ATS path can reach it.** Removal is the owner's call.
- **D3 Remote access to lab PCs.** **Tailscale for the network plus a console-attached viewer (RustDesk, AnyDesk or Chrome Remote Desktop). Not plain Windows RDP**, which can lock or detach the interactive session the headed Brave worker needs. Verify on the lab image.
- **D4 Merge order.** **TalentOS #164, then #167, then #168. Worker #6, then #8. Migrations 163 to 170 on a copy first, then web, then worker install.**

## WO-1 Park and resume hardening (TalentOS, on #168)

1. AE can end a parked CAPTCHA: add `unresolved` and `cancel` for `parked` tickets (currently every AE action except `resume` requires `leased`). Cancelling closes the queue job as `needs_human` with a named reason and releases the application so manual apply is possible.
2. Cap park cycles: at most 3 parks per request and a total age limit of 48 hours. Past either, close as `needs_human` reason `parked_gate_exhausted`.
3. Expiry must not depend on an AE opening the desk: add a cron route (same pattern as the existing cron routes) that runs `expireHandoffs`.
4. Migration 170: test it against a schema built from migrations 145 to 169 (not only the fixture) and assert no pre-existing integrity rule is lost. The migration drops every CHECK on the two tables whose text contains `status`; replace that with dropping only the named status constraints.
5. DB-backed tests: AE cancel, cycle cap, expiry via cron, resume after the worker restarted.

Done when: the new tests pass on disposable PostgreSQL and a parked ticket can always be ended by an AE.

## WO-2 Tab status reliability (worker, on #8)

1. Make the extension non-blocking: if no heartbeat within the wait, log a warning, continue the ticket uncoloured, and expose `tab_status: degraded` in the worker status line. Keep the hard block only behind an explicit `TALENTOS_TAB_STATUS_REQUIRED=true`.
2. Fix the Brave lab early return: `finish()` must publish the final status (`ready`, `answer`, `idle`) before returning when `braveLab` is on. Add a test proving a Review result sets `ready`.
3. Durable parked colour: at worker start, query the server for this worker's parked tickets (add a lease-authenticated list endpoint if missing) and republish `parked` for each retained tab, so a worker restart does not drop the red state.
4. Marker survival: portals that rewrite `document.title` on navigation drop the marker. Re-apply it with a `MutationObserver` on the title element, installed with `page.addInitScript`. Test with a synthetic SPA that rewrites the title on every route change.
5. Verify the extension actually loads on the lab's exact Brave version with `--load-extension`. If it does not, implement the fallback (managed extension policy or loading through the profile) and document it.
6. Record the visible-label observation and the three-profile foreground probe result in `docs/TAB_STATUS_HELPER.md`, with Brave version and Windows build.

Done when: tests pass, and the lab observation is written down with real versions.

## WO-3 Prove the final Apply is only the human's (both repos)

1. Inventory every code path that can click a final submit or obtain a submission grant (`browser-final-action.ts`, `linkedin-reviewed-submission.cjs`, grant routes and services). Output a table: path, reachable from the new ATS preparation path (yes/no), flag that gates it, default.
2. Add a contract test in each repo: the ATS preparation and park/resume code never calls a grant, submission-attempt or receipt route. The existing local-flow test asserts this for one flow; make it a standing check in CI.
3. Fix docs that still describe a worker-authorized Submit for ATS flows. Keep LinkedIn text only where D2 keeps it, marked legacy and default off.
4. Wire the CI check to fail if a new route under `/api/browser-worker/v3` mentions grant or submit without an allowlist entry.

Done when: the inventory is committed as a doc and the CI check exists.

## WO-4 Account recovery through the shared Gmail (new work)

Today: the worker stops at `employer_account_not_found` on a login page with no credential, at `employer_account_credential_missing` or `employer_account_history_requires_review` on a signup page with a prior ledger state, and at `employer_account_verification_required` after signup. The Gmail locator returns category and receipt time to staff only, and the Gmail connection already holds `gmail.modify`, so no new OAuth scope is needed. Ledger account states `reset_page`, `reset_submitted` and `verification_page` exist and are unused by the worker. Build the automated path below, behind `ACCOUNT_RECOVERY_ENABLED` (default false) and a per-origin allowlist (Greenhouse, Lever, Ashby first).

**Flow**

1. Trigger. The worker's adapter sees an existing account with no usable credential (email already registered, or login page and no credential, or two failed logins), or a verification gate after signup. It calls a new lease-authenticated endpoint `POST /api/browser-worker/v3/jobs/:id/account-recovery` with `{origin, kind: "password_reset" | "email_verification"}`.
2. Server gate. Refuse unless: flag on, origin allowlisted, D1 conditions met, no active recovery for the same candidate and origin, under the reset cap, application not in a submission state. Refusal becomes a named `needs_human` reason, never a retry loop.
3. Worker requests the portal's reset (or resend verification) for the candidate's approved login email only, then reports `requested` with the server time.
4. Server-side Gmail match. Reuse the existing locator's header checks (Authentication-Results, single Received hop, sender domain against the portal's per-ATS sender allowlist, exact recipient, subject kind, 30-minute window) and add: received after `requested`, not already consumed. Only after all checks pass, fetch the body, extract one link or code, and discard the body. A new `format=full` fetch is allowed only on this path.
5. Link rules: https only, host must belong to the portal origin family from the ATS allowlist, no off-site redirects. Anything else fails closed to AE.
6. Hand-off to the worker: the token is stored encrypted with the existing credential-vault key, TTL 10 minutes, single use, bound to the request and the current lease token hash. The worker fetches it once; the server marks it consumed and deletes it. It is never returned to staff or logged.
7. Worker opens the link in the same retained tab, re-checks the origin, sets a newly generated password with the existing generator, saves it to the vault as `pending` before submitting, and confirms only after a verified sign-in. Ledger moves through `reset_page`, `reset_submitted`, then the existing confirmed state.
8. CAPTCHA, MFA, terms checkbox, unexpected page: hand off using the existing gate lanes (park for CAPTCHA). Expired or missing email: one resend, then AE ticket `account_recovery_blocked`.
9. Every step writes an event with category and timestamps only.

**Tests (disposable DB plus synthetic ATS pages and a fake Gmail client)**

- Happy path: unknown account, reset, verification link, new password saved pending, sign-in verified, confirmed.
- Wrong recipient, wrong sender domain, off-origin link, message older than the request, replayed token, forged Authentication-Results, two matching messages: each must fail closed.
- Token consumed once; second fetch returns nothing; secrets absent from logs, events, API responses and screenshots (assert by scanning).
- Cap and D1 refusal paths; worker restart mid-recovery; link expiry; CAPTCHA appears after the link.
- Reset never runs when the ledger shows a confirmed credential (use sign-in instead).

Done when: the full path passes on synthetic fixtures with zero secret leakage, and the unsupported-origin path refuses cleanly.

## WO-5 Sign-up and ledger completeness (worker and server)

1. After signup, when the portal asks to verify the email, use the WO-4 verification path instead of stopping at `employer_account_verification_required`.
2. Signup page with an existing ledger observation but no credential: route to WO-4 recovery instead of `employer_account_history_requires_review`, subject to D1.
3. AE-created accounts: add a staff-only action on the account review panel, "save credential for this account", that writes to the vault with provenance `ae_entered` (encrypted, write-only, never displayed). The recorder extension still must not capture passwords.
4. Show account state on the AE desk ticket (unknown, signup pending, confirmed, recovery in progress, blocked) so an AE can see why a ticket stopped.

## WO-6 Remote access and lab rollout (needs the owner at the lab PC)

1. After D3: install the network and viewer on one lab PC, write the access runbook (who connects, how a session is opened and closed, what happens to the worker while an AE is connected).
2. Run the three-profile focus probe and the synthetic Brave tab-status script with someone watching. Record Brave version, Windows build, and what was visibly foregrounded.
3. Only one of the 19 lab profiles is initialized for worker routing. Initialize the rest using the roster enrollment script, one PC at a time, verifying each candidate UUID against the verified map.

## WO-7 Housekeeping

1. Remove `src/server/graphify-out` from git (about 2,000 lines of generated files in #168) and add it to `.gitignore`; keep the instructions in docs. Also remove the stale committed `graphify-out` in the repo root.
2. Fix stale PR numbers and test counts in `AUTOAPPLY_PR_HANDOFF.md`, `AUTOAPPLY_REBUILD_REVIEW.md`, and both repos' docs after the merge order (D4).
3. Close worker PR #2 once its security hardening is either ported into #6 or recorded as not needed. List exactly what is not contained in #6.
4. Fix `neon/migrations/0001_initial_schema.sql`: `application_packets.resume_export_id` references `application_resume_exports` before that table exists. Add a test that applies the file to a blank database.
5. Rotate the database admin credential (owner action) and create a least-privilege role for the app and worker. Do not write the new secret into any repo file.
6. #164 targets `neon-cloudflare-migration`. Confirm that base with the owner before merging.

## WO-8 Supervised real-portal pilot (after WO-1 to WO-3 are green)

One real Greenhouse posting, one test candidate, one lab PC, an AE present. Stop at Review. Checklist: exact approved PDF uploaded and read back, approved answers only, missing answer routed to the answer lane, one intentional CAPTCHA parked and resumed, tab colours correct at each step, no submit, no application stage change. Capture blockers and add a fixture for each before widening the origin allowlist.

## Later (not before the pilot)

When a form or page is unknown, add an optional model-proposed action layer inside a strict allowlist (fill an approved fact, click a named control, never submit, never navigate off-origin), with every action logged and verified by readback. Keep deterministic ATS adapters as the default.
