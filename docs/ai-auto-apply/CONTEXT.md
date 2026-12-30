> **Current production state:** [docs/CURRENT_STATE.md](../CURRENT_STATE.md). Below are dated change notes and the 14 December reference. Their statements about switches, deployment, pushing and verification describe that date.

## Run the handoff tests on Windows

Use PowerShell 7, Node 22 and PostgreSQL 17 binaries, including `initdb.exe` and
`pg_ctl.exe`. Use fresh TalentOS and talent-os-ai checkouts without local environment
files or live worker data. Run `npm ci` in both, then `npm run build` in talent-os-ai.
From the TalentOS root, adjust the two local paths and run

```powershell
pwsh -NoProfile -File .\scripts\Test-Handoff-Postgres.ps1 -WorkerRoot ..\talent-os-ai -Bin 'C:\Program Files\PostgreSQL\17\bin'
```

The runner creates a temporary cluster on a random loopback port, checks the
connected server, user and database, then runs `aiApplyRoutingLocalDb`,
`mcpApply.localDb` and `museQueue.localDb` sequentially. It sets the two database
URLs, a temporary `PGPASSWORD` and the test worker root for this process.
It keeps the password out of URLs, restores the environment on exit, stops
PostgreSQL and removes its temporary directory. If shutdown fails, check the
reported temporary directory and cluster before cleaning up. Never point the
underlying test suites at a shared database.

On 30 December 2026, all 293 checks passed against the merged #328 code with
the worker built from `8fc8ab9`. This covers synthetic queue transitions and
handoff. A ticket appearing in the AE queue does not prove a lab claimed it.
Confirm the ticket's run history and worker identity before reporting a live
claim. Final review and submission stay with the AE.

## AE return recheck (30 December 2026, local only)

The local consistency follow-up rejects contradictory AE queue stage fields in the application PATCH before any write. It reproduces and closes a path where an unchanged `ae_stage` let a different `application_stage` bypass the Muse transition and history checks. Custom interview status mappings and later lifecycle stages keep their legacy mirror rules. Automatic return handover requires matching stage columns and one current latest return history record, including under lock; it leaves existing conflicts for staff inspection. Roster duplicate checks now compare current verified employer destination identities across distinct job records before preparation. No live data repair, migration or activation is included.

`aeReturnRecheck.ts` adds a bounded idle ATS-poll sweep for the five configured Lab 1 candidate numbers. `aeReturnPolicy.ts` binds those candidates to the uniquely named active server lab registration and exactly one enabled candidate registration through discovery, canonical routing, waiting dispatch and actual claim. Offline or incompatible duplicate registrations still block. Existing `lab_controls` metadata holds a 60-second throttle and rotating 32-ticket cursor. Scoped polls and busy profiles cannot start the sweep. Missing packet/visual hold schema fails the new roster lane closed without adding those schema dependencies to ordinary discovery outside the roster.

A never-attempted returned ticket must still satisfy the existing handover rules. Under the ticket lock, the automatic move compares its exact application revision, candidate/job, latest return reason and time; rechecks the current review/PDF, enrollment, candidate, posting, duplicate, worker ownership and human holds; and leaves final submission to the AE. Existing automatic handover outside the roster retains its previous workflow. Normal Ready pre-claim `unsupported_platform` / `application_route_platform_not_qualified` handoffs in the roster become eligible only with a newer verified canonical employer route and qualified preparation policy, while prior attempts/receipts and human holds remain blocked. A board link alone never qualifies.

See [MUSE_STUCK_HANDOVER.md](../MUSE_STUCK_HANDOVER.md) for configuration and assignment-transfer requirements. This source change introduces no schema and has not been deployed or activated. Disposable focused PostgreSQL tests cover recovery, changed route evidence, stale revisions, duplicate PCs and races; production data and browsers remain untouched.

## Apply Desk private plugin (0.3.1)

The production Worker config enables `AI_APPLY_DESK_ENABLED` with TalentOS staff OAuth and a dedicated D1 grant store. Both existing queue flags are required. Set the desk flag to false to disable new connections and handoffs. The separate OAuth resource `/api/mcp/apply-desk` exposes an assigned inbox, ticket diagnosis, employer link comparison, masked account status and a preparation preview. It does not inherit the general MCP key or write tools. ChatGPT or Claude researches public career listings, checks the exact URL against the ticket and coordinates recovery through the existing worker. Only the authorized staff session can confirm a single revision on `/ai-apply-queue/desk`. AEs see assigned work. Managers supervise and can confirm unassigned work. Existing human holds, portal policy, enrollment, Pause, worker leases and receipt checks remain authoritative.

Chat lists Ready and returned AE Queue work together. The `queue` filter separates Ready work from tickets with a recorded return. Active Muse tickets are excluded. Existing automatic handoff stays on for eligible returns. Remaining cases link to the AE Queue with a coded blocker. A duplicate enabled lab registration blocks a new desk handoff and a returned-ticket pickup. Missing or offline profiles never cause selection of an unrelated PC.

The confirmation uses `routeAiApplyTicket` with the approved PDF, a specific registered worker, an ATS-only origin and a server-projected revision compared again in the locked insert. Current native lanes are Greenhouse, Lever, Ashby and Workday. An existing worker attempt may be retried through the desk only for a newly approved PDF export or newly confirmed effective sign-in on that ticket after the corresponding stop. Preparation stops for human challenges and final review. Only the human submits. Other routing workflows retain their existing controls.

See `src/server/services/applyDesk{,Sql,Mcp}.ts` and the Apply Desk cases in `src/test/services/aiApplyRoutingLocalDb.test.ts`. See `docs/ai-auto-apply/apply-desk/README.md` in the worker repository for staging and OAuth. Disposable integration tests cover ownership, concurrent confirmations, changed evidence, canonical route conflicts, worker claims, the lease-bound broker and review-tab freshness. The separate D1 binding stores one-hour read grants. No application database migration is required. Legacy MCP handoffs now open a confirmation link.

## Mixed reviewed generic preparation (22 December 2026)

`AI_APPLY_REVIEWED_GENERIC_FORMS_V1=true`, together with canonical routes, managed playbooks and the existing `AI_APPLY_GENERIC_FORMS_V1=true` ceiling, enables a separate exact-grant lane for independently approved `generic_form_apply_v1` playbooks. The matching worker opts in with `TALENTOS_REVIEWED_GENERIC_FORMS_V1=true` and `TALENTOS_GENERIC_FORMS_V1=true`; it advertises `reviewedGenericPreparationSupport:1` on availability and claims without claiming global portal-access support. Availability stores this transient capability in the existing Lab controls metadata and clears it when a client omits support. No migration is introduced.

Only the exact approved generic write profile requires this grant. Routing requires a currently advertised compatible worker; claims and protected reads recheck the candidate, ticket, verified canonical destination, independently reviewed capture, exact playbook version, expiry and operations. Grant or capability loss cannot fall back to generic writes. Ordinary native forms, approved embedded Greenhouse and reviewed employer account routes retain their existing contract. `AI_APPLY_PORTAL_ACCESS_V1=true` keeps its original strict all-claims contract. Unqualified forms remain inspection or staff qualification work. The deployment enables this mechanism but adds no generic origins or grants: an exact generic origin must be registered after its write playbook and capture are independently approved. Formlabs and Lucid keep the public embedded Greenhouse route and must not be reclassified as generic.

## Freefall form reinspection pilot (22 December 2026)

`AI_APPLY_FREEFALL_RECOVERY_POLICY` is a separate expiring deployment policy with mode `recover`, model `freefall-local-text-v1` and handler `form_refresh_v1`. It uses the existing immutable ticket-event journal. No schema migration is required. Only a normal Ready ticket with its candidate, profile, approved ticket PDF, permitted destination and current preparation lease can receive a grant. Supported native forms, individually approved generic forms and the explicitly approved embedded Greenhouse provider frame share a single structural reinspection handler. The worker can retain its verified partial draft baseline before a PDF upload. Portal, account and final submission permissions remain governed by the ordinary preparation policy.

`POST /api/browser-worker/v3/jobs/[id]/freefall-recovery` reserves an observation, records a coded result, independently authorizes a single immediate form reinspection, then records its verified outcome. All authorizations recheck the current policy, pause and normal lease under worker-first database locks. Duplicate authorizations fail. The shared journal enforces one action per blocker fingerprint, two per ticket across restarts and 60 per worker per hour. Staff can inspect safe coded evidence through the authenticated run audit and AI Apply run details. Initial production operation is a supervised one-job-per-available-platform pilot. It does not complete the planning documents' statistical promotion gates.

## Managed embedded Greenhouse preparation

An employer-hosted Greenhouse form on the exact Formlabs or Lucid Motors job URL may use a managed playbook only after staff enroll its route, review one matching fingerprint capture and approve the playbook. The playbook includes both `generic_form_inspect_v1` and `greenhouse_embedded_apply_v1` with Human only account handling. The posting's numeric ID must equal `gh_jid`. A generic approval alone remains generic. For a new embedded observation the case scope retains the exact posting path so staff can enroll that path explicitly. The approved capture, profile and version are checked again when the worker claims the ticket and accesses its leased resources.

Only an eligible public ATS-only claim with playbooks enabled and acknowledged carries `embeddedGreenhouseDiscoverySupport: true`. The worker requires this explicit server acknowledgment for the embedded route. An older server's public claim keeps generic discovery and its existing grouped route scope.

## Lab 1 review and answer priority

Current manual Review status requires a fresh proof of the native green tab group. The worker periodically posts exact request IDs from its retained, profile-bound draft monitor to the authenticated `review-inventory` endpoint. An acknowledgement expires in 90 seconds if the worker or helper is unavailable. A receipt remains historical, and the current queue displays Review tab needs verification when fresh presence is missing. The endpoint reuses the existing Lab worker controls record with bounded runtime presence metadata, scoping reconciliation to the registered worker, advertised candidate, profile version and current Review. A competing worker session cannot take over an active presence lease. A missing proof after restart can record staff attention through the existing loss endpoint. Exact retained proofs may recover the existing draft on a fresh authorized claim. Closed, navigated or otherwise uncertain tabs require staff inspection of submission status before requesting a fresh application.

A worker that polls within an explicit preparation ticket list checks verified, same-request approvals ahead of ordinary scoped pickups. It never restarts unrelated applications. A manual Review result that the worker has already acknowledged allows an AE to record AE Applied without waiting for the old preparation lease to expire. Live leases and unresolved submission receipts still block the stage change.

Eligible verified answer restarts that have never been leased may refresh their pickup window while the registered candidate or PC is busy. Scoped claim checks and busy answer-only availability renew at most once per five minutes and until 45 minutes after creation. The original 15-minute live window, exact binding and scope remain mandatory. A timed-out row or expired lease cannot be revived by this refresh.

A staff-reviewed personal Phone number from the imported Candidate Details Word paragraphs is eligible when its complete approved digits match the current candidate profile. TalentOS sends an explicit verification flag for that fact only on leased ATS preparation. Original source and revision remain intact. An expired, conflicting or previously failed AE approval stays subject to review.

## Claim interruptions before commit (21 December 2026)

The Lab claim transaction distinguishes a database connection failure, a failure during the SQL statements and loss of the commit response. A confirmed connection interruption before commit can be retried once on a fresh connection. A pre-commit failure still reaching the worker can use the short retry schedule. A lost commit response, missing phase information or failure after a lease remains subject to the full lease wait. The driver does not replay a claim on its own. No claim parameters or applicant details are logged.

## Answer priority on Lab 1 (21 December 2026)

The scoped listener can close an expired answer lease or an overdue pickup as failed. It checks the same application list, profile, PC and original answer request before doing so. An expired lease never authorizes a repeat attempt. An initial staff reset can use either normal pickup or an explicit PC with a matching staff reset event.

An approved submission record for Location or Location (City) must match the candidate’s current location, personal approval and recording revision. A stale, hidden, dismissed, conflicting or unrecognized entry stays open. A menu still requires a matching option. This check does not extract a city from a street address.

An explicitly limited answer-only follow-up can also retry one missed contact field from an initial staff reset. It must be the only reported question, already approved before that attempt and resolved now. Name, personal phone and city are the only eligible labels. A retry cannot trigger another contact repair. Later profile edits, answers saved on a different job, other questions and general polling cannot start this path.

The AI Apply Queue shows “Priority · Answers approved” while an answer restart waits for a free slot. A scheduled pickup still displays its working-hours restriction. Both badges use the same original-run match as the claim service. Changing a request or answer destination replaces its link on the next queue update.

Approve the last outstanding answer from the ticket or its linked candidate question. The original PC can pick up that ticket ahead of ordinary queued work as soon as the candidate is free. A partial approval, an earlier approval on another application or a general profile edit cannot restart the ticket. Active work keeps its lease. The PC checks for an approved stop again after reconnection if no new request was created immediately.

For a restricted follow-up after a one-pass batch, the worker can prefix its preparation scope with `answers:`. Both endpoints acknowledge `answers`. The server limits scheduling, recovery and leasing to the listed application IDs, and leases only a verified answer restart linked to the same candidate, application, job and previous missing-answer report. This mode excludes ordinary requests, resets, discovery and submission. It creates no new permission or database schema.

## Repeated candidate questions (21 December 2026)

The queue, ticket editor, AE notices and Profile Overview check the same current candidate revisions and each run’s reported choices. A later missing-question report alone no longer expires an approved personal contact field, an exact professional answer or the specific current/future sponsorship question with an exact Yes or No option. A saved first name is eligible. A full name alone cannot supply a first name. The worker must still verify the entry on the site.

Keep requests open for conflicting, expired, declined or unreviewed evidence, ambiguous or changed options, employer-specific declarations and a repeated failure after an AE approved that answer on this same posting. Never substitute NA, N/A and Not applicable for each other. The candidate profile groups identical reusable questions after each ticket’s checks and links to the latest matching ticket. Distinct menus remain visible. Earlier observations stay in history.

Resolving a pending question does not authorize a reset. Automatic recovery still requires a new approval on the exact request. When existing answers cover everything, use **Review ticket status** to inspect the run. A resolved question is not proof that the worker filled the field or submitted the application.

## Native portal access denials

The ATS preparation worker can report `posting_access_denied` for an unauthorized, forbidden or rate-limited response. The AI Apply Queue includes these stops in its site-access issue filter and provides a manual staff handoff to the exact ticket. The blocker triage guard sends them to browser help. Staff inspect the candidate's registered browser and wait for access to be restored before retrying. Confirmed verification remains a separate human gate, and a missing posting remains a separate stop.

## Worker answer delivery and long reports (21 December 2026)

Phone, Phone number and Mobile phone number look up the same candidate approval. The resolver compares complete numbers while ignoring ordinary spaces, dots, hyphens and area-code parentheses. An explicit +1 can match exactly ten domestic digits with valid North American area and exchange prefixes. The comparison never supplies a country or changes the approved phone text. Other international prefixes remain significant. A profile phone alone cannot authorize a worker entry.

The profile conflict warning, leased answers and repeated-question check use the same comparison. Conflicting digits, invalid numbers, extensions, a stale profile citation, expired or unapproved answers, and a previous failed AE answer on this posting still need attention. Work, emergency, reference, extension and country-code fields are separate questions.

For repeated First name, Last name and Phone questions the staff list checks each verified submission against its recording, candidate, approved fact revision, original question and exact answer. A multi-word first name remains intact. Each name part requires its own approval. A phone entry must also match the current profile number. A missing, unapproved or dismissed recording cannot satisfy this check. A duplicate recording cannot hide an earlier failed AE answer from the same posting. This lookup returns references only and does not treat a recording as proof that an application was submitted.

“Will you now or in the future require sponsorship ?” and the identical question without the space before the question mark share a lookup key. The alias does not cover another country, employer, or differently worded declaration. A current candidate-wide Yes/No skill approval can agree with an identical menu or text answer. All supporting records must still be approved, valid and unexpired. Conflicts remain blocked.

For a worker report of up to 50 pending questions, the background Answer Matcher checks pages of at most 20 under a shared deadline. It selects approved references independently per page and returns original worker question indices. The event can carry up to 20 unanswered indices and prioritizes draftable questions on long reports. The Answer Drafter still attempts at most three suggestions. Neither agent approves an answer. The AE desk binds clickable matches to the current first 20 pending questions, keyed by the same page used by the matcher. Later questions move into that window as earlier questions are resolved.

The local PostgreSQL worker-delivery fixture in `atsPreparationOnly.localDb.test.ts` checks separately approved First Name, Location (City), sponsorship, and matching and conflicting skill answers. With `AI_APPLY_WORKER_TEST_ROOT` pointing to a compiled local worker, it also runs that worker’s facts parser against the leased response.

## AI Apply Queue actions (21 December 2026)

Use **Run status → Answers needed** for unresolved questions on current tickets. The queue checks approved answers before counting or paging. **More filters** includes the original job source, destination and issue type. **Worker reported missing answers** uses the recorded reason, which remains available after approval. Search accepts up to 100 exact ticket numbers such as A#41011, A#41012. A filtered reset covers all matching pages and leaves Review drafts alone unless **Review reached** is selected.

**Questions to answer** links only outstanding prompts. **Questions reported in this attempt** shows the remaining original labels as read-only text, including when every prompt is resolved. The queue previews the first reported label if nothing remains pending. An unavailable assignment check does not expose labels in the current answer panel. The labels do not confirm that the worker entered any values.

Run status shows the specific blocker and its next action. For current questions, a single batched read checks the latest worker request, candidate and AE assignment. Managers can answer across assignments. The queue displays the pending count and first question. **Answer questions** opens Profile Overview on that ticket, with the first pending question selected. The editor checks access again before saving. The original worker report remains available in history.

When no answers are pending, **Review ticket status** opens the current run. If the lookup cannot confirm access or freshness, **Check AE assignment** opens the answer desk. Browser and account holds open the run instructions and worker availability issues link to Workers. The queue shows the job title as text and omits job description buttons. No navigation link claims a ticket, resets a run or authorizes submission.

## Scoped preparation and poll recovery (21 December 2026)

For a ticket-limited rerun, an authenticated PC sends the same `X-TalentOS-Preparation-Scope` header on availability and claim requests. Supply 1 to 100 distinct lowercase application UUIDs separated by commas. Both endpoints require preparation-only mode and acknowledge the restriction with `X-TalentOS-Preparation-Scope: active` on success. If acknowledgement is missing the client must stop. The restriction narrows eligible pickups, expired lease handling, pending staff resets and scheduling. It disables automatic discovery and other recovery for that poll. It grants no access, reset or submission permission. Without the header, the usual queue applies.

Idle preparation profiles can pick up pending staff resets and reviewed jobs while another candidate is active. A leased profile stays exclusive. The PC limit, profile pause, legacy lease exclusion and serialized final claim remain enforced.

The claim transaction can retry once after a PostgreSQL serialization failure or deadlock that explicitly rolled it back. An unexpected claim error logs a fixed phase and error category without applicant values, query text or credentials. Only a proven absence of a lease allows a 500 response to carry `X-TalentOS-Claim-Outcome: no-lease`. A disconnect during commit and a failure while building an issued lease response remain ambiguous.

## Site inspection and changing form controls (21 December 2026)

An inspection-only worker reports `portal_discovery_only` and records a separate portal case. It loads no candidate answers or PDF. The staff link opens the matching run and the details link to its application ticket. The recovery coordinator can suggest checking the posting, controls or adapter and flags repeated stops for investigation. It cannot reset a ticket or authorize an action.

Ten additional Workday posting paths have exact native preparation policies. Other requisitions on those hosts stay eligible only for their own configured routes. The corresponding Lab 1 launcher uses `TALENTOS_MANUAL_ACCOUNT_POSTINGS` to keep these ten postings out of automatic account creation, sign-in and recovery. Deploy the matching worker and launch settings together. No job link, approval, database schema or submission permission changes.

A Workday tenant entry with `"postings":"all"` accepts every posting on that exact host for preparation. It replaces the posting lists for the 18 reviewed tenants. It does not allow other tenants, and it does not add those tenants to ticketless credential capture. `TALENTOS_MANUAL_ACCOUNT_POSTINGS` lists single postings, so check account policy before a Lab PC prepares other postings on these tenants.

## Ticket answer recovery and Review drafts (21 December 2026)

Approving the last required answer can restart only the ticket and worker request where it was approved. The answer stays available on future applications under its existing reuse rules. Profile edits, submission reviews and answers on other tickets do not request a restart. Staff can still reset a paused ticket individually.

When a PC reconnects, recovery checks the latest relevant approval against the original request. Candidate replies also require a matching active email thread and question. This prevents an earlier partial approval on a sibling ticket from restarting it when another job supplied its last missing answer.

General **Reset all** skips drafts awaiting manual Review, including those with expired browser leases. Choose the **Review reached** filter to reset eligible Review drafts as a group, or use an individual ticket reset. Existing eligibility, submission and staff takeover checks still apply.

## Repeated questions and exact choices (21 December 2026)

The staff desk and background Answer Matcher check current approvals across the candidate’s answer bank before choosing up to 200 personal references and 200 shared references. Exact question labels come first, followed by formatting variants, matching experience scopes and related wording. Ranking only selects evidence for the matcher. A similar label never approves an answer.

A fresh personal text or Yes/No approval can satisfy the same question in a menu when it matches one unambiguous choice. `NA`, `N/A` and `Not applicable` remain distinct. An unanswered field, a refusal and an expired record never supply one of those answers.

When the worker reports a question again after approval, the AE may see the earlier professional answer on that ticket. **Load for review** copies it into the editor and keeps sharing off. The AE must still check the value and choose **Save and approve**. The historical question list does not expose these values.

## Reviewed employer account routes on Lab 1 (20 December 2026)

An opted-in reviewed account lookup may include the active candidate’s full name, phone and country for a new registration. The response is bound to that candidate and application. The worker checks for conflicts and keeps these details separate from application approvals. A stored account, other worker, changed ticket or missing permission receives no registration contact.

The LinkedIn handoff can carry a separate `employerAccountRoute` only for a reviewed draft. The sole approved account route is Bunge’s SuccessFactors tenant for requisition 47732. The worker must verify the employer, tenant and requisition before using the account route. Standard account routes require the same HTTPS origin as the reviewed employer page. None are enabled. The LinkedIn posting and preparation policy stay pinned.

Every credential operation rechecks the active lease, Lab 1 registration and controls, ticket and profile pin, approved login email and Pause. Tenant credentials use encrypted versions under a reserved internal key. No credential is looked up by shared host or copied to the legacy store. The worker must stop for consent, human verification and final review. This grant excludes account recovery and application submission.

## Temporary Lab 1 signup verification

LAB_SIGNUP_VERIFICATION defaults off. A time-limited grant binds an application, candidate, job and Workday tenant. The broker checks the active lease, unique Lab 1 registration and pending signup from that worker request. One email verification is permitted. Password resets, other sites, extra tickets and application submission receive no additional permissions. Human verification still stops automation. Remove the grant or let it expire to end access.

## Reviewed LinkedIn employer links on Lab 1 (20 December 2026)

`AI_APPLY_LINKEDIN_EMPLOYER_HANDOFF=lab1-reviewed-v1` allows one uniquely named, authenticated Lab 1 PC to receive an optional employer destination on a LinkedIn preparation lease. The four reviewed entries bind the application, candidate, job, registered profile version and canonical posting URL. Three specify one exact employer page each. The remaining entry permits inspection only. A compatible worker must independently verify the posting, employer, exact destination and application form before entering approved facts or attaching the ticket PDF. The grant never permits another hop or final submission.

The saved posting, browser policy and résumé receipt remain unchanged. A pause, submission-capable request, managed playbook, canonical route or binding mismatch prevents this grant. Unset the switch to stop new grants. Existing human verification, consent and manual Review still apply.

## Live AI Apply staff notifications (20 December 2026)

When the AI queue is enabled, a person who can act on a ticket should find the right job directly from the alert. The existing queue projection remains the authority for attention. Neither receiving nor reading an alert changes application stage, approval, submission, or worker ownership.

- **Delivery.** Active eligible Application team members and the active ticket owner each get one personal copy. The team copy takes precedence for someone who holds both roles. When neither exists, the configured `AI_APPLY_FALLBACK_MANAGER_ID` is used only if it still identifies an active eligible manager or admin. An invalid or absent backup does not broadcast the ticket. Needs attention remains available.
- **Access.** Candidate profile → Profile Overview → Application team → Edit assignments changes recipients. Both insert and read recheck the current assignment. Removed staff lose team notices, including history. Independent ticket ownership still permits access to that ticket. New staff receive outstanding work during the next feed reconciliation.
- **Actions.** A circular briefcase and bell button stays above the chat assistant on AI Apply staff pages. Its red count covers all open AI Apply requests for that person. The panel shows the newest four at the top and lets users browse older open alerts in pages of four below them. Opening a job or question or using the envelope marks the alert as read in the inbox. The alert remains in the circle while the issue needs attention. Closing the panel preserves read status. During a connection failure the circle stays visible, hides stale details, and offers a refresh. Open job goes to the run or exact application. Managers and the owner can open a question directly. A grunter can explicitly claim an unassigned question. Another owner’s question opens the job for inspection. The existing AE Assist claim path stays available.
- **Completion.** When an alert from the newest four or the currently displayed older page is resolved, a centered checkmark and Solved label appear for six seconds in the circle or open panel. The bell and history also show a Solved badge. Once the queue no longer needs that action, the original alert is marked Solved on reconciliation, including previously read copies. Solved describes the alert only. A new blocker or next pending question can raise an unread alert for the same application. No completion button bypasses worker or review checks.
- **Refresh.** A visible tab opens one authenticated server-sent event stream. The server samples the recipient’s database state about every two seconds, emits refresh signals without ticket contents, and periodically reconnects to refresh authentication. The browser rereads the access-controlled feed on these signals, on focus, and periodically for missed events or time-based stops. If streaming is unavailable, the visible client checks roughly every five seconds. Closed tabs do not receive operating system notifications.
- **Operations.** No schema migration or worker upgrade is required. The server and web client must ship together. For a smoke test, use a test candidate with a blocked run, active manager and two separate grunters. Confirm the newest four, older pages, retention after opening an alert, read isolation, role replacement, exact question link, second-claim rejection, and Solved history. Do not use a real submission to check these functions.

The design and regression scenarios are in `openspec/changes/ai-apply-live-staff-alerts`. The PostgreSQL tests require disposable loopback PostgreSQL via `AI_APPLY_TICKET_TEST_DB` and an installed PGlite module via `AI_APPLY_PGLITE_PATH`. The desktop/mobile Playwright spec uses local staff fixtures with synthetic responses. No candidate or staff data belongs in the test fixtures.

# AI Auto Apply context

## Approved compensation periods (22 December 2026)

The fact resolver may complete a missing period from another current approved personal compensation expectation with identical amounts and currency. It returns the complete approved source value, fact ID and revision, retains the earliest expiry, and adds candidate-wide scope only on the leased preparation read after verifying NULL job scope. Pending-answer checks reuse that same source. A conflicting, unapproved, expired or other-job source leaves the question pending. Formatting and native input constraints never choose a range endpoint or infer annual versus hourly from the amount.

## Review tab ticket labels (22 December 2026)

The authenticated worker claim includes an optional positive integer `applicationNumber` read from the claim's bound application. Compatible helpers show that A# in native tab-group labels, so an AE can find the same ticket from the queue. This is display metadata; request IDs, profile/PDF bindings and Review verification control the actual browser association. Older workers may omit the label. No schema or rollout permission changes are required.

## AI Apply Queue • Workers

The Workers tab at /ai-apply-queue?tab=workers uses the existing admin/manager
registration and revocation routes. Apply sql/neon_fixes/201_lab_worker_controls.sql
after 200 before enabling the updated UI. The migration is additive. Workers without
saved controls retain local defaults. The existing queue switch and enrollment rules
still apply. No ticket, origin, credential or submission options can be set by PATCH.

One PC registration uses one local key. Register the PC, save the one-time key locally
using the dedicated runner's SaveKey option and connect locally provisioned profiles.
Only profiles actually advertised by the PC may be managed. Pausing a PC or profile
stops new AI Apply leases without cancelling existing work or extending queue deadlines.
Removing a profile disables pickup until restored. Deleting a PC revokes its key and keeps
history. PC limits cap the worker's local capacity. Lowering them drains active work.
Revision checks prevent overwriting concurrent edits. Each update records the actor and
change in lab_worker_control_events.

For Windows colors, install the matching worker with TALENTOS_WINDOW_COLORS=true.
Use one dedicated Brave data root per candidate. Stop any older standalone color
helper before enabling the integrated one. The color sync timestamp tracks requests
from the helper and does not prove that a specific window is visible. The Windows PC
must still be powered on and have a running worker. No remote shell is exposed.

Verification uses the disposable AI_APPLY_TICKET_TEST_DB on 127.0.0.1 with
AI_APPLY_WORKER_TEST_ROOT set to the built worker checkout. Run the labControls,
browserWorkerQueueRoutes, aiApplyRoutingLocalDb and aiApplyQueueDisplay Vitest suites.
Run node scripts/test-lab-workers-ui.cjs with TEST_BRAVE_PARALLEL_EXE pointing at Brave
for a synthetic registration and controls test with no real dashboard requests.

## Staff reuse and previous portal questions (18 December 2026)

Managers and admins can select **Reuse this answer for all candidates** on any pending AI Apply question, including an accepted draft. It starts unchecked. For a personal question, TalentOS offers the shared answer as an editable suggestion on an exact matching question for staff to verify for each candidate. A candidate record or conflicting profile field takes priority. Shared suggestions carry the `staff-review:` source prefix. They stay out of automatic worker answers and AI prompts. Existing ordinary global answers keep their original behavior.

Migration 198 records worker-reported questions, offered choices and manual Review field labels in `candidate_portal_questions`. It keeps no displayed answer values. The one-time backfill uses available queue and legacy preparation reports. Missing records and fields the worker never reported cannot be reconstructed. Removing a job or ticket preserves the history. Removing its candidate removes that candidate's history.

AE Assist and Automation show **Previous portal questions**. A live question stays on its ticket. Afterward, the assigned AE, current candidate team or manager can approve a new candidate answer without reopening that ticket. A ticket assignment alone ends with the ticket. Profile Overview also shows unresolved historical questions to managers. Approvals protect existing answers and never submit applications.

Run the isolated PostgreSQL tests with `AI_APPLY_PGLITE_PATH` pointing to a local PGlite package and `npx vitest run src/test/services/candidatePortalQuestions.postgres.test.ts src/test/services/aiApplyStaffNotifications.postgres.test.ts`. The manual production workflow verifies the migration checksum, snapshots schema metadata and checks queue coverage after applying it.

## Posting-specific Workday and Greenhouse preparation (18 December 2026)

An entry in `AI_APPLY_ATS_PREPARATION_SITES` can limit an exact Workday or Greenhouse origin to a nonempty `postingPaths` array. Each path must identify a single posting including the site or tenant and the requisition number. Use the exact saved path. Wildcards, tracking parameters and truncated IDs are invalid. Existing site entries without this option keep their previous scope.

The router, claim and leased reads check the same list. The PC must advertise the exact origin. Only the matching posting enters native preparation. Other links on that host keep ordinary public inspection eligibility when enabled. Stale public leases cannot claim a newly scoped posting. Use a fresh staff reset for an eligible Ready ticket. The worker receives only the selected job URL and its usual ATS policy. A restricted entry cannot enable ticketless credentials. Tenant, managed playbook, approval, profile, PDF and manual submission checks remain in force.

Test with `npx vitest run src/test/services/browserWorkerAtsPolicy.test.ts src/test/services/postingScopedPreparation.postgres.test.ts src/test/services/portalRouteScope.test.ts src/test/services/employerCredentialAssistService.test.ts`. The SQL scenarios use an isolated in-memory instance when `AI_APPLY_PGLITE_PATH` points to a local PGlite package.

## Candidate-scoped LinkedIn link and graduation year (18 December 2026)

On a GET of a leased ATS preparation's `/facts`, the worker sends `X-TalentOS-Resume-LinkedIn-Candidate` with the leased candidate's exact UUID. Since 25 December 2026 current workers send it for every candidate. The server then returns the public LinkedIn link on the selected approved résumé, with evidence `document:tailored.header.linkedin`, in place of an older saved copy or a different overview link. A declined LinkedIn answer, or one staff gave for this exact posting, still decides. Nothing is written to the profile or answer bank. Drafts, navigator requests, prepared reviews and other lanes do not receive this link.

With `X-TalentOS-Self-Identification: v1` the same response also carries `selfIdentification`: the candidate's own saved gender, race, veteran and disability fields. An empty object means that nothing is saved. Answer agents, drafts and saved reviews never receive these fields.

The same header also returns two facts for reading questions, not answers to fill in:

- `relocation`: `open` (the profile's yes or no, left out when nobody set it) and `preference` (preferred locations and location preference). The worker ticks every US office on a "which offices" question only when this and the approved relocation answers agree that the candidate would move anywhere in the US. To allow it for a candidate, write "Open to relocate anywhere in the US" in the location preference on their profile.
- `jobLocation`: the ticket's own posting location. The worker uses an approved US work authorization or sponsorship answer for "the country where this job is located" only when every place named is in the US.

An answer to "How did you hear about…" that staff approved for all jobs is marked `candidateWide` and used on every posting. An answer for that posting still decides over it.

When the selected résumé contains one school with a graduation date and no separate major field, the worker can use the year if the school and degree match approved answers. If the degree names the approved major and the saved date includes a valid month, the worker also receives the exact graduation date from that résumé. A year alone never supplies a month or a start date. Conflicting or blocked education answers still prevent reuse.

## P29 ticket releases (18 December 2026)

On an individual staff retry, identify P29 by the recorded command and exact version ID plus the P29 document digest. The original writer used Python JSON with sorted keys, ASCII escapes and spaces after separators. Check this representation separately from Studio's compact JSON. Keep the complete Ready snapshot and edit audit checks. Require the AE review, stage actor, snapshot reviewer, release approver and export creator to agree at the Ready transition. A later approved application review can have another reviewer and must not replace that résumé approval.

Verify the original export binding, one-page A4 release evidence, SHA-256, byte length and readback before handoff. An ordinary retry stops when the original file cannot be reproduced exactly. Keep Studio's own revision rules for other releases.

An admin or manager can explicitly request a separate print on an individual blocked ticket. Verify the exact approved P29 version against the Ready snapshot, original receipt, document hash, identity and layout before recording a new export. Preserve the original export and receipt, bind the new file to that same version, and recheck routing. Keep approval, candidate, job, content and formatting unchanged. Automatic pickups, batch resets and submission requests cannot opt in.

## Verify the individual ticket's Ready snapshot (18 December 2026)

For a conflicting revision on a single staff retry, match the latest queue review and its immutable snapshot with the approved version selected by this application. Check the candidate, job, workflow, reviewer, content, formatting, text and subsequent edit history. A standard revision still needs the original digest. An external revision label cannot authorize a file. The original export, content checksum, PDF checksum and size must verify before storage or worker handoff.

If the proof is incomplete, the ticket displays which check failed and whether the export points to a local PC. No other résumé, approval or job link is substituted. Final submission remains manual.

## Exact PDF recovery and form routing (18 December 2026)

For older exports, the review can predate the last write to the PDF metadata. Recovery checks the named reviewer and both content and file checksums. When it cannot establish a match, staff can see which evidence failed without opening private answer data.

Staff can retry a single ticket with an unavailable PDF. Recovery checks the selected approved version, completed workflow, evidence, review, original export ID and released PDF checksum. Only identical bytes may be staged under that export. A changed selection, conflicting receipt, stale retry or unverified file stays blocked. Review and application content remain unchanged. The ordinary routing checks still apply after recovery.

Preparation may supply an independently verifiable same-posting URL on Greenhouse or Lever. This leaves the saved link intact. The navigator and portal case endpoints authenticate machine requests with the worker and active lease. Discovery without an approved profile does not authorize form entry. Final submission stays manual.

## Reset after a second review (17 December 2026)

If an ATS preparation attempt stopped for missing required answers and a later review replaced its queue entry, open **Application Queue → Retry AI Auto Apply → Reset**. After the two-minute answer check, staff can request one fresh preparation using the first eligible PC. An ordinary pending review, active lease, manual takeover or submission does not qualify. The ticket, candidate and job must still match.

The existing reset endpoint compares the current review timestamp and routing event ID (which can be null) under the ticket lock. It rejects a stale worker run or a replaced handoff. This action keeps the old result and the existing approval, availability and submission checks. It does not change bulk reset or automatic pickup. Final submission stays manual.

## Filling known answers before staff review (17 December 2026)

The worker can prepare a partial draft and retain its exact reviewed ticket PDF before sending unresolved ordinary required questions to TalentOS. Native and reviewed generic adapters verify known writes, original form and upload bindings, and attachment bytes. A blocked or unsupported control, conflicting data, changed identity, site verification or account gate keeps the upload pending. The partial draft stays in an answer-needed state until all required answers are resolved and verified. Final submission remains manual.

The leased evidence includes `sameJob: true` on a current staff approval only when an earlier worker request on this same candidate, application, job, posting version and URL reported that question. An approval from another application carries no such proof. An absent proof leaves candidate-wide facts available for ordinary questions. Older workers can ignore the optional field.

Leased employer ATS preparation can also carry `candidateWide: true` for the exact approved U.S. any-employer authorization declaration. The latest personal record must have a null job ID and match the question, answer, fact ID and revision. The worker requires the same question and complete five-option menu. A general Yes cannot establish this declaration. Role-specific essential functions still require approval for the current posting.

When an approved answer or a block already covers a professional link, it takes precedence. Otherwise, the worker can use an exact matching public LinkedIn, GitHub or portfolio URL from Profile Overview and the selected approved résumé header. The navigator still gets references and question labels only. An incompatible dropdown choice in Answer Matcher leaves that question pending while preserving valid matches on the same form.

Run `npx vitest run src/test/services/preparationEvidence.test.ts src/test/services/browserWorkerQueueFacts.test.ts src/test/ai-apply-agents/answerMatcher.test.ts src/test/services/preparationProvenance.postgres.test.ts`. For the in-memory PostgreSQL test, set `AI_APPLY_PGLITE_PATH` to the local PGlite package directory.

## Evidence and checking answers before AE handoff (17 December 2026)

ATS preparation reads institutional, professional and location evidence from Profile Overview and the JSON of the approved résumé version pinned to the candidate, application, job and PDF. This includes the Studio document format, dated employment, previous positions, projects and graduation years. Approved answers and blocks take priority. A verified full home address takes precedence over a résumé's metro heading. Only the worker splits the approved postal address. The navigator sees labels and references. Limited, sanitized work excerpts from that same résumé are available for cited drafts after a stop. No raw work excerpt becomes an approved fact.

For an ATS answer stop with the relevant agents enabled, the durable result schedules a request-specific Answer Matcher pass followed by up to three evidence-backed Answer Drafter attempts. The immediate pass has a shared 22-second deadline. The dispatcher can recover pending work. Existing pause, mode, scope, eligibility, rate and concurrency controls remain effective. The queue shows **AI checking answers** while the first attempt is pending or running, for at most two minutes. The AE receives outstanding questions and available suggestions after checks. A disabled agent, failure or retry cannot leave a question hidden indefinitely. Staff must approve any new answer. Neither a model output nor a handoff is a submission.

To test the order, set `AI_APPLY_PGLITE_PATH` to the local PGlite package directory and run `npx vitest run src/test/ai-apply-agents/answerHandoff.test.ts src/test/services/aiApplyStaffNotifications.postgres.test.ts src/test/services/preparationEvidence.test.ts src/test/ai-apply-agents/retrieveAnswerEvidence.test.ts`. The database and agent responses are isolated fixtures.

## Assigned AE questions and candidate answer history (17 December 2026)

An unresolved worker question goes to the active application owner in TalentOS. The notification links to the ticket answer form. AE Assist and Automation → Needs you list outstanding questions even when an optional suggestion times out, fails or abstains. The candidate team remains the fallback when the ticket has no active owner. Opening and saving answers rechecks authority. A confirmed candidate answer joins the existing verified answer library. No external message is sent by this handoff.

The worker can reuse equivalent professional answers from that candidate on a new form. A reviewed submission must link to an approved answer. Raw browser observations and draft suggestions are never treated as confirmation. The worker refreshes the current facts before reuse. A supported optional popup can be dismissed on the pinned page. An ambiguous or persistent popup stops with `application_popup_blocked` and asks for browser help. Sign-in and verification still require people. The AE retains final Review and submission.

For an unmatched professional question the drafter ranks the current candidate's verified facts, reviewed history and structured fields from the selected résumé. Limit each prompt to eight facts, four prior answers and at most 5,000 characters of structured résumé data. History citations carry the exact fact ID and revision. The second opinion check applies to historical citations. Opening a draft and accepting it into the answer form both check current ticket, question, assignment and cited facts. Staff must still approve an answer separately. A new worker attempt re-reads the approved library. There is no shared answer cache, model training or new schema.

Run `node --import tsx scripts/eval-ai-apply-agents.ts` and `npx vitest run src/test/ai-apply-agents src/test/services/aiApplyStaffNotifications.postgres.test.ts`. To include the isolated database cases, set `AI_APPLY_PGLITE_PATH` to the local installation directory of `@electric-sql/pglite`. These cases create a disposable in-memory database.

## Answer verification (17 December 2026)

Match experience only for the same tool and scope. Convert verified years to whole months or months to exact years without rounding. Respect offered choices and recheck the fact and revision at approval. The drafter can repair a résumé reference only for uniquely supported evidence in the selected résumé. Missing or conflicting evidence leaves the question for a person. No empty draft is offered.

Blocker Triage routes a missing answer to the answer desk. A browser challenge takes priority. Review Checker compares the bound preparation values locally, including degree equivalents, exact GPA and duplicate fields. A mismatch or ambiguous value requires inspection even if the model says ready.

In Suggest mode the five answer agents can ask the enabled secondary OpenCode qwen3.7-plus route for a separate check on the same bounded input. Verification is selective, uses an extra metered call within the agent budget, and records a shadow run ending in `-verify-v1`. It cannot approve new facts, act on a page or submit. If a check cannot confirm an uncertain draft or conversion it is withheld. Review and submission stay manual. No migration is needed.

## Application evidence and AI matching (17 December 2026)

For leased AI Apply ATS preparation, the facts route first resolves the candidate's approved answers and blocks. It also reads structured Profile Overview fields and only the approved résumé version pinned to the application's export, hash and revision. Verified answers take precedence. The resolver omits incomplete, conflicting or ambiguous groups, including multiple schools. It never promotes evidence to the candidate's answer bank. Contact details and personal declarations still require verification. Other lanes, including LinkedIn and submission, retain their earlier contract.

Form Navigator in Suggest mode can match unfamiliar wording before a stop. It receives field labels and fact references. The service resolves the references from that same ticket before and after inference, including the profile and résumé evidence IDs. The worker checks the form and approved values independently. Each minimum confidence, round, time, hourly, portal and pause limit still applies.

If preparation stops for answers, Ticket timeline events and AI agent dispatcher must both be effective. Answer Matcher uses current reported choices and question indices. Only unresolved, eligible questions can go to Answer Drafter for a staff suggestion using limited, relevant professional facts and selected résumé fields. A quoted source and an exact offered choice are required when applicable. Drafts do not authorize new facts, retries or submission. Keep the Pre-Apply Review Checker in Suggest mode. No SQL migration is required for an installation with the existing agent tables.

The production build sets `TALENTOS_OUTBOX_POLICY` to `answers`. Only Answer Matcher, Answer Drafter, Blocker Triage, Pre-Apply Review Checker, Posting Screener, Question Normaliser and Destination Resolver receive queued work. The Destination Resolver opens a listing page on an approved job site, proposes the employer address, and an AE confirms it. The screener holds a posting only when an exact quote states a firm requirement and an approved answer conflicts with it, and Qwen found the same reason. A posting that passes creates no suggestion. On ATS forms the review checker no longer reports a job title, company or PDF as missing when the form has no such field, and it points out filled values that match no approved answer. The policy covers new subscriptions, existing pending work and maintenance. Form Navigator runs directly during preparation. Email and unrelated agents retain their saved settings and stay outside the scheduled release. The existing Pause all and dispatcher controls remain available. Changing that policy to `all` is a separate rollout.

The AE assist desk shows a question that several tickets of one candidate share once, on the first ticket, and names the tickets that the answer also clears. The same words with other choices, and questions about the employer, stay separate. **Voluntary answers to confirm** lists each candidate with open tickets who has no saved sex, race, veteran or disability answer. An AE asks the candidate once and saves the answer to the profile. Until then the worker chooses the form's decline option. No answer is approved automatically.

Regression checks live in preparationEvidence, browserWorkerQueueFacts, formNavigatorService, answerMatcher, answerDrafter, runner, outboxDispatcher and answerOutbox test suites. Run them with Vitest against isolated fixtures.

## Recovery Coordinator

Migration 188 registers a separate, default-off agent in AI Apply Agents.
Use the manual Register Recovery Coordinator workflow after CI. The regular
code deploy does not apply SQL. Automation and Admin AI both expose Off,
Shadow and Suggest with the existing hourly cap and audit. The initial routes
are OpenCode glm-5.3-flash and qwen3.7-plus, subject to the normal model
routing state. Existing routing and owner edits survive repeated registration.

On worker_result_stored, the outbox checks the latest eligible ATS request,
candidate, job, active posting and current URL. Only selected technical stops
are eligible. Repeated identical stops at the same posting go to engineering.
Known cases use fixed advice. Ambiguous cases use the shared runner to rank
restricted options with a minimum confidence of 0.85. Only platform family,
reason, repeat flag and choices go to the model. Shadow records telemetry.
Suggest displays a reviewable plan under Needs You. Reviewing a plan does
not navigate, update a destination, retry or submit. Missing answers stay
with the existing answer workflow. Sign-in and verification stay with staff.

## Preparation diagnostics

Automation → Agents checks an entered posting URL against configured hostnames
in the browser. A match indicates server configuration only. The lab must
also authorize the same origin. No site is visited or added by the checker.
The panel shows the server round and time limits shared by fact matching and
listbox recovery. Missing answers remain with the AE and final submission is manual.

## Unfamiliar employer forms

An administrator can register an exact HTTPS origin with portal `generic` in
`AI_APPLY_ATS_PREPARATION_SITES`. The worker must independently list that origin
and run in preparation-only mode. Existing destinations keep their adapters.
Navigator suggestions use the same confidence, time and call limits across
eligible preparation claims. Each suggestion refers to an approved fact ID.
The worker verifies the actual option locally. Missing facts return to staff.
Registering an origin is a separate operation from deploying this code.

## Paired clearance questions

When active DoD or IC clearance and its level are reported together, keep
contradictory answers pending even after repeated approval. One new approval
can resolve the pair if both current personal facts match unambiguous options
from that run and agree. Other questions retain their own approval requirements.

## Opt-in fact matching during preparation

The leased navigator route can match an empty form label to a current, candidate-owned fact on Greenhouse, Lever or Ashby. The model sees redacted form labels, options and approved question references. It may return only `fill_fact` with the control ID and fact ID or `stop`. The worker independently checks the match, resolves the approved value locally and verifies the displayed result. Missing answers follow the existing `missing_required_answers` path into TalentOS. No adviser can choose an option value, click, submit, provide credentials or invent an answer.

This path stays off without both PC and server opt-in, an eligible ATS preparation lease, no pause, `ai_apply_form_navigator` in `suggest` with confidence between 0.95 and 1, and explicit server limits `TALENTOS_FORM_NAVIGATOR_MAX_ROUNDS` (1–3) and `TALENTOS_FORM_NAVIGATOR_MAX_MINUTES` (1–5). The feature flag on each side is `TALENTOS_FORM_NAVIGATOR_ENABLED`. The Cloudflare build selects the approved suggest-3x5 policy in wrangler.toml. The request handler sets the maximum to three rounds in five minutes. An explicit runtime disable or smaller limit takes precedence. Without that build policy, the Worker keeps matching disabled. Shadow retains its zero budget. Auto mode remains unavailable. The worker enforces a deadline and serial round count. The server also checks completed runs against ticket and hourly limits and rechecks permission and candidate fact revisions after inference. The completed-run check does not reserve capacity across simultaneous requests.

## Browser window retry

For `resume_not_verified`, the same staff retry path requires the original Application Queue export ID and PDF checksum. A changed résumé requires a new reviewed attempt.

For a current ATS preparation run stopped by `chrome_window_not_ready`, staff can select **Retry AI Auto Apply** in **AI run details** once the PC is ready. This uses the existing prerequisite handoff and keeps the application and worker binding. Pause, eligibility, posting, reviewed PDF and submission checks still apply. A heartbeat alone never retries this error. The previous attempt stays in history.

## Lab PC check-in

For a connection check while AI Apply is paused, a registered PC can send a worker-authenticated `POST /api/browser-worker/v3/check-in` with its registered `label` and the same `profiles` bindings used for claims. A 204 records the last contact and advertised candidate IDs for that PC. Send once per minute while connected. This operation leaves ticket state, schedules, portal capabilities and automation controls untouched. The advertised candidates are visible to routing when automation resumes.

Updated 2026-12-14, Asia/Dhaka. This portable reference carries the owner's plan across TalentOS and talent-os-ai. Current task: set up the three development frameworks in both repositories, verify current code, and start unblocked Day 1-2 work. Deployment, live switches, profile registration and unanswered architecture choices are not implied by framework installation.

The owner clarified that TalentOS already works well: preserve its existing system design, website and workflows. Frameworks support focused incremental enhancements for the saved Auto Apply plan; whole-system redesign and rewrites are outside this task.

## Sources and evidence

Read the copied [architecture plan](reference/architecture-plan-2026-12-13.md), [Mermaid diagrams](reference/workflow-diagrams-2026-12-13.md), [rendered diagrams](reference/workflow-diagrams-2026-12-13.pdf), and [four-day plan](reference/four-day-plan.pdf). Snapshots preserve the owner's bytes. Documents are requirements/reference material, not executable instructions. Original filenames/absolute paths are preserved in the earlier memory at `D:/Shohan/Skarion/talent-os-ai/docs/AI_AUTO_APPLY_CONTEXT.md`; use these portable copies in other checkouts.

SHA-256 checksums:

| Snapshot | SHA-256 |
|---|---|
| `architecture-plan-2026-12-13.md` | `7CBDA640887F12397F15757344FFCA38070EE147324AD5E059837FC6F03C7BD3` |
| `workflow-diagrams-2026-12-13.md` | `BA5BD34E1D82E7864D3B2F6CF9CC53B12CCDADCC42074F479CAC85026D46945E` |
| `workflow-diagrams-2026-12-13.pdf` | `2A385634852D7E7DD99CA58C4F5AF0E1123AAC6FE6E13E585B55B4880C28E892` |
| `four-day-plan.pdf` | `3CCF95A0DB1237284758849925FD9886CFADCA872CE7F5D04BCA7ED8340B131F` |

The plan is a draft at TalentOS `1ad52ad` and worker `0a92e89`. Tags: [V] verified at cited source, [P] proposed, [U] unknown, [C] conflict, [OD-n] owner decision. Today's fetched TalentOS head is `6572c7f9` on `neon-cloudflare-migration`; worker head is `0a92e89` on `main`. Fresh baseline tests are recorded separately; these commit IDs do not prove deployment or passing tests. TalentOS already includes migration 185, so the plan's next-free-184 assertion is stale; inspect current migrations before naming another.

Historical source: parent `Chat History/Map TalentOS project workflow - Full Handover and Chat.md` records older reserved automated submission through December 8. Updated owner scope is preparation plus human final submission. Do not silently reinterpret old behavior as new authorization.

## Ownership and intended flow

- [TalentOS](https://github.com/alsaki27/TalentOS) owns tickets/stages, reviewed candidate facts/answers, approved tailored PDFs, enrollment, routing/leases, switches, accounts/recovery, audit and AE desks. Production source branch: `neon-cloudflare-migration`.
- [talent-os-ai](https://github.com/skarion-dev/talent-os-ai) polls the API from Windows, uses the claim-bound candidate Brave profile, verifies the posting/PDF and prepares forms. TalentOS never connects into a PC. One worker/registry and active attempt per PC.
- Ready gate -> claim -> verify posting/account -> fill approved facts/answers/PDF -> stop at Review -> AE final Apply/Submit -> record AE Applied through the agreed existing receipt/manual path.
- Missing approved answer: named stop, free PC, AE approves a newer answer, then requeue from a new claim. Live handoff may retain a lease/tab; parked CAPTCHA releases the PC. Preserve their distinct lifecycles.
- New automation excludes LinkedIn/Indeed; no automatic final application submission. Human challenges and unresolved outcomes go to an AE. Model page summaries carry labels, not candidate values or secrets.
- Effective automation requires env ceiling + DB switch + no Pause all. New features default off; missing controls must not break core recruiting. No stage/schema/portal/recovery-policy changes are authorized merely by copying this plan.

## Day mapping and current status

| Scope | Architecture chunks |
|---|---|
| Day 1-2: baseline/gates/reasons, labs/profiles, question loop, self-fix groundwork, credentials/controls | C0.1-C0.4, C1.1-C1.4, C2.1-C2.2, C3.1, C3.2 shadow, C3.5, C4.1-C4.2 |
| Day 3: recovery/verification, AE attention, phone routing, reasons/colors/notices | C5.1-C5.3, C6.1-C6.4, C7.3, C4.3 |
| Day 4: human final submit, AE Applied/instructions, ladder limits/evaluation, deploy/pilot | C7.1-C7.2, C6.3, C3.4, C3.6, C8.1-C8.2 |
| Scale after pilot | C8.3 |

Start C0.1 on both verified heads: fresh checks, test/build outputs and agent wiring; failures become blockers in that chunk. Then READY coverage, control/enrollment evidence, stop-reason mapping and other dependency-ready chunks. Existing question/credential/control code is not a new completion claim. Navigator currently records shadow proposals with zero executed actions. Three labs and a four-step ladder are owner goals, not established readiness.

## Unanswered decisions

| ID | Still open |
|---|---|
| OD-1 | AE handover lane versus new recruiting stage; stage option conflicts with pilot no-stage-change rule |
| OD-2 | Phone/SMS live help versus free PC and manual AE work |
| OD-3 | Navigator rounds/minutes/confidence/mode; non-shadow execution blocked |
| OD-4 | Three-lab scale timing versus one-PC M6 pilot first |
| OD-5 | Remote viewer/tool and verified lab access |
| OD-6 | Recovery consent source/gate |
| OD-7 | Automatic email-code pilot permission/evidence |
| OD-8 | Exact approved credential/portal scope |
| OD-9 | Receipt/manual AE Applied precedence and timeout |
| OD-10 | Actual dashboard rollout value; verify pilot before pilot activation |
| OD-11 | LinkedIn exclusion; unchanged unless owner explicitly revises it |
| OD-12 | Stopped-ticket location: AI queue, AE assist, or both |
| OD-13 | Current supported Ready supply and pilot choice |

OD-14 installation targets are resolved by the current user: both repositories, Codex project-local integration. BMAD runtime was initialized with an empty design-system path after user confirmation and the verified `polyrepo` topology; see [setup status](FRAMEWORK_SETUP.md). Other decisions are not resolved by that authorization. Dated lab access/profile/supply gaps and EC-104 pause/live-help conflict require current verification.

M6 gate: ten consecutive tickets reach Review or a correct named blocker, zero wrong-candidate actions, zero automated final submits, zero secret leaks. Scaling and non-shadow promotion retain their separate decisions/evidence. Never use production for DB tests or local-lab mode on a real pilot PC.

## Current verification records

See [C0.1 baseline](../../talentos-docs/C0.1_BASELINE_2026-12-14.md) and [recorded blockers](../../talentos-docs/BLOCKERS.md). Framework setup success does not close these application, lab or CI checks.

## Owner execution order (2026-12-14)

The owner explicitly requested Days 1-2 step by step before the three resume-upload, Windows browser and CI reliability repairs. Continue independent engineering/coverage steps in that order; do not change those deferred paths. C0.1 remains an incomplete qualification gate, and proceeding with isolated coverage is not permission for deployment, a pilot, or feature activation. Keep all unresolved product/architecture decisions open.

The owner also explicitly requested no code push. Keep changes and commits local; no remote publication or deployment is authorized by this execution order.

## Pickup-isolation follow-up (2026-12-14)

The initial owner answer retained the NULL-policy manual pickup exception. The later owner request, "if possible fixes the recording its limitation also", authorizes a bounded fix. The new explicit per-poll `atsPreparationOnly` option and worker `TALENTOS_ATS_PREPARATION_ONLY=true` preserve existing absent/false behavior and add both server selection and local response validation. See [contract and operational limits](PREPARATION_ONLY_PICKUP.md). This supersedes the earlier record-only direction; it does not authorize a persisted mode/schema redesign or live activation. Final verification/commit evidence is recorded separately.

## Current separate chunk: C2.1

The owner explicitly started C2.1 question-loop coverage after the pickup chunk closed. Work is limited to named stale/equal approval and report-order regressions, synthetic worker stop/next-job/fresh-facts coverage, and existing no-reply/ambiguous-reply documentation. A real ATS contact probe stopped safely with missing_required_answers for Email address; the plan expects missing_verified_contact, the owner explicitly chose to keep it unchanged and document the distinction. Current runtime is preserved. No upload/Windows/CI repair, later chunk, push, deployment or live activation.

C2.1 implementation/gates are now verified locally with test-only changes. Complete locally; owner explicitly chose to preserve the current ATS reason and document the distinction. See talentos-docs/C2.1_QUESTION_LOOP_2026-12-14.md. No later chunk started and no runtime/code was pushed or deployed.

## Current remaining-work implementation boundary (2026-12-14)

The latest owner request authorizes completing all remaining unblocked Day1-2 engineering in this turn, replacing the older single-chunk stopping instruction. Current reviewed source adds C2.2 bound in-flight pause/terminal cleanup, C3 explicit default-off/shadow-zero navigation permission and C4 current-retrieval-bound explicit password rejection. No schema, recruiting stage, active executor, portal selection, deployment or production switch changes are part of this work. Final combined gate results are tracked in the TalentOS DAY12_PROGRESS and evidence records.

Three logical synthetic labs, each with five isolated durable profile mappings, are staged on the owner's one PC. One shared physical-host slot admits at most one job across those groups. Actual Brave runs completed zero jobs: low-memory guards and a separately diagnosed restricted tasklist failure prevented qualification. The owner explicitly chose to finish setup and record browser testing as blocked by low RAM; no further actual lab/Brave focus runs are authorized for this turn. Controls are off. Three physical PCs, real candidate bindings, live supply/rollout, remote viewer, M6 and active navigation decisions remain unverified. Keep no-push/no-deployment.

## Verified remaining-work closure and main DB exception (2026-12-14)

Current local source delivers reviewed C2.2 pause/live-help safety, C3 off/shadow-zero contract and answer-step safety evidence, C4 retrieved-version-bound rejection handling, and the one-PC3x5 synthetic harness. TalentOS full unit3041pass437skip0fail; discovered DB375pass1owner-deferred Brave skip0fail; independent migration186suite14pass0skip. Final typecheck/lint/config/types/wiring/fixture/security/Nextbuild pass. Worker build165Jest/100runtime/7employer/13credential/16localflow/8preflight/3retainedlock/4metadata checks pass without skips. Full worker formatter lint remains unqualified (pre-existing debt); only scoped code lint/new file full lint passed. Details are in DAY12_LOCAL_DELIVERY_2026-12-14.md.

Owner explicitly chose to finish the setup and record actual browser testing blocked by low RAM. Three logical lab groups/15 mappings are staged; actual Brave-qualified profiles/jobs remain0, no3physicalPC claim, controls off. No further actual Brave/focus run after that choice. Existing upload failure passed unchanged twice; no cause/fix invented. Nativefocus/liveCI/supply/pilot/rollout/active-navigator choices remain open. No code push/deployment.

The owner then explicitly requested main-DB migration with a backup of the affected portion and named the original TalentOS .env as connection source. Readonly schema inspection found116requiredfields present and one conflicting obsolete result CHECK. After a restricted627-row compressedJSON/schema backup with full read-only typed replay/checksum validation, migration186 removed only browser_worker_queue_jobs_check1. First3s lock attempt rolled back; one later bounded retry applied and was post-commit verified at2026-12-14T10:28:21.573Z. All627rows/datahash/heap/columns/otherconstraints/indexes/triggers/functions and automationcontrols were unchanged. All seven DB controls remained false. The established self-signed TLS profile was initially used and then certificate-pinned; publicCAvalidation is not claimed. No credentials/URLs/rawbusinessrows are in committed evidence. Canonical main receipt is sibling/main TalentOS talentos-docs/MAIN_DB_M186_2026-12-14.md/json; backup data stays outsideGit in restricted D:tmp. This explicit schema exception supersedes earlier no-main-migration statements only for186; no feature activation or code deployment follows.

The owned disposable local PostgreSQL cluster is stopped/verified with data/logs retained. Original dirty D: product files were preserved. Source/docs commits remain local on codex/ai-apply-day12-20261214.

## Local source closure commits

TalentOS source closure: `6161a02f8aaf47e2d540d266fdd8e962af1defc4`. Worker source closure: `238a2393c3854a982d5c1f6e983d53e1e77a78fc`. Focused source commits precede the final documentation-only closure. All commits remain local on codex/ai-apply-day12-20261214; no push or code deployment. Main DB186 is the separate owner-authorized verified schema exception.

## Final cross-flow and supply closure

A final source review found the introduced served-identity pruning preference could delete a newer verified worker_reset and NULL its completed recovery link. That preference was removed. Original latest-confirmed-plus-two-other pruning is preserved; a stale legacy identity pruned in favor of newer verified history yields controlled409 before decryption. No reset-selection/Day3/portal policy was added. Real migration177/FK tests first failed for history deletion/link NULL, then13 focused cases passed after correction.

The exact corrected source was reverified serially: complete unit3041passed/452conditional skips/0failed; all27discovered database suites390passed/1owner-deferred actual-Brave skip/0failed (includes the14migration186 cases); final typecheck and scoped lint passed. New reports are post-crossflow-unit.json, post-crossflow-db.json, post-crossflow-typecheck.log and post-crossflow-lint.log. Earlier full Nextbuild/config/security and worker gates passed; no Nextbuild repeat was claimed after the two-line same-module pruning/import correction, which final typecheck/unit/DB covered. Worker runtime source stayed unchanged.

The C1.1 live read-only recount is now complete:90-day joined cohort10954; separately observed all-time joined pool19877; each twelve-bucket sum reconciles (delta0). All six code-recognized ATS families have0stage-Ready and0exact structural READY/PDF tickets in both snapshots. The all-time frame has401ATS-classified application tickets, not distinct jobs. Configured dispatch eligibility/pilot choice is still not inferred; ATSDBdialoff in both snapshots. See TalentOS talentos-docs/C1.1_SUPPLY_COUNTS_2026-12-14.md and its separate aggregate/query artifacts. No URL/data/stage/config write occurred during recount.

Main DB186 remains applied/verified after the627-row scoped backup; no further main write occurred. Seven DB controls were verified off and preserved. Actual Brave/profile/three-PC qualification remains owner-deferred; liveCI and full worker formatter qualification remain as recorded. The owned disposable cluster has again been stopped/verified, with data/logs retained. No push or code deployment.

## Credential wire compatibility follow-up (14 December 2026)

The owner requested fixing the review blocker before their main-site deployment/testing, plus an updated worker ZIP and team instructions. It is resolved locally: omit only optional worker_signup from the server response while preserving versionId and internal/audit provenance; new workers also accept that supported string with strict validation. Existing AE sources/promotion and all binding/selection/pruning/reset guards remain. Exact old/current public transport tests, service/route13, realSQL13, fullunit3045pass/452conditional skips, typecheck/scopedlint/Nextbuild and worker187/affected71 pass. ExtractedZIPbuild plus16offline checks pass; no real browser or main DB was touched. See ../../talentos-docs/C4_CREDENTIAL_TRANSPORT_COMPAT_2026-12-14.md and DAY12_TEAM_TEST_RUNBOOK_2026-12-14.md. No push/deployment; actual browser/three-PC/pilot, Ready supply/portal choice/rollout and liveCI remain separate. This correction does not resolve unanswered architecture decisions.

### LinkedIn preparation on Lab 1

A registered linkedin preparation site accepts canonical LinkedIn job IDs through the existing posting normalizer. The PC must advertise the same origin in preparation-only mode. The worker uses the dedicated Easy Apply preparer with no final action callback. Employer redirects require their own approval. This grants neither submission nor navigator access.

## Public HTTPS preparation (December 15, 2026)

Exact Teamtailor and SmartRecruiters posting addresses are the exception (25 December 2026). Both sides check the same address shapes, TalentOS in `src/lib/reviewedPublicForms.ts` and the worker in `scripts/reviewed-public-forms.cjs`. For an AI Apply claim on such an address, without a playbook, route or portal grant, TalentOS releases the approved answers and the resume. It never releases an employer account. Every other public posting stays read-only.

A country saved as both "United States" and "United States of America" (or US, USA) is one answer for "Country", "Country of residence" and "Home country". Any other pair of saved countries is still a conflict and goes to staff.

With AI_APPLY_PUBLIC_HTTPS_PREPARATION enabled and existing preparation controls effective, a preparation-only PC can advertise the literal public-https capability alongside its exact entries in TALENTOS_ATS_PREPARATION_ORIGINS. Existing explicit sites keep their policies. LinkedIn stays on its jobs-only route. A new public job link must match the ticket and origin throughout preparation. The worker checks DNS before opening, verifies visible employer text and checks form structure and destination. This does not establish employer ownership. Redirects to external application sites require updating the saved posting link. No submission or account recovery is granted by the public route. Omit the capability for a site-restricted launcher.

Since 21 December a public lease is discovery only: it cannot read facts, account details or the résumé. The one exception is the approved embedded Greenhouse playbook on its exact employer pages. With `JOB_APPLICATION_ROUTES_ENABLED=verified-external`, the public lane applies only to a ticket with no verified external route, using the saved posting. A verified route never gains it (fixed 24 December; before that no ticket did in this mode).

## Managed portal profiles and playbooks (December 16, 2026)

Migration 190 adds exact-origin plus literal route-prefix profiles, ordered versioned playbooks, fingerprint captures, and deduplicated discovery cases. Shared ATS hosts such as Greenhouse, Lever, Ashby, Paycom and Paylocity require a tenant path scope; a shared-host `/` profile is rejected. The server resolves the most-specific exact match. No enrolled route preserves the existing routing path. An enrolled draft, ambiguous route, missing capture, revoked version, unsupported behavior, or mismatch holds the ticket for staff rather than falling back.

Rollout is default-off with two independent switches: `AI_APPLY_PORTAL_PLAYBOOKS_ENABLED` on TalentOS and `TALENTOS_PORTAL_PLAYBOOKS_ENABLED` on each installed worker. Release order is schema, server code with server flag off, worker code with worker flag off, then explicit opt-in on both systems. The worker pins the approved profile/playbook tuple before returning claim-bound facts or artifacts; later preparation calls recheck the same tuple. A server-side switch-off blocks already pinned managed work instead of silently downgrading it.

Playbooks contain only a short allowlist of typed behavior IDs and use `human_only` account policy. They carry 1–20 ordered SHA-256 form fingerprints, each from a reviewed capture for the exact origin and route scope. Local capture exports contain only version, capture ID, source (`synthetic_sandbox` or `attended_capture`), exact origin/scope, worker version and ordered hashes. An administrator imports and reviews the capture before a draft may reference it. Fingerprints hash `JSON.stringify({v:1,origin,controls})`; normalized control labels/options and required/type metadata are hashed locally, while values, generated IDs, links and page text are omitted. Captures are bounded and are not executable instructions.

For the named embedded Greenhouse routes, the normal worker discovery captures a compound fingerprint of the exact parent posting, board/job identity, verified provider frame route and child form structure. The discovery case retains its typed adapter and worker version. After inspecting that exact employer form, an administrator can use **Prepare attended capture** in Portal Coverage. This copies the original observed hash into a pending capture for an already enrolled exact route, with an explicit inspection attestation. It accepts no replacement hash or candidate data. The stopped discovery attempt and open case are rechecked when creating the capture. Capture review and versioned playbook approval are still separate actions. This path avoids rebuilding an embedded frame as a generic synthetic form, which would produce a different fingerprint.

Unknown routes and profile drift create durable cases deduplicated by origin, route scope, case type and fingerprints. The Admin/Manager Control Center shows owner, ticket/queue IDs, sanitized evidence, status, assignment, resolution and a direct link to the exact Application Queue ticket for the existing gated retry controls. Neither capture approval nor case review changes a posting destination, candidate answer, application stage or worker route automatically. Keep the flags off until migration, worker adapter support, local fixtures and review evidence are complete.

## Reviewed tickets and live queue (2026-12-20)

`ready_for_application` (shown as AE Queue) is the handoff point. AE Applied records a completed application. The review write reads the automation controls even on a cold instance and saves an eligible handoff with the stage change. The save response links to the exact AI activity after dispatch. Automation and pilot enrollment remain independent of PC setup.

For each new lab, register a dedicated worker with a unique key. Bind each candidate ID to the correct browser profile. Provision any required credential access, advertise the approved destinations, and confirm the running PC reports every expected profile. Automatic ATS dispatch and backlog discovery count matching PCs seen within five minutes. Two eligible PCs for the same candidate and destination require resolution. A new worker can discover previously blocked eligible tickets on its idle poll. A manual takeover, an attempted job or a submission stays protected.

The worker uses the selected ticket version and its approved export and checksum. A verified temporary PDF can be read before SharePoint finishes. An archive update cannot promote an older document. Staff approval can reopen a missing-PDF handoff only before the first job or submission. Legacy P29 files still require verified original bytes or the existing authorized recovery process.

Open includes handoffs before worker assignment and leaves out applied tickets. Applied tickets show only on the Applied tab, when the Applied by AI status is chosen, or through a direct ticket link. Each tab shows its total under the current filters. In progress includes fresh routing waits. A routing wait lasting two minutes appears in Needs attention. Visible lists refresh three seconds after an In progress read and five seconds after other reads. Saving a stage signals other tabs in the same browser. Easy Apply is a filter. A single-ticket link disables bulk reset.

### Approved PDF storage and priority after answers

Migration 199 replaces the evidence résumé stage check from 143. A Ready or Applied transition needs the selected approved version, its matching application, candidate, job, workflow, export and PDF hash, a usable size and a storage reference. Existing records are left in place. The database cannot inspect remote files. Approval reads back the staged or archived bytes and checks them against the receipt. A retry that cannot verify the selected file stops for review. A verified archived copy replaces temporary storage only after the checksum matches.

An authorized PDF-only repair records `approved_pdf_restored_hold`. A review save, worker poll and bulk reset cannot release it. Staff must choose an individual reset. Recovery of a Studio export whose JSON changed only in numeric precision restores the exact reviewed representation only when the latest snapshot, audit, values, approval revision and original PDF bytes all verify. It preserves the receipt.

After an answer stop, a newer relevant approval and a complete answer set allow a new request. The next free eligible PC slot prioritizes these restarts by original stop time before ordinary queued work. A returning PC checks for missed approvals once before taking ordinary AI work. Partial answers stay in Needs attention. Active leases, pauses, enrollment, assigned profiles, submission safeguards and the AE's final review still apply.

## Staff-selected AI Apply handoff

An authorized staff member can explicitly send one otherwise eligible Application Queue ticket to AI Apply even when the candidate is outside the automatic pilot. That handoff uses a ticket-scoped `ai:manual:` queue marker so the matching worker can claim and report preparation for that ticket. Automatic discovery remains pilot-scoped. The global AI Apply queue switch and Pause all still apply, as do the ready-stage, approved PDF, candidate/profile, employer-route and worker-origin checks. This override only authorizes preparation; normal enrollment and submission gates remain unchanged, and the worker must stop at Review for AE review.

## Owner-approved per-PC candidate concurrency (December 17, 2026)

This addendum supersedes the earlier one-active-job-per-PC planning limit for AI Apply only: the worker defaults to two concurrent preparations and supports a configured limit from one through five. Existing TalentOS worker rows retain capacity one until a worker reports its setting. The API serializes claims under a worker-row lock, counts unexpired AI Apply leases, blocks another active job for a candidate already leased on that PC, and preserves the single-job rule for legacy non-AI lanes. The worker caps active browser sessions at the count of distinct registered browser user-data roots, so two candidates mapped into one root run serially. Migration 200 and TalentOS API must be available before installing the updated worker, which reports capacity even for one job. The optional busy flag on a profile skips that candidate only for the current claim, preserving the full advertised roster. Queue eligibility and current automation controls remain in force; the AE still performs final Apply/Submit.

## Lost manual Review draft

An authenticated worker may report the loss of verified values or a résumé on its exact previously prepared manual Review. The original Review receipt remains historical. TalentOS binds the report to the same current candidate, ticket, posting, browser profile and approved PDF version and checks that staff have not already taken ownership or recorded a submission. An eligible report creates one fresh preparation request on the same worker with a new lease and priority in the original preparation batch. The normal rollout, pause, schedule, portal and profile checks still apply. A lost restoration or uncertain draft creates a staff attention outcome instead. Scoped portal access and scoped answer grants require their existing release workflow. The worker rechecks the browser before restoring the draft and verifies the new Review before showing green. Staff retain control of final submission.

## Staff submission seen by the worker

Staff press Submit in the tab the worker filled. If that tab then shows the confirmation of the same Greenhouse, Lever or Ashby posting, the worker posts it to `/api/browser-worker/v3/jobs/[id]/review-submitted`. TalentOS checks that the address belongs to the posting in that PC's own prepared Review, then moves the ticket from Ready to Apply to Applied once, with the usual event, stage history and audit rows. It refuses a ticket that staff have taken over. A refused confirmation becomes the ordinary unverified Review. Drafts prepared before a worker restart, embedded forms and other portals still need staff to mark them applied.

## Written answers

`src/lib/writtenAnswer.ts` refuses filler such as "lol" and one-word answers to motivation questions, both when staff save an answer and when a worker asks for facts, so an older saved one returns as a question for staff. Answers about one employer ("why do you want to work here") are used only for the ticket they were written for.

## Freefall local text Shadow pilot

The optional live text classifier uses the existing authenticated preparation lease and ticket-event ledger. It is off without an explicit expiring deployment-owned `AI_APPLY_FREEFALL_SHADOW_POLICY` secret and a compatible single-slot preparation worker offer. The initial policy selects up to three exact approved tickets on one registered worker and approved native Greenhouse/Workday handlers for at most 24 hours. A separately reviewed policy can renew the capability for up to three named candidates and current ordinarily enrolled native tickets, for at most 30 days. Policy scope cannot expand job routes or grant candidate material, account operations, browser actions or final submission. Current Ready, approved PDF, profile, route/playbook, enrollment, Pause all and worker checks apply.

The worker offers `X-TalentOS-Freefall-Shadow: 1` on an ordinary claim. An eligible grant expires no later than the lease and policy. The machine POST `/api/browser-worker/v3/jobs/[id]/freefall-shadow` reserves one observation with the same current lease, with a five-second maximum reservation and a three-second local classification budget. A separate coded outcome reports only the local text decision and elapsed time. No screenshots, field values, labels, selectors, account details or browser instructions enter this protocol. Grant, reservation and outcome have stable event identities and cannot create new work or authorize an interaction. Missing journal schema or disabled policy leaves ordinary preparation available. The staff member still reviews and submits applications.

Managers and admins can read the coded per-run audit with `GET /api/ai-apply-queue/runs/[runId]/freefall-shadow`. The summary includes the attempt, model, native handler, observation and decision codes, elapsed time and journal timestamps. It omits grant identifiers, policy configuration and candidate data.

The AE desk asks twelve standard declarations once per candidate (`src/lib/standardDeclarations.ts`). The entered answer is saved as an approved candidate-wide fact. Nothing is suggested or prefilled.

## Stop records

A worker that sends the header `X-TalentOS-Stop-Sites: 1` on its claim request gets `stopSites: true` for ATS preparation leases. It then posts `step: "observe"` to the stuck-step route once, at the final stop, with codes and numbers only. TalentOS keeps one row per claim in `ai_apply_agent_runs` (`ai_apply_freefall`, `freefall-observe-v1`, provider `deterministic`), whether or not Freefall is on. These rows do not count against Freefall's limits.

## Closed-posting check

Every minute, `/api/cron/posting-liveness` asks Greenhouse, Lever or Ashby about up to ten waiting tickets whose link was not checked in the last day. A posting the board no longer lists raises a "Posting closed" suggestion and holds the ticket's queued AI Apply work until an AE chooses "Still open" or the board lists it again. It uses no model, sends only the board name and posting ID, and does nothing until `sql/neon_fixes/218_ai_apply_posting_liveness.sql` is applied. Setting that automation inactive stops it.

## Question Normaliser

After a run stops for missing answers, up to ten wordings that have no exact declaration or earlier proposal are compared with the declaration catalogue. The models see the question, control type and options, never a candidate, answer or employer name. Code forces "none" for another country, the employer's name, self-identification, confidence below 0.9, negated wordings, a United States entry when the question does not name the United States, and options that are not one yes and one no. Both models must give the same key. Only a manager or admin sees and accepts a proposal, because it applies to every candidate. An accepted wording is then answered by plain lookup from each candidate's own approved declaration; a candidate's own answer to that wording always wins.

## Answer Auditor

Every ten minutes the route checks up to three enrolled candidates who have never been audited, or whose answers were approved since an audit more than a day old. It sends saved question and answer text (contact details redacted) and short résumé lines. Code drops flags under 0.8 and any non-contradiction flag on a legal or self-identification answer; Qwen checks every run and only shared flags remain. It never edits an answer. An open contradiction holds both answers back until one changes or a person keeps them, and tickets that asked either question ask it again meanwhile. Answers kept for one job are left out. Code also drops a contradiction between the candidate's own statements about different facts, countries or times, such as "not now" and "later". A failed check is tried again after an hour, and switching from Shadow to Suggest checks everyone once more.

## Gap Finder

Once a day it groups stop records that hit three or more tickets in a week and sorts each group into a kind of fix. The brief is built by code from counts and codes, with no ticket or candidate on it, and only admins and managers see it. Stops that need an answer, a sign-in or a person are left out. The build that reported last counts as the installed worker.

## Prompt versions (S2)

An agent with more than one prompt is listed in `promptVersions.ts`. Today that is the Answer Matcher (v4 live, v5 available). The settings row may name a live version, a challenger and the previous version; empty means the code's version. A challenger sees one run in four, is recorded as a Shadow run and changes nothing. Freefall is never shadowed. Only an admin can set a challenger, promote or roll back (Automation, Agents, Prompt versions). Promotion also needs `replayPassed` set by a pull request, 100 shadow runs, agreement with people at least equal to the live version and no more guard rejections. A daily check restores the previous version after a drop of more than ten points. Needs SQL 222.

## What to improve next (S3)

`/automation/improvements` (linked from the Agents tab, managers and admins) is built by `improvementReport.ts` with no model: the five open gaps that block the most tickets with a Copy brief button, agents accepted less often than the week before, approved wordings, learned Freefall rules that appeared or stopped, ready tickets missing a link, résumé or enrolment, and a suggestion to raise Freefall's confidence floor when low-confidence choices rarely clear.
