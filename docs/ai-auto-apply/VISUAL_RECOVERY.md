# Visual recovery in a disposable lab

This protocol starts off. Migrations 210 through 214 follow the existing queue, route, playbook and access migrations. They create no policy. The only model revision accepted by this version is `synthetic-v1`. No real PC, portal or provider has been qualified.

## Negotiation

An authenticated availability or check-in request may send `X-TalentOS-Visual-Recovery` with value `1` after a local self-test. Only an affirmative response permits a worker to offer `visualRecoverySupport` version 1 and `visualRecoveryMode` on a claim. An older or incompatible pair proceeds with the usual preparation contract. A grant applies to one worker, profile, request, lease, attempt, access approval, route, handler and approved playbook.

The feature requires `AI_APPLY_VISUAL_RECOVERY_V1`, `AI_APPLY_VISUAL_MODE`, `AI_APPLY_VISUAL_MODEL`, canonical portal permissions and managed playbooks. The server, PC and immutable policy jointly set the lowest mode. The server requires an independently approved synthetic form capture, an exact portal grant including capture permission and capacity of one. Any missing approval keeps recovery off. Revocation and a lower ceiling immediately block new permissions. A changed policy requires a fresh claim.

A leased attempt with a visual grant must retain the same active reviewed playbook and fingerprints for material access. Retiring it, replacing the active version or withdrawing the form capture stops that lease. The original URL and version remain pinned. A completed technical stop can still be reviewed for a separately authorized fresh claim. Disabling recovery alone leaves ordinary approved preparation available. An uncertain action remains held even after the lease ends.

## Round history

Each operation is an authenticated POST under `/api/browser-worker/v3/jobs/[id]/visual-recovery/`.

- `reserve` records a fresh observation, generation, structural target digest and issue code before observation. The same pending observation returns its original reservation. Do not restart an expired observation.
- `authorize` rechecks current scope and consumes a reservation once. Shadow authorizes no interaction. Inspect allows a wait, reread or in-form scroll. Recover can also permit a reviewed reopen or dismissal. No action can select a candidate answer or submit a form.
- `outcome` accepts a coded result and elapsed time, including after pause or policy revocation, for the same registered worker and original lease. This version accepts zero external cost only. An identical replay is harmless. A conflicting report leaves the original outcome intact and requires staff reconciliation.

The pilot serializes accounting through one short PostgreSQL transaction lock. Maximums are three rounds per attempt, six seconds per call, twenty seconds allocated per attempt, one action per target and two per ticket across attempts. Each new reservation also checks the portal hourly cap. No transaction spans browser activity or inference.

An authorized change without an outcome, a conflict or an uncertain result blocks reuse. Migration 211 preserves the previous route check under `ai_apply_route_identity_issue` and adds the hold to `ai_apply_route_issue`, with an additional queue transition guard for older code. Staff must reconcile independently. Avoid dropping the ledger, restoring old route SQL over it or clearing a hold as a rollback. Disable the capability and preserve the evidence.

No screenshot, credential, selector, page text, applicant value or provider response belongs in a round. The only lease reference stored in the grant is the existing hash. No live retention schedule has been authorized.

## Reading the scorecards

The manager and admin endpoint `/api/automation/visual-recovery/scorecards?days=14` uses local migrations 202 and 210–212 and the separate `AI_APPLY_VISUAL_REPORTS_V1` switch. It shows one to 31 days by portal, tenant, handler, policy and playbook version, mode and model. Independent staff review uses a coded POST with the round ID, expected state, verified progress and critical incident flag. The policy approver cannot review their own policy.

Opportunities count reserved observations including failures. Precision uses only labeled actionable predictions. Missing labels do not count as successful predictions. Recovery yield counts distinct ticket and target pairs with a confirmed action and independent evidence. No classification alone can count as a repair. Separate unobserved stops are leads for investigation. The timing sample count accompanies the 95th percentile. Staff time merges overlapping intervals by person and ticket. Absent measurements remain unknown. Synthetic measurements cannot qualify a live release.

## Staff handoff and technical cases

With the optional schema in place, `AI_APPLY_HANDOFF_VIEW_V1=true` adds current owner, case, recovery and Review metadata to authorized queue views. The seven operational filters are read-only for bulk actions. An expired Review requires a fresh check. Only an AE can perform the final submission. Managers and admins can open a single case from the current handoff.

Migration 213 and both `AI_APPLY_VISUAL_CASES_V1=true` and `AI_APPLY_PORTAL_PLAYBOOKS_ENABLED=true` allow a recorded no-progress, uncertain or conflicting outcome to update one portal case. The tenant, reviewed step and structural target determine the group. Successful, abstained and timed-out calls stay in the original ledger. An exact replay can repair a missing case after a journal outage. A resolved case reopens on a newer failure. Dismissed cases and repeated deliveries keep the staff decision. Disable the case switch to stop new writes without removing the outcome or clearing holds. Case creation alone does not release a ticket.

A manager or admin can open a technical case in Portal Coverage and choose **Preview tickets**. The preview requires the handoff schema, scoped portal access, current route checks, the case and playbook switches and `AI_APPLY_QUESTION_GROUPS_V1` for the answer pin. It shows ten tickets at a time and lists exclusion reasons. The reviewer must link a newer independently approved playbook backed by a reviewed synthetic capture. This pilot accepts the exact Workday or Greenhouse behavior with human-only accounts and a single-slot PC.

`AI_APPLY_CASE_RELEASE_V1` is a separate opt-in. Keep it off outside an approved rehearsal. When authorized, choose one eligible ticket and confirm preparation. One case can release one ticket per minute. The server checks the preview revision and the ordinary routing decision under lock and writes a fresh, version-pinned request and one retry event together. Check the ticket after an interrupted response. Never retry an uncertain submission. Disabling the switch stops pickup and protected reads on these releases, while the original result remains in history.

## Operator stops

Apply migration 214 before using visual recovery with this server. It creates no grants and adds a durable stop register and lower portal limits. A missing register or limit table prevents visual actions. Keep recovery off during mixed-server upgrades. A server predating 214 does not enforce the new lower limits.

Enable `AI_APPLY_VISUAL_CONTROLS_V1` only for authorized operators. Active managers and admins can stop all visual recovery or one portal, profile, handler, model or policy. A stop revokes matching policies, prevents new approvals for that scope and denies the worker's next reservation check or authorization. An action already authorized cannot be recalled. Accept late reports and keep an uncertain change on hold. Ordinary authorized preparation remains available unless an existing hold requires staff review.

Only an admin can clear a stop, and the old policies stay revoked. Roll back with a fresh independently approved policy pinned to the last reviewed playbook on a fresh claim. The cap can only decrease across the portal. New reservations count the previous hour, including abandoned reservations. A higher limit requires a separately audited release. Disabling the panel cannot undo stops, lower limits or history.

### Automation panel

Open **Automation → Controls → Visual recovery**. Refresh before making a decision. The panel appears only for managers and admins when the controls switch is on. One portal can have several policies. Check the exact portal profile, assigned PC, model, handler, version, approval and expiry. PC compatibility lists basic capabilities. It does not confirm the installed SHA, a successful self-test or permission for a live attempt.

The hourly meter includes every reservation across the portal. Per-policy totals cover its lifetime, including interrupted rounds. Only independent positive reviews count as verified. A zero model charge in this synthetic environment says nothing about staff or PC cost. The server keeps no screenshots. A failed masking check is not separately counted as a privacy incident.

If status is unavailable, **Stop all recovery** can still be requested. Confirm that a response was recorded and check outstanding holds before declaring a rollback complete. An unconfirmed response never proves that a stop succeeded. If the server is unreachable, stop the affected local worker, preserve the profiles and reconcile outstanding actions before restarting.

## Stuck steps on Greenhouse, Lever and Ashby

The **AI Apply - Freefall** agent (`ai_apply_freefall`) covers any technical stop on the three native forms: a page that redrew itself, a choice that did not stay, a list that never opened, a dialog in the way, a failed upload or a final check that could not finish. It is separate from the scoped visual recovery above and needs no grant. The agent's mode is the switch, and Pause all stops it.

A claim carries `stuckSteps` while the mode is Shadow or Suggest. The worker settles clear cases by fixed rules: wait and continue on the same form, or open the approved posting again and fill a fresh copy. For the rest it posts to `/api/browser-worker/v3/jobs/:id/stuck-step` and offers the recoveries that are safe at that moment. GLM 5.3 Flash picks one, and Qwen must agree when GLM is unsure. The request holds a reason, a phase, a control type, a position and three flags. It cannot hold a question, an answer or an address.

Every recovery is recorded in `ai_apply_agent_runs` with provider `deterministic`: what stopped, what was tried and whether it worked. The next decision on the same kind of stop reads the last 30 days of those results. A recovery that failed five times and never worked is not tried again. The ticket journey shows each record.

Freefall never answers a question, passes a challenge, signs in or submits. Missing answers, values an employer filled in, an unexpected address and account pages go to staff as before. Limits per ticket are two reopened forms, two questions to the model and six records.

Migration 217 registers the agent in Suggest. Run **Register Freefall Agent** in GitHub Actions after the release that contains it. Until then the agent reads as Off. Shadow records the plan and changes nothing.
