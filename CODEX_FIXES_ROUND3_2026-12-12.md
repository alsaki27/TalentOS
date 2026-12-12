# Fixes, round 3 (after PR #168 `54120f0`)

For Codex. Stop new feature work until R1 and R2 are done and PR #168's CI is green.

## R1. F1 and F2 from `CODEX_FIXES_AFTER_N1_2026-12-12.md` are still not done

`54120f0` changed the forwarded-mail matcher and added the suggestion panel, but:

- `browserWorkerQueueService.ts` and `aiApplyRoutingService.ts` still append the event and outbox inserts to the core worker-result and routing statements with no flag and no table check.
- `scripts/verify-ai-agents.sh` still does not run the local-DB suites, so they still skip.
- GitHub CI on `50f18bc` failed in "Test browser submission lifecycle on PostgreSQL" with `relation "ai_apply_ticket_events" does not exist`. `54120f0` does not touch that code, so expect the same result.

Do F1 and F2 exactly as written in that file, with their tests. Then:
- run `browserHandoffLocalDb`, `browserWorkerSubmission`, `aiApplyRoutingLocalDb`, `aiApplyTicketAnswersLocalDb` and `browserWorkerCredentialLocalDb` against a loopback PostgreSQL with `RUN_LOCAL_HANDOFF_DB_TESTS=true` and the `AI_APPLY_TEST_PG_*` variables, zero skipped;
- wait for PR #168's CI to finish and paste its result into PROGRESS.md.

A local database is always available to you: start a disposable PostgreSQL on `127.0.0.1` as the earlier instructions describe. "No local database was available" is not an acceptable reason to skip a database test.

## R2. Forwarded reset mail is no longer tied to the ticket's portal

In `matchRecoveryEmail`, forwarded mail is accepted when the sender is **any** of the six allowlisted domains:

```ts
const senderAllowed = isForwarded ? recoverySenderDomains.has(senderDomain) : domainMatches(senderDomain, scope.portalDomain);
```

The Gmail query also includes all six domains for every ticket. A Paycom reset email can therefore satisfy a Workday ticket for the same candidate, if it lands in the time window. Direct mail still checks the portal; forwarded mail does not.

Fix:
1. Map each allowed sender domain to the portal hosts it may serve, for example `otp.workday.com` → Workday tenant hosts (`*.myworkdayjobs.com`, `*.myworkday.com`, `wd*.myworkdaysite.com`), `paycomonline.com` → Paycom hosts, `notifications.ukg.net` → UKG/UltiPro hosts, `icims.com` → `*.icims.com`. Base each entry on the samples; leave out any you cannot tie to a portal (for example `alert.refer.io`, `bureauveritas.com`) until an owner-approved sample shows which portal host they belong to.
2. Accept forwarded mail only when the sender domain is in the allowlist **and** the ticket's portal host is one that sender is mapped to.
3. Query Gmail only for the sender domains mapped to that ticket's portal.
4. Tests: a Paycom sender for a Workday ticket is rejected; the mapped pair is accepted; an unmapped allowlisted sender is rejected; direct mail behaves exactly as before.
5. Update `FORWARDED_MAIL.md` with the mapping and why.

## R3. Suggestion panel: accepting must do the thing

Accept, edit and reject currently only record a decision. For agents whose suggestion has a defined action, Accept must perform it through the existing service, in the same request, after the same authorization:

- answer matcher: `approveAiTicketAnswer` with the matched fact's value and `sourceRef: ai-match:<runId>:<factId>`;
- answer drafter: open the existing answer form pre-filled; saving uses `approveAiTicketAnswer`;
- blocker triage, review checker, posting screener, receipt matcher: record only (these are informational in `suggest` mode).

Tests: accepting a matcher suggestion creates the approved fact and re-queues the ticket; a second accept is a no-op; an unassigned AE gets 403; record-only kinds change nothing else. Run the new suggestion tests against the loopback database.

## R4. Where account automation actually matters

The forwarded reset senders you found are Workday, Paycom, UKG and iCIMS, which are the account-heavy portals. The worker's working adapters are Greenhouse, Lever and Ashby, which rarely need accounts. Workday is experimental and Paycom only diagnoses. So the reset bot will mostly fire on portals the worker cannot yet fill.

Add a short section to PROGRESS.md listing, from the last 90 days of tickets (read-only query: job URL host → ATS family), how many tickets went to each ATS family. That tells us whether the next adapter should be Workday (finish it), iCIMS, Paycom or UKG. Do not build a new adapter yet; just report the numbers.

## Order

R1 → R2 → R3 → R4, then continue with N2 (fixtures), the rest of N3 (reset redemption, password save, verified sign-in), and the destination resolver.
