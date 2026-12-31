# Muse-stuck tickets and the lab worker

A ticket Muse cannot finish lands in the AE Queue. The lab worker may take it from there, once, and fill a supported form up to Review. The AE clicks the final Submit.

## How a ticket is handed over

- A person presses **Send to lab worker** on the row, or **Send eligible to lab worker** for the filtered list. Both work without any switch.
- Automatic handover is on since 29 December 2026 (`AI_APPLY_MUSE_STUCK_HANDOVER = "true"` in `wrangler.toml`). Set it to `"false"` and deploy to turn it off. It acts when Muse gets stuck, and only when Muse gives a reason.
- The ticket moves to `ready_for_application` (still shown as AE Queue) and waits for the first free lab PC that may take it.
- "Muse stuck" is read from `application_stage_history`, so a handed-over ticket still shows as Muse stuck.
- A Muse-stuck ticket that someone only moves back to Ready is **not** picked up by the worker on its own. Use the button.
- When Muse records a stuck reason, the move response reports the stage saved after the automatic handoff. Muse sees whether the dedicated worker was queued or why the ticket stayed with the AE.
- App Queue shows the stored stage and a link to the AE Queue when handoff needs attention. The AE Queue shows the application stage, waiting state, and the first handoff blocker. Muse and AE tabs refresh together when Muse sends a ticket; App Queue refreshes its visible list periodically or when focused.

A ticket stays with the AE, with the reason on the row, when it may already be sent or started, is a possible duplicate, had an earlier worker run, was taken over by a person, has an explicit human or eligibility hold, the job is closed or expired, is a very large company, has no supported preparation route, or has no eligible lab PC. See `src/lib/museHandover.ts`.

No database migration is needed.

Automatic handoff still requires a supported application route, one enabled PC for the candidate, an approved résumé, and a ticket safe to prepare. A job-board listing alone does not give the worker a form to fill. Unknown portals require a verified destination and worker support before pickup. The worker stops at AE review and never performs final submission.

## Bounded AE return recheck

An authenticated, idle ATS preparation poll may recheck existing returned AE Queue tickets for candidate numbers in `AI_APPLY_RETURN_RECHECK_CANDIDATES`. The release configuration lists 10057, 10083, 10085, 10090 and 10093. `AI_APPLY_RETURN_RECHECK_LAB_LABEL` names the server-managed PC registration (`Skarion Lab - 1 VM HOST`). The label must match exactly, with no other active registration sharing its normalized label. The candidate must have exactly one enabled registration, including offline or site-incompatible PCs in that count. A self-reported profile does not establish the permitted lab. Missing configuration or missing packet/visual hold functions closes this new lane.

The sweep checks at most 32 returned tickets once per 60 seconds per PC. Existing `lab_controls` metadata stores its timestamp and rotating cursor, so a permanently blocked page cannot starve later tickets. It starts only after ordinary queued work and reviewed discovery, skips busy profiles and ticket-scoped/answer-only polls, and leaves previously handed-over stops alone. A restored PDF, supported route or another eligibility change may make a never-attempted return eligible on the next interval. It never resets an earlier worker run. The locked move compares the application revision, candidate, job and exact latest return reason and timestamp again.

Automatic handover also requires both `application_stage` and `ae_stage` to be `grunter_apply`, with one unambiguous latest history entry recording the return from Muse. A later staff decision, conflicting stages, missing return or tied history keeps the ticket with staff; automation never repairs that evidence. Explicit notes such as "do not claim" and "hold for AE review" remain with staff. The check runs again under the application lock. Staff handover and later lifecycle/custom interview workflows retain their existing behavior.

For this roster, current verified routes to the same exact employer destination or recognized posting identity count as duplicates across different job records, even when feed titles or company names differ. Discovery, routing, handover and lease pickup check those aliases before preparing another application. Unverified routes and unrelated destinations cannot establish an alias.

The return sweep filters those duplicates before its 32-ticket limit. Its cursor advances past the selected ticket even when the locked evidence check refuses the move; if every row is blocked, it advances past the whole page. A blocked first return cannot repeatedly prevent later eligible work on the same PC.

Ordinary Ready tickets for the same roster can recover the pre-claim `unsupported_platform` or `application_route_platform_not_qualified` handoff only after their exact canonical employer route is verified, supported and newer than the handoff. Job-board URLs and old, unresolved or unqualified route observations remain blocked. Existing attempts, submission records, manual takeover, restored-PDF holds, packet/visual uncertainty and other human handoffs remain authoritative. CAPTCHA, email/phone verification, SMS/OTP and authenticator/MFA returns stay with a person in both immediate and swept automatic handover for this roster. Final review and submission belong to an AE.

The same configured lab and sole-registration checks apply at discovery, locked routing, waiting dispatch and actual lease pickup. Updating a candidate's lab assignment requires updating/removing the roster scope and its configured label before the new PC can take this work. Other labs retain their existing ordinary routing and handover workflow. Clear the roster to disable the new recheck lane; the existing automatic handover switch also stops return rechecks. These are local source/config changes only; no live tickets, feature activation or deployment occurred in this change.

## Preparation-only route coverage (30 December 2026, local code)

The handover check now recognizes the exact LinkedIn posting address `/jobs/view/<id>` when the registered route is `ats_preparation` with portal `linkedin`. A verified Easy Apply classification can use that preparation-only route. The worker prepares to Review; it cannot click Submit. The generic preparation route also counts as supported when that exact origin is registered and the worker advertises it. A public form still needs exact reviewed-posting approval.

Indeed, HiringCafe and other job-board-only URLs remain blocked when no supported direct form route is configured. Freefall can retry eligible supported forms after a technical stop. It does not create a route for an unsupported job board. Duplicate checks, previous worker attempts, uncertain submissions, candidate eligibility and explicit human holds continue to block automatic pickup. The immediate/swept route sends eligible work to the worker, then the AE handles final review and submission.

For a tracked review, the worker can report a success notice only from the same exact LinkedIn posting after the Easy Apply form is gone. TalentOS validates that the notice belongs to the prepared request before updating the application to Applied. If the browser closes or no exact notice is observed, the AE uses **Mark applied** after confirming submission. The worker never clicks the final button. These code changes require production tests and release before they affect the running Lab 1 worker.

## Portal coverage on 29 December 2026

100 open Muse-stuck tickets. **None could be sent that day.** The first thing stopping each one: no employer link 33, an earlier worker run 28 (use Reset), may already be sent or started 26, unsupported site 5, candidate not applying 4, taken over by a person 2, review not finished 1, no approved PDF 1. This was read from the production database with the handover rules, assuming the pilot rollout setting (its value is a secret).

| Final employer site | Tickets | Worker has tested form code | TalentOS approves it | What is missing |
|---|---|---|---|---|
| Workday (Gentex, Axiom Space, SJ Industries, Nidec, EVS) | 5 | Yes | Yes | All had a worker run. Use Reset |
| recruiting2.ultipro.com | 1 | Yes | Yes | Had a worker run. Use Reset |
| recruiting.ultipro.com | 1 | Yes | No | May be started. A person checks it |
| jobs.ashbyhq.com (REGENT) | 1 | Yes | Yes | Muse says the candidate is not eligible |
| ats.rippling.com | 1 | Yes | Yes (public form) | May be sent. A person checks it |
| careers.uniti.com | 1 | No | No | Job system not identified |
| dailyjobs.remotejobs.synergize.co, jobapplier.app | 2 | No | No | Aggregators. Find the employer's own link |
| LinkedIn only | 76 | No, by rule | Not for worker filling | Employer link needed |
| HiringCafe or Indeed only | 10 | No, by rule | No | Employer link needed |
| No link at all | 2 | No | No | Employer link needed |

No new site approval is recommended now. None would have freed a ticket.

For the tickets with only a job-board link, Muse's notes often name a job system (UKG, Workday, iCIMS, NEOGOV, Paylocity). Those names are not verified links.

## Lab PC commands

Run in PowerShell on the lab PC. This **replaces** the PC's saved site list with every approved site except LinkedIn.

```powershell
cd "C:\TalentOS AI APP\five-candidates"
$sites = "https://boards.greenhouse.io,https://job-boards.greenhouse.io,https://jobs.lever.co,https://jobs.ashbyhq.com,https://consertus.wd501.myworkdayjobs.com,https://job-boards.eu.greenhouse.io,https://papedawson.wd12.myworkdayjobs.com,https://verizon.wd12.myworkdayjobs.com,https://axiomspace.wd5.myworkdayjobs.com,https://wilsonco.wd5.myworkdayjobs.com,https://bakerhughes.wd5.myworkdayjobs.com,https://cableone.wd1.myworkdayjobs.com,https://ferrovial.wd3.myworkdayjobs.com,https://poet.wd1.myworkdayjobs.com,https://imeg.wd1.myworkdayjobs.com,https://nvent.wd5.myworkdayjobs.com,https://barrywehmiller.wd1.myworkdayjobs.com,https://abb.wd3.myworkdayjobs.com,https://gi.wd1.myworkdayjobs.com,https://powerdesigninc.wd5.myworkdayjobs.com,https://asml.wd3.myworkdayjobs.com,https://hp.wd5.myworkdayjobs.com,https://hargroveepc.wd12.myworkdayjobs.com,https://ercot.wd1.myworkdayjobs.com,https://sjindustries.wd1.myworkdayjobs.com,https://recurrentenergy.wd12.myworkdayjobs.com,https://nature.wd108.myworkdayjobs.com,https://nidec.wd1.myworkdayjobs.com,https://invenergyllc.wd1.myworkdayjobs.com,https://ameresco.wd5.myworkdayjobs.com,https://ameren.wd1.myworkdayjobs.com,https://solvenergy.wd1.myworkdayjobs.com,https://evs.wd108.myworkdayjobs.com,https://techwave.wd108.myworkdayjobs.com,https://gentex.wd5.myworkdayjobs.com,https://aes.wd1.myworkdayjobs.com,https://coke.wd1.myworkdayjobs.com,https://edwards.wd5.myworkdayjobs.com,https://kla.wd1.myworkdayjobs.com,https://medtronic.wd1.myworkdayjobs.com,https://vhr-otsuka.wd1.myworkdayjobs.com,https://recruiting2.ultipro.com,https://recruiting.paylocity.com,https://www.paycomonline.net,public-https"
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\run-dedicated-worker.ps1 -SaveSettings -Sites $sites
$env:TALENTOS_APPLICATION_ROUTES_ENABLED = "true"
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\run-dedicated-worker.ps1 -KeepRunning
```

The routes line lasts only for that window, so run it again before each start. A `TALENTOS_ATS_PREPARATION_ORIGINS` value in the Windows user settings wins over the saved list.
