# Evidence after an AE submits

This path records an action the AE already took. It cannot open a portal, click Submit or change an application stage. Never submit again to produce proof.

## Local prerequisites

Use migrations 215 and 216 after the queue, staff roles, portal permissions, application proofs and handoff migrations. Neither migration activates the workflow. The server requires `AI_APPLY_HUMAN_PROOF_V1`, `AI_APPLY_HANDOFF_VIEW_V1`, manual packets, route support and the AI Apply Queue. Keep new controls off until the trial is approved.

For the independent check, scoped portal access must also be on. The original approval must still authorize proof for the same candidate, employer, requisition and route. This does not give a browser observer permission. There is no live observer in this release.

## Staff workflow

1. Confirm the exact candidate, employer, posting and approved résumé at Review. Only the AE may perform the final action. If the tab has expired, revalidate it before any action.
2. After submission, the assigned AE opens the current run and chooses **I already submitted**. A manager or admin may report an unassigned Review. Confirmation creates one proof hold on the original request and attempt. A late report is allowed for the most recent matching Review. If the response is lost, check the ticket first.
3. The reporting AE uses the existing application ticket proof control to attach a fresh employer receipt after the report. Use only an approved, minimized PNG, JPEG or WebP image. A generic thank-you screen cannot establish who applied or which job was involved.
4. An independent manager or admin uses the **Proof pending** filter. Open the matching receipt, compare the candidate, submission time and attempt, and type the employer and requisition as shown on the receipt. Only verify a clear match. The ten most recent eligible uploads are offered.
5. The server checks the ticket, live approval and evidence reference again. The reviewer checks the actual receipt content. The stored stamp covers the proof reference and metadata, not the attachment bytes. If proof is missing, ambiguous, altered or no longer permitted, retain the hold for manual reconciliation.
6. A recorded verification leaves the stage unchanged. Use the existing authorized ticket process to record the result and confirm it in the queue. The hold prevents another submission for that opening. Worker-submitted historical attempts keep their existing receipt and reconciliation paths.

To roll back, turn off `AI_APPLY_HUMAN_PROOF_V1`. Preserve both migrations and reconcile outstanding holds through the existing staff process. Do not release or reset an uncertain submission.
