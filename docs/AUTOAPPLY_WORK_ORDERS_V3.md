# AI Apply work orders v3

This is the current execution checklist for the paired TalentOS and worker changes. Evidence below was checked against TalentOS PR #168 head `80044d0` and worker PR #8 head `a32366a`. Keep the web and worker changes together; do not enable final application submission as part of these work orders.

## Verified complete

| Work | Status and evidence |
|---|---|
| WO-1 — Parked handoff expiry | Cloudflare minute schedule calls the handoff expiry route. The reviewer verified the cron fixture and parked handoff database tests on a throwaway local PostgreSQL. |
| WO-4 — Credential Assist | Password history preserves the newest confirmed version and trims older non-confirmed versions. The reviewer verified one confirmed plus four pending versions against PostgreSQL. Form and click actions wait for TalentOS save confirmation; mismatch/failure blocks and displays NOT SAVED. The reviewer verified captures 1–10 are allowed and 11–12 are blocked. |
| WO-5 — AE inbox and account state | Candidate-bound active-ticket selection, write-only key issuance, ticket and origin checks, and server-side credential outcomes are implemented. Login promotion requires ATS-specific account-area text plus a visible sign-out control; an AE can attest “It worked” when a portal uses different wording. |
| Focused checks | Worker PR #8 CI, build, 81 unit tests and 47 focused browser tests passed. TalentOS PR #168 typecheck, 30 focused tests and cron fixture passed. The two database-backed checks were also confirmed against the throwaway local database. TalentOS CI was still running at the time of the reviewer check; confirm its result before merge. |

## Open work

### WO-2 — Brave tab status and AE focus

**Status: not started.** The extension has no verified implementation of these tab behaviours yet.

- [ ] Keep status decoration non-blocking and preserve normal tab use.
- [ ] Give “Ready for your Apply click” a clear final-action colour and text label.
- [ ] Restore parked CAPTCHA status after worker or browser restart.
- [ ] Preserve the ticket/state marker when a tab is renamed or grouped.
- [ ] Add synthetic tests for all states and restart restoration.
- [ ] On the lab PC, test three simultaneously open Brave profiles, actual focus/bring-to-front, visible colours, and title survival. Record the Windows build, Brave version, profile count, expected state and observed state.

**Acceptance:** an AE can distinguish working, parked/waiting, needs help, and ready-for-human-Apply tabs by text and colour; selecting a ticket focuses the matching profile and tab without changing candidate data or submitting.

### WO-3 — Final-Apply inventory and CI contract

**Status: not started.**

- [ ] Inventory every application status and route that can show a ticket as ready for final Apply. Record the source table/field, worker transition, AE desk view, final human action, and duplicate-prevention marker.
- [ ] Add a contract test that proves the worker can prepare and reach Review but cannot obtain or invoke a final submission grant.
- [ ] Add a duplicate-attempt case and prove an AE-applied ticket leaves the ready queue.
- [ ] Run the contract test in TalentOS CI and worker CI.

**Acceptance:** the inventory matches both repositories and CI fails if a worker change can bypass the human final-Apply gate or requeue an AE-applied ticket.

### WO-6 — Lab connectivity and profile rollout

**Status: requires an AE or operator at the lab PC.**

- [ ] Sign in Tailscale on both PCs and verify the authorized team can reach the lab device.
- [ ] Configure and verify the approved console-attached viewer; do not assume a connected-device indicator proves interactive access.
- [ ] Run Brave `--load-extension` against one disposable profile and confirm the extension appears and receives the expected status.
- [ ] Review the approved candidate map and issue candidate-bound keys. Install only after the map and target profile are checked.
- [ ] Expand to the intended profiles and record success/failure per profile.

**Acceptance:** a named AE can reach the correct lab desktop and profile, the worker/extension pairing is visible, and no key or candidate binding is written to a shared or unapproved profile.

### WO-8 — Supervised portal pilot

**Status: waiting on WO-2, WO-3 and WO-6.**

- [ ] Use one approved test candidate and one supported ATS posting.
- [ ] Stop at Review. Verify the résumé, answers, account state and receipt evidence; leave the final Apply click with the human.
- [ ] Record the actual signed-in heading/landmarks and sign-out control for that ATS. Compare them with the worker marker and tune only from sanitized observed evidence.
- [ ] Record any iframe, detached `form.submit()`, off-origin sign-in or portal-specific password rule as an explicit AE handoff. Do not weaken the origin or save-before-submit checks to increase coverage.
- [ ] Capture the run ID, ticket ID, worker build, web commit, timestamps and sanitized outcome. Do not record passwords, reset links, codes or candidate answer content in the report.

**Acceptance:** the worker reaches Review without submitting, the AE can focus the correct tab, and the saved account state is supported by observed evidence or an explicit AE attestation.

### WO-9 — Handoff expiry cron noise

**Status: open.** The minute schedule currently calls `/api/cron/browser-handoffs` even when live browser handoff is disabled. A deploy before migrations 165 and 170 can emit a failure every minute.

- [ ] Add a dedicated `BROWSER_HANDOFFS_ENABLED` Cloudflare flag, default `false`.
- [ ] Gate only the browser-handoff expiry request on that flag; keep unrelated minute jobs independent.
- [ ] Test disabled (no request), enabled success, enabled route failure, and failure isolation.
- [ ] Document migration 165 and 170 prerequisites, then enable the flag only after both are applied.

**Acceptance:** no handoff route request occurs while disabled; enabling it triggers expiry once per minute, and a failure is visible without suppressing other scheduled jobs.

### WO-10 — Credential key scale and session setup

**Status: pilot constraint; scaling work open.** The current flow needs one candidate-bound key per candidate and re-entry after browser session restart. For 19 candidates this means 19 keys.

- [ ] Keep one-candidate binding and write-only scope for the pilot.
- [ ] Design a short-lived authenticated setup flow that provisions the correct candidate-bound key into its dedicated Brave profile without asking AEs to copy raw keys repeatedly.
- [ ] Add revocation, rotation, owner tracking and profile-to-candidate mismatch tests before adopting the setup flow.
- [ ] Do not create an all-candidate credential key as a shortcut.

**Acceptance:** an AE can initialize the right profile without manually selecting another candidate or broadening credential scope; revoked keys stop working immediately.

### WO-7 — Repository housekeeping

**Status: not started.** Reviewer found 63 tracked Graphify output files.

- [ ] Inventory the tracked generated graph files and identify which are stale versus intentionally documented artifacts.
- [ ] Remove only generated outputs confirmed unnecessary; keep source documentation and reproducible graph instructions.
- [ ] Refresh the graph for `src/server` after code work settles, then record its generation command and date.
- [ ] Add worker CI for build plus unit tests if it is still absent on the release base; close stale PRs and fix stale PR references after confirming their current status.

**Acceptance:** tracked generated artifacts are intentional, the graph corresponds to the merged source revision, worker CI runs on future changes, and the release documentation points to current PRs.

## Known coverage limits

Credential Assist currently does not support iframe forms, detached `form.submit()` calls, or sign-in that moves to another origin. Signed-in marker strings are synthetic guesses until WO-8 captures real portal evidence. Those cases must stop for AE handling; they are not grounds to remove the email, ticket, origin, or save-before-submit checks.

## Release order

1. Finish WO-2 and WO-3 review and tests.
2. On a disposable database, apply migrations 163–172 in numeric order and run the database-backed suites.
3. Merge the TalentOS and paired worker PRs together; run their CI on the merge commits.
4. Deploy migrations first, then TalentOS web, then the worker. Keep the browser-handoff flag off until migrations 165 and 170 are present.
5. Complete WO-6 and WO-8 on the lab PC. Keep automated final Apply disabled throughout the pilot.

## Review evidence update

The latest reviewer verified that TalentOS PR #168 head `80044d0` and worker PR #8 head `a32366a` contain the credential and cron fixes above. The database check was performed on a throwaway loopback PostgreSQL and removed afterward. That verification does not mean the changes have been merged, deployed, or tested against a live employer portal.
