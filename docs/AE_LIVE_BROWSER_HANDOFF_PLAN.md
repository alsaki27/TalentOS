# AE live browser handoff for AI Auto Apply

Status: the first attended lab implementation is on the review branch, behind disabled-by-default flags. This document also records later hardening work. No production migration or deployment has run.

## Implementation now available on the branch

- Migration `165_ae_live_browser_handoff.sql` creates handoff tickets, AE ownership, deadlines, and audit events without changing the recruiting stage or final submission receipt tables.
- TalentOS `/ae-assist` shows live help tickets and the AE's assigned review/application tickets. The AI Apply Queue links to it. AEs can claim, request tab focus, mark a gate done, request verified worker submission at final review, release an unstarted claim, or mark unresolved.
- The v3 worker API authenticates the registered PC and its live attempt lease for reporting, polling, and acknowledging a handoff. The worker renews its lease while paused, retains the exact Playwright page and mapped profile, and checks portal origin and visible challenge signals before resuming.
- The Windows Brave lab worker pauses for sign-in and visible challenge gates. With live handoff enabled, its verified final-review callback waits for an AE **Submit via worker** request before the existing final-action grant and receipt flow continues.
- When the server flag is enabled, both browser and provider submission grants on scoped PCs require a resolved AE final-review ticket. An old worker on a scoped PC cannot silently bypass the AE review by omitting the new callback; stop or upgrade those workers before enabling the flag.
- Feature flags are `AE_LIVE_HANDOFF_ENABLED=true` in TalentOS and `TALENTOS_AE_LIVE_HANDOFF_ENABLED=true` on the dedicated worker. Both default to off. Set `AE_LIVE_HANDOFF_WORKER_IDS` to the comma-separated registered UUIDs of pilot PCs; with the flag enabled and no IDs, the final-review grant gate applies to all PCs. Apply migration 165 before enabling either flag. Use the new worker build on each scoped lab PC; an older bundle cannot create the required review ticket.

The AE uses Chrome Remote Desktop to see and control a different PC. The desk links to Google's [remote access page](https://remotedesktop.google.com/access), where the AE selects the computer matching the worker PC label and enters its PIN. Google's [documented access flow](https://support.google.com/chrome/answer/1649523) does not specify a supported per-host deep link, so the desk does not guess one or store the PIN. The ticket focuses the tab inside the worker-owned browser. This version is a one-attempt-per-PC pilot and does not recover a live tab after a browser or worker crash. In that case the ticket expires and the application stays in the existing reconciliation workflow. Ten registered candidates are served sequentially; ten simultaneous browser sessions and a durable local step journal are later work.

## Decision and scope

An on-call application engineer (AE) may complete a login, account creation, email verification, MFA, or CAPTCHA in the candidate's already mapped browser profile. The AI worker pauses that profile, keeps the exact application tab alive, and resumes only after it independently verifies that the gate has cleared. The AE can also mark a ticket unresolved. The automation must never attempt to solve or bypass a CAPTCHA or MFA challenge.

The lab PC may register up to ten candidate profiles. Start with one worker process, one active application attempt, and one interactive AE handoff on that Windows desktop. Ten registered profiles are **not** ten simultaneous browser automations. Concurrency can increase after measuring CPU, memory, browser stability, and portal behavior. A candidate/profile and an application each have a single active owner across PCs.

The AE's **Open live tab** action has two parts: TalentOS claims a ticket and instructs the authenticated helper on the mapped PC to foreground the verified window/tab; the AE views and controls that Windows desktop through the organization's approved remote access session (or is physically at the PC). A web dashboard alone cannot provide remote control of a desktop browser. Never expose Chrome DevTools, a debugging port, browser cookies, or the remote desktop service to the public network.

The worker's existing final-action grant and receipt checks remain authoritative. A handoff cannot create submission authority. The AE's **Done** button is only a request for verification, never proof of submission or proof that a challenge is solved.

## Existing implementation and gaps

| Area | Observed in source | Required change |
| --- | --- | --- |
| Lab worker | `talent-os-ai/docs/BRAVE_LAB_PC.md` says one continuous worker takes one ticket at a time from several registered Brave profiles. | Retain this simple scheduling model for the first release; add an attended session state within a ticket. |
| Candidate binding | `talent-os-ai/scripts/candidate-profile-registry.cjs` binds one physical browser profile to one candidate and rejects duplicate bindings. | Persist a stable, nonsecret PC/profile reference for the live ticket and enforce an application/profile lock across all workers. |
| Current queue | `sql/neon_fixes/145_browser_worker_queue.sql` has `queued`, `leased`, `prepared`, `needs_human`, `failed`, and `submission_unknown`. A `needs_human` result is terminal; there is one leased job per worker. | Add a separate handoff session/ticket, and allow a live paused lease without turning the underlying application into a terminal result. Do not weaken immutable job snapshots or submission attempts. |
| Lease | `browserWorkerQueueService.ts` grants a five minute worker lease; expired AI Apply leases can fail the attempt. | Add explicit, bounded human-handoff lease and heartbeat. An AE pause must not silently expire as an ordinary worker failure. |
| Browser lifetime | The existing Chrome/Brave connection manager can retain a same-profile connection during normal continuous work; the worker does not yet expose a durable tab target to TalentOS. | Pin and revalidate browser session, process, context, target, and top-level page. Keep the tab open through handoff. |
| Older agent path | `talent-os-ai/src/applications/agent-runs.service.ts` closes the agent and reopens from the job URL on resume. | Do not reuse that resume method for a live handoff. Reattach to the same tab and reconcile the current page. |
| Account mail | The account mail category and account observation ledger on this branch surface sign-up and reset messages. | Link relevant message metadata to the ticket if available; keep codes, reset URLs, passwords, and mailbox bodies outside the ticket. |

The source paths above describe the separate `talent-os-ai` worker repository, except the main TalentOS queue SQL and service. Before coding, confirm the exact worker bundle/version installed on each lab PC and compare its checksum with this source. A stale PC build must not be assumed to support the new protocol.

## Operator workflow

1. Worker claims an approved application ticket with its pinned candidate, job, approved résumé export, and submission policy. It opens only the candidate's registered profile and creates a local browser-session record.
2. When an access gate is observed, worker stops all clicks, typing, navigation, and submit actions for that profile. It records a gate fingerprint and keeps the browser process and tab open. No concurrent worker may touch that profile.
3. Worker reports a `human_required` handoff event, including category (`captcha`, `login`, `account_creation`, `email_verification`, `mfa`, `unexpected_portal_state`, or `missing_candidate_fact`), safe portal origin, application/PC identity, and a short explanation. The event produces one AE ticket per gate fingerprint and attempt. Do not place a screenshot or page HTML containing candidate data in the ticket by default.
4. On-call AE sees the queue ordered by urgency then arrival time. AE clicks **Claim & open live tab**. An atomic claim grants one AE a short lease. The local PC helper verifies the command, candidate/profile binding, browser process, tab target, and expected portal origin before it foregrounds the window. The ticket displays whether focus was confirmed. If the AE is remote, they use the approved remote desktop session for that PC.
5. AE completes only the blocking human step in that same tab/profile. For account creation or reset, the account observation ledger records the event, while credentials stay in the candidate's browser/password manager. The AE may mark **Unresolved** with a reason instead of guessing facts or submitting.
6. AE clicks **Done, verify & resume**. Worker waits for human control to end, reattaches to the same browser context and target, and checks that the challenge has cleared, the correct candidate/profile and application are still present, and no unexpected submission occurred. It then re-reads the page, resumes from the next uncompleted action, or opens another ticket if a new gate appears.
7. TalentOS updates the application and handoff history with verification evidence and final result. An application is marked applied only through the existing verified submission receipt/reconciliation path.

## State and ownership model

Use a separate `browser_handoff_tickets` record attached to `browser_worker_queue_jobs`, rather than overloading the recruiting application stage or terminal `needs_human` result. Proposed states:

`detected -> queued -> claimed -> human_in_control -> verification_pending -> worker_resuming -> resolved`

Other terminal paths: `unresolved`, `expired`, `cancelled`, `browser_lost`, `reconciliation_required`. Every transition has actor, timestamp, previous state, and idempotency key in an append-only event table. A gate can cycle through `verification_pending -> human_in_control` if verification fails but the tab is still valid; cap retries and show the reason.

Ownership has three independent leases:

| Lease | Owner | Rule |
| --- | --- | --- |
| Application attempt | Worker queue | One active attempt per application across all PCs. A handoff retains/reserves this attempt until resolved or explicitly reconciled. |
| Candidate profile | PC helper | One automation or human owner for the physical profile. Lock persists through handoff; no other candidate's tab is opened in that profile. |
| Interactive desktop | AE/PC helper | One AE controls a Windows desktop at a time. Other profiles may wait; no simultaneous remote operator focus changes. |

AE claim and PC command leases need separate configurable TTLs and heartbeats. A lost heartbeat never grants the worker permission to click while the AE may still be active. Instead, freeze automation, revoke/expire the command, and require explicit ownership reconciliation. Clock skew uses server time. An AE handoff is not bounded by the existing five minute preparation lease; implement a distinct maximum pause and escalation policy. Short-lived portal challenges may expire while waiting; show age and reload only after AE/worker reconciliation.

## Identity, routing, and local helper

Add a stable `pc_id` to each worker registration. The candidate mapping retains the existing candidate UUID and `profile_version`; the server stores an opaque `profile_ref`, never an absolute browser directory. On the PC, a helper process under the same Windows account as the browser holds the local mapping and can foreground a validated tab. Its outbound authenticated channel to TalentOS polls for commands or uses a secure push channel; the server cannot open arbitrary local URLs or shell commands. Every command is signed or authenticated, short lived, single use, and bound to `ticket_id`, `worker_id`, `pc_id`, `profile_ref`, `browser_session_id`, and `tab_ref`.

The local session registry records browser executable/process identity, profile directory, DevTools endpoint bound to loopback, browser context, target ID, window handle, top-level origin, tab creation time, worker attempt, and last heartbeat. The server receives only opaque IDs, safe origin, and status. Target IDs and window handles are ephemeral: after browser restart, do **not** claim the old live tab still exists. Mark `browser_lost`; require AE reconciliation and a controlled reopen/restart from the last proven checkpoint. A URL match alone is insufficient to identify the tab.

The helper first checks that the browser process and profile mapping are unchanged, then that the target belongs to that process/context and application attempt, then brings the window/tab forward. It must refuse mismatched, closed, navigated, or duplicate targets with a visible error. Windows foreground restrictions and remote access behavior must be verified on the actual lab image before release. A ticket link should open the AE console and issue a helper command, not contain a debugging URL or candidate secret.

## Detect, verify, and resume

Gate detection starts with deterministic page and navigation signals: recognized challenge frames/labels, login/account pages, MFA prompts, email verification, blocked submit controls, and explicit worker uncertainty. A vision model can classify an ambiguous screen and write a concise reason, but never interact with or solve the challenge. Avoid false positives from ordinary page text by requiring current visible controls and context. Record a safe gate fingerprint from attempt, portal origin, challenge category, and local DOM signature; do not hash or retain secrets from the page.

On **Done**, require all of: helper confirms the AE session released; browser/profile/tab bindings still match; portal origin is allowed; the visible challenge is absent across multiple observations; expected application form or authenticated continuation is present; and no prior submission receipt/unknown attempt exists that would make a repeat unsafe. Reconcile the DOM against a durable step journal: field/answer provenance, approved résumé export hash, last confirmed page, actions completed, and any final-action attempt ID. Recheck current form values instead of blindly replaying clicks. If the browser navigated during human work, inspect the new page and decide whether it is the application continuation, a submitted confirmation, a new gate, or an unknown state. Unknown state goes back to AE.

Only the worker can transition to `worker_resuming`. A ticket's `resolved` state means the gate was cleared, not that the application was sent. Final Apply requires the existing policy grant, exactly-once attempt reservation, and verified receipt. A page that may already have submitted is `reconciliation_required`; never automatically retry the final action.

## Queue, capacity, and AE experience

Create an **AE assist queue** within AI Auto Apply Queue with ticket age, portal, challenge category, candidate/job, PC online status, lease owner, and time-sensitive flag. Sort urgent expiring challenges ahead of routine gates, FIFO within each priority class, with aging to prevent starvation. Show `Claim & open live tab`, `Done, verify & resume`, `Unresolved`, and `Release` actions. Claims are compare-and-swap; two AEs cannot both open the same session. A claim on a PC already in interactive use waits rather than stealing focus. Show a clear banner on the PC and in TalentOS while a human owns control.

For the first pilot, keep one active worker attempt per PC and up to ten **registered** candidate profiles. Measure average preparation time, number and duration of human gates, browser memory, profile-switch time, queue wait time, and AE service time. After the same-tab pilot passes, consider multiple background attempts with a configurable per-PC active-browser cap and one interactive handoff at a time. Do not make ten concurrent profile sessions a launch requirement; if the machine has ten registered candidates, they can be serviced in sequence. Keep site-specific rate and session limits.

## Data and API proposal

- `browser_handoff_tickets`: ticket ID, queue job/attempt ID, application/candidate/job IDs, PC/worker IDs, opaque profile/session/tab refs, challenge category, safe origin, status, priority, detected/claimed/last_seen/expires/resolved times, AE actor ID, lease version, reason code, and idempotency fingerprint. Unique active ticket on `(queue_job_id, attempt, gate_fingerprint)` and unique active human owner per PC.
- `browser_handoff_events`: append-only ticket ID, event sequence, actor type/ID, from/to state, reason, timestamp, and redacted metadata. No passwords, codes, reset links, cookies, page HTML, or raw screenshots.
- Local-only encrypted session journal: tab/process references, page checkpoint, answer provenance, approved résumé export digest, and last verified action. Scope it to the Windows account and purge by retention policy after terminal outcome.
- AE APIs: list/read, atomic claim, request focus, done, release/unresolved, and heartbeat. Enforce AE role, candidate access scope, CSRF protection, idempotency, and audit.
- Worker APIs: report gate, heartbeat paused session, receive focus/verification request, report verification/resume outcome. Bind requests to registered worker credential, active attempt, profile version, and monotonic lease version.
- PC helper protocol: allowlisted `focus_tab`, `revalidate_tab`, and `release_human_control` commands only. No arbitrary navigation, script execution, or filesystem access from the server.

All schema changes belong in a new forward-only migration. Preserve existing queue job records and receipt tables; migrate no historical `needs_human` result into a fake live session. Feature flags: `AE_LIVE_HANDOFF_ENABLED`, per-PC enrollment, allowed site origins, and a kill switch. Keep old staff handoff behavior when disabled.

## Failure and recovery rules

| Event | Required behavior |
| --- | --- |
| AE does not claim, releases, or misses heartbeat | Ticket remains visible/escalates. Worker stays paused until ownership is reconciled; no silent auto-resume. |
| PC offline, worker crashed, browser/tab closed | Mark session lost, preserve application lock and journal, require operator reconciliation. Never focus a different profile or silently restart a final action. |
| Challenge expires or a second challenge appears | Record a new gate state/fingerprint, return to AE queue. Do not replay a stale challenge token. |
| Two AEs claim or click at once | Atomic lease/version check gives one winner; other gets current owner/status. |
| AE navigates to another application or candidate | Verification rejects the context and pauses. |
| Human accidentally submits or sees confirmation | Run submission reconciliation first; never click Apply again. |
| Worker reports success but server acknowledgment fails | Retry the same idempotent event; do not repeat browser actions. |
| Shift ends while handoff is active | Finish/resolve or explicitly transfer the ticket. Do not release profile lock on schedule boundary. |

## Implementation order and release gates

1. **Protocol and local pilot:** specify ticket states, locks, broker command schema, and journal. Build a local mock portal with an interrupting challenge and a fake submit button. Prove exact-tab focus and pause/resume without any live application.
2. **Worker changes:** add gate observer, live session retention, local helper, step journal, separate handoff heartbeat, and same-tab reattachment. Keep one active attempt per PC.
3. **TalentOS changes:** migration, AE assist queue, authenticated routes, audit events, expiration/escalation, and integration with current worker queue and account mail metadata.
4. **Integration tests:** run two candidates/profiles, then ten registered profiles on one lab PC; verify the correct tab is focused every time. Test duplicate AE claims, lost connection, closed tab, browser restart, challenge expiry, repeated gates, wrong origin, resumed form state, and unknown/submitted final action. Assert zero duplicate submissions and zero cross-candidate profile access.
5. **Attended pilot:** enable one PC and one test candidate, then a small set of approved real applications. Review ticket logs, AE response time, false handoffs, resume success, application receipts, and browser resource use. Expand candidate count only after the exact-tab and receipt checks pass.

Release acceptance: a claimed ticket foregrounds the correct candidate's live tab on the mapped PC; no automation acts on that profile while AE has control; `Done` alone cannot resume; a cleared gate resumes from the same verified page and preserved approved résumé; every failure remains visible; and no application is marked applied without a verified receipt. Keep the feature disabled until the worker bundle, main app migration, AE access method, and pilot results are reviewed together.
