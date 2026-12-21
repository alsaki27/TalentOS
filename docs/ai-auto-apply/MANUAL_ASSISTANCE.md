# Manual assistance for Ready applications

## Scope

Keep `AI_APPLY_MANUAL_PACKETS` unset on production. For an isolated rehearsal, apply migrations 203–205 after the existing canonical route migrations. Require the existing browser queue, AI Apply Queue and canonical routes, then set `AI_APPLY_MANUAL_PACKETS=true`. The flag only exposes the manual packet. The separate preparation permission and automation settings do not change.

## Staff steps

1. In Application Queue, expand **Manual assistance** on a Ready, reviewed ticket. The packet needs a current approved résumé with a stored PDF. The assigned application engineer or a manager can view it. A manager may claim an unassigned ticket. Another staff member cannot displace the owner.
2. Verify the candidate and opening on the ticket. Check the source and verified destination. The packet shows plain text. Only recognized posting identifiers may be displayed from query values. Other query values and fragments are omitted. Never reconstruct a destination from this display. Use the approved document on the original ticket. The packet filters facts by candidate and job and excludes profile notes. Do not fill an unknown answer.
3. Choose **Take over and hold automation** before manual work. Wait for confirmation and refresh if the request was interrupted. An existing worker, retained Review, prior receipt or unresolved outcome requires reconciliation first.
4. For a personal account, consent, phone, MFA or another candidate-only action, choose **Hand off to candidate**. Coordinate using the existing authorized contact process. This action only records responsibility.
5. If submission is possible or reported, choose **Hold for proof**. Match the confirmation, employer, requisition, candidate and time to this attempt through the existing staff process. The packet cannot submit, mark Applied, contact the candidate or clear proof pending. Escalate ambiguous evidence to the assigned reviewer.
6. If no submission occurred and no person is still working on the ticket, the owner can explicitly release a manual or candidate hold. Release alone creates no worker request. A proof hold has no release button.

## Guarded board paths

Use the separate scoped preparation protocol only in a reviewed pilot. New standalone LinkedIn preparation requests cannot bypass it. Existing unscoped jobs keep their earlier contract. Reconcile those separately before a pilot.

LinkedIn requires a matching job ID on the posting. Indeed requires one unambiguous 16-character hexadecimal job key on a supported regional posting URL. Native Easy Apply and Indeed Apply go to a person. Unknown formats remain for staff review. A closed posting gets no worker. An employer URL is eligible only after separate route verification, matching candidate and requisition approval and fresh checks. The worker must never open a source board to discover a redirect. The shared public URL helper rejects restricted board families, including regional host labels.

A Glassdoor posting needs one matching listing ID and the accepted observation for this exact source, route, date and destination. An Indeed-hosted application stays with a person. A missing or contradictory step stays under review. Never follow a board redirect automatically. A separately verified employer page still needs its own permission.

## Safety and rollback

Requests require the active operator session. Mutations check same origin, current revision and ticket eligibility under the application and candidate locks. The existing takeover event and durable database guard protect the ticket after restart. Queue inserts for other tickets with a matching known opening are refused while the hold is active. An unverified URL cannot establish two openings are the same. Resolve possible duplicates manually.

Disabling the panel leaves the database hold in force. Reconcile outstanding work while an authorized operator still has access. Do not remove migration 205 to clear a hold. A reassignment, candidate change, invalid PDF or conflicting earlier outcome requires staff review. No new credential, receipt store, email automation or stage transition is introduced.
