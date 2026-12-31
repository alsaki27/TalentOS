# Confirmed AI submissions

## Reset a stopped activity

On the **Application Engineer (AE) Queue**, use **Send to lab PC…** for an eligible Muse-stuck ticket or **Retry on lab PC…** for a stopped worker run. The page lists registered PCs compatible with that candidate and job route. Pick the PC and confirm. TalentOS checks the selected PC again before moving a Muse-stuck ticket; a changed or wrong binding leaves it in the AE Queue. A retry uses the current run ID and timestamp, so a changed activity or possible submission cannot be silently retried. The chosen PC must still be eligible when it polls. The worker opens its registered candidate Brave profile, prepares to Review, and leaves final Submit to the AE.

For an older **Route unresolved** ticket, copy its Job UUID from App Queue and enter it in **Automation → Application route resolution → Find route by job ID**. This searches the exact case even when it has fallen outside the recent-case list. Claim the case, propose a verified destination, then approve that stored observation using the existing route review controls. Route approval alone does not release a draft résumé or make an unsupported portal eligible.

Staff can click **Reset** beside **AI run details** in the AI Auto Apply Queue to request a fresh check of a stopped ticket. TalentOS verifies the displayed activity and the current reviewed, unapplied ticket, then records a new reset activity with zero attempts. It immediately shows **Waiting for worker**. The first eligible authenticated PC that polls claims the ticket. TalentOS then pins its current approved PDF and job link in a new worker request. The worker reads the current approved candidate answers through its usual terminal command.

Earlier attempts remain in history with a **Reset by staff** event recording the request. A successful reset hands a previously manual ticket back to the worker. A changed activity, an active worker request, an Applied ticket or any recorded submission attempt blocks reset. If the current résumé, browser registration or application route is unavailable, TalentOS reports that blocker.

The Brave worker uses its existing v3 queue interface. This feature requires the TalentOS website update.

Only one eligible PC can own the new request. A PC must have the candidate registered, support the application route, and be available within its configured working hours.

The Application Queue hands an eligible reviewed pilot ticket to its registered worker PC. For an already-reviewed LinkedIn ticket, staff can click **Submit LinkedIn application** directly on the row. With one compatible registered PC, the first click queues the full browser submission. If multiple PCs qualify, staff choose the PC. An accepted queue request shows up in the AI Auto Apply Queue; **AE Applied** requires a confirmed receipt. Candidates outside the pilot retain the existing **Prepare LinkedIn** draft action.

## Assigning staff to handle blocked tickets

Apply migration `156_candidate_application_team.sql` to enable candidate team assignments. In **Candidate → Profile Overview → Application team**, an admin or manager can assign one Application Manager and multiple Application Grunters. Save the team for each candidate who needs alerts.

When a ticket needs staff, its assigned team receives an in-app notification. For missing answers, the link opens the exact candidate and ticket with the employer’s question selected. Approving an answer updates the alert to the next pending question. Approval of the final requested answer returns the eligible ticket to its registered worker. A polling PC can recover the handoff after a temporary interruption. The prior attempt and its reported questions remain in the activity history.

The AI Apply claim advertises support for reported choices. A compatible worker can attach the displayed options to a missing question. Candidate Profile Overview identifies the reporting ticket and disables an option when separate suggestions share its display label. Staff can approve a unique offered option on the current run. TalentOS records that approval in the candidate’s existing answer history. A later run checks whether its own form offers the approved answer.

For a supported site’s sign-in prompt, sign in on the registered PC and select **Sign-in completed** on the current activity. A changed candidate profile version or a newly archived approved PDF can also resume its matching blocker when the PC polls. Staff can confirm an outside-browser prerequisite from the activity when the normal routing checks pass. A staff takeover assigns the ticket to that operator, preserves the existing AE stage and records the decision in history. The operator finishes through the Application Queue. Existing submission reservations and uncertain receipts stay in reconciliation.

## LinkedIn Easy Apply in the candidate’s browser

Apply migrations 152 through 155 in order. To pilot one reviewed ticket, configure `AI_APPLY_ROLLOUT=pilot`, `AI_APPLY_PILOT_CANDIDATE_IDS` with the candidate UUID, and `AI_APPLY_PILOT_APPLICATION_IDS` with the ticket UUID. Enable `BROWSER_WORKER_QUEUE_ENABLED`, `AI_APPLY_QUEUE_ENABLED`, `AI_APPLY_SUBMISSION_ENABLED` and the separate `AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED` switch. Configure the updated PC worker to advertise `https://www.linkedin.com` with the candidate’s registered profile. The LinkedIn switch defaults to off. Enrolled rows then display a paused submission action. An explicit submit request cannot fall back to a draft. Keep the AI queue enabled while reconciling any in-flight or uncertain tickets.

For a reviewed AI queue ticket, TalentOS strips LinkedIn tracking parameters, pins the posting and selected PDF, and offers the job to a compatible PC. The PC must verify Easy Apply Review before requesting its single-use reservation. The worker reports the site’s application-specific reference with the canonical posting URL after verifying confirmation. TalentOS checks the reservation and records **AE Applied** once. A posting ID, a click, or a generic success message alone does not constitute a receipt. If confirmation is unavailable, the ticket returns for staff to check LinkedIn’s application history. No second application is started automatically. These paths have been exercised with local fixtures.

### When authorization stops after Review

The browser reservation endpoint returns a fixed refusal code and records the reason against the original AI run. The saved Review and its audit history are immutable. A changed answer, posting, profile, or résumé can prevent authorization. Browser grants compare the effective approved answers and their provenance, and AI runs pin the effective posting rather than unrelated job bookkeeping.

If the old lease expires without a submission reservation, a compatible polling PC can retry an interrupted authorization or a transient refusal with a fresh Review. TalentOS checks the current reviewed ticket again and allows at most two automatic retries per application in a rolling 24-hour window. Permanent blockers remain visible to staff. Any recorded reservation, even one without a receipt, requires reconciliation before another submission. The existing Brave worker uses its normal poll and does not need a protocol change.

### Picking up previously reviewed tickets

During its configured hours, the lab PC advertises its candidate mappings and approved site origins. An idle poll checks older reviewed Ready tickets for enrolled candidates registered on that PC. An eligible LinkedIn posting or configured employer form can enter the AI queue. A missing job URL, unsupported destination, unavailable approved PDF, or missing worker capability appears on the ordinary Application Queue ticket. The worker rechecks these conditions on later polls. An unchanged reason retains its original timestamp and audit entry. Staff can choose a PC if multiple compatible workers advertise the same candidate.

Automatic dispatch requires an identifiable active staff reviewer, an active candidate in Applying, an open posting and its approved archived PDF. Previous submission reservations and preparation failures remain in the staff review flow. A posting link with its own employer destination takes precedence over the source link. A LinkedIn redirect to another site requires staff to confirm that employer’s URL and qualify the site separately.

TalentOS can supply an approved PDF from temporary storage while SharePoint is copying it. If the stored PDF cannot be read, TalentOS can render the selected, approved Studio version again. The generated file must match the original approval's SHA-256 and byte length. A changed résumé or missing approval still needs staff review. This recovery uses the original export and review, and the worker receives the PDF through its existing artifact download.

Start with one candidate UUID and one application UUID. Omit the optional application setting when all eligible tickets of the pilot candidates may run. Use `AI_APPLY_ROLLOUT=all` only when enrollment can expand to all eligible candidates with configured workers. Worker startup, working hours and status messages are documented in the Windows package's **START-HERE.md**.

## Employer forms in the candidate’s browser

### Preparation-only ATS portals

Apply migration `167_ats_preparation_worker_origins.sql` after migration 166 and
before deploying the app code that reads the new worker column. Enable
`BROWSER_WORKER_QUEUE_ENABLED`, `AI_APPLY_QUEUE_ENABLED`, and
`AI_APPLY_ATS_PREPARATION_ENABLED`; set `AI_APPLY_ATS_PREPARATION_SITES` to a JSON
array of exact portal origins, for example:

```json
[
  {"portal":"greenhouse","origin":"https://job-boards.greenhouse.io"},
  {"portal":"lever","origin":"https://jobs.lever.co"},
  {"portal":"ashby","origin":"https://jobs.ashbyhq.com"},
  {"portal":"workday","origin":"https://example.wd5.myworkdayjobs.com"},
  {"portal":"paycom","origin":"https://www.paycomonline.net"},
  {"portal":"paylocity","origin":"https://recruiting.paylocity.com"}
]
```

The server accepts only the listed ATS host families and pins the exact ticket
`jobUrl` into `{kind:"ats_preparation",origin,portal,jobUrl}`. A worker advertises
its separate `atsPreparationOrigins` list, configured with
`TALENTOS_ATS_PREPARATION_ORIGINS` on that PC. These origins do not authorize
browser submission. A prepared ATS ticket stops at final review for a person to
check the approved résumé and answers and use the employer's final Apply button.
The ordinary employer-browser receipt/grant path cannot accept an
`ats_preparation` policy. Set both site lists to `[]` to disable new routing.
Paycom and Paylocity are diagnostic preparation routes: account gates and
unverified multi-step forms require staff handoff; neither has final-action permission.

### LinkedIn

Routine LinkedIn Easy Apply runs through a manual on-site packet lane. TalentOS
can prepare the exact A# résumé and approved answers and later reconcile a
candidate-provided or provider-confirmed application receipt. On-site browser
automation requires the separate `AI_APPLY_LINKEDIN_PLATFORM_AUTHORIZED=true`
flag in addition to the existing LinkedIn flags. Leave it unset unless LinkedIn
has explicitly authorized this integration. A LinkedIn **Apply** redirect to an
ATS belongs to the ATS portal lane only when its exact employer URL is pinned.

### Verified single-page employer submissions

Apply database migrations 152 through 155 in order on the intended environment before enabling this path. Enable `BROWSER_WORKER_QUEUE_ENABLED`, `AI_APPLY_QUEUE_ENABLED` and `AI_APPLY_SUBMISSION_ENABLED` and configure `AI_APPLY_BROWSER_SUBMIT_SITES` with the employer's verified details. The default is an empty list. Each worker PC must separately advertise that employer origin and have the candidate's registered profile.

The following employer and labels illustrate the format. Obtain the actual posting, form target, receipt page, accessible labels and stable reference from the employer before enabling a site.

```json
[{
  "origin": "https://careers.employer.example",
  "submitUrl": "https://careers.employer.example/applications",
  "submitLabel": "Submit application",
  "receiptUrl": "https://careers.employer.example/application-received",
  "confirmationHeading": "Application received",
  "referenceLabel": "Application reference",
  "postingLinkLabel": "Job posting"
}]
```

The optional `submitUrl` pins the form action when it differs from the posting URL. The server pins the policy, candidate, posting, résumé and PC when staff hand off the ticket. The worker claims an exact-origin job, receives `browserPolicy` and gets the approved answers with `browserSubmission.factsDigest`. After verifying Review, it reports `submissionReady: true, browserReview: true` and requests a single `browser-attempt` with the original worker credential and lease. A second request cannot reserve the same application.

After a click, the PC sends the employer reference, posting URL, receipt URL, acceptance time and attempt ID to `browser-receipt`. TalentOS checks the registered PC, lease, pinned policy and attempt binding. The audit identifies this evidence as `worker_browser`. A confirmed receipt changes the canonical stage to **AE Applied** once. Uncertain delivery requires a check against the employer’s records. A stored receipt can be reconciled through the existing staff action if another stage change interrupted synchronization. Reconciliation never repeats Submit.

Each employer form needs a qualified preparation adapter and a matching receipt. LinkedIn uses its own policy. Indeed and Glassdoor require separate adapters.

## Provider configuration

Keep submission disabled until the provider can verify acceptance for a specific posting and candidate. Enable both queue flags, `BROWSER_WORKER_QUEUE_ENABLED` and `AI_APPLY_QUEUE_ENABLED`, for the AI lane. Only enable `AI_APPLY_SUBMISSION_ENABLED=true` when the following server settings are available.

| Setting | Purpose |
| --- | --- |
| `AI_APPLY_PROVIDER_ID` | Name agreed with the provider |
| `AI_APPLY_PROVIDER_ENDPOINT` | Exact authorized HTTPS submission URL |
| `AI_APPLY_GRANT_KEY` | Random 32-byte hex secret shared only by TalentOS and the provider |
| `AI_APPLY_RECEIPT_PUBLIC_KEY` | Provider’s Ed25519 public key in PEM format. The private key stays with the provider. |

## Protocol

1. A correctly leased AI worker gets `submission` metadata with the approved facts. It reports `prepared / final_review_ready` with `submissionReady: true` only after it has verified Review and is ready to use its registered provider.
2. The worker posts `{ factsDigest, profileVersion }` to `/api/browser-worker/v3/jobs/{requestId}/submission-attempt` with the original worker and lease headers. TalentOS rechecks the application snapshot, PC, profile, approved answers and PDF, persists one reservation per application and returns `{ attemptId, requestId, provider, endpoint, expiresAt, grant }` once.
3. The provider verifies the grant before any employer action. The grant is `base64url(JSON).base64url(HMAC-SHA256)`. Verify the signature over the first segment using the hex-decoded grant key. Check version 1, purpose `talentos.submit`, provider, expiry and all bound identifiers. The provider must atomically deduplicate by attempt ID and verify the actual destination, candidate, facts and résumé against the grant. A connection error after dispatch requires reconciliation.
4. The provider returns `{ receipt, signature }` only for independently verified employer acceptance. The receipt carries the bound identifiers, a unique provider reference and an ISO UTC acceptance time with milliseconds. Sign the UTF-8 JSON array returned by `submissionReceiptMessage` in the provider module. The signature is unpadded base64url. The worker can forward this envelope, and the provider can also deliver it directly to `/api/browser-worker/v3/jobs/{requestId}/submission-receipt` after the worker lease expires.
5. TalentOS validates the existing attempt’s pinned receipt key, exact binding and acceptance time. It writes the signed receipt with the AE Applied transition and history, attributed to **AI Auto Apply**. If a staff stage change conflicts, the signed receipt is retained as **Receipt sync pending**. Replaying only that receipt after reconciliation can finish the update. An unknown delivery blocks every new submission reservation for the application.

While the grant is current the AI queue can show **Submitting**. The PC can post `{ attemptId, reason }` to `/api/browser-worker/v3/jobs/{requestId}/submission-observation` with its original worker and lease credentials. TalentOS retains the first observed issue and its time. The allowed reasons are a provider timeout, unavailable response, mismatched or rejected receipt, and unavailable TalentOS receipt acknowledgement. Once the grant expires without evidence, or the worker reports one of those issues, staff see the ticket with the available reason. A signed receipt takes precedence over a worker observation.
