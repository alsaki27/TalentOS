# Receipt matcher and application status interaction

## Current status

The A9 receipt matcher is a proposal-only core. It accepts a message already classified as `application_confirmation`, a redacted subject/body, a received timestamp, and the candidate's open AI Apply applications. It checks that two independent quotes bind the same application and that the message arrived after Review (and after the recorded Apply click when present). The result is saved as an AI Apply suggestion through the shared runner; it does not write receipt evidence or change application status.

## Existing confirmation path

`emailTriage.ts` classifies concrete application confirmations as `application_confirmation`. `emailApprovalPolicy.ts` gives this category its own confidence threshold (currently 0.90 in code), and `applicationStatusService.ts` maps this category to the `applied` status when the existing email stage writer is allowed to proceed. This is separate from the AI Apply browser receipt and reconciliation path, which uses submission attempts and verified receipt evidence.

## Needs owner: status must require verified receipt

The user's operating rule is that a ticket is marked applied only after a verified receipt. The existing email-triage mapping can mark an application `applied` based on an email classification and its policy threshold without A9's two-quote match or a browser submission receipt. That is a policy conflict. This implementation deliberately does not edit `applicationStatusService`, `gmailSyncService`, or the existing receipt/reconciliation service. Before wiring A9 into evidence recording or changing the email-triage write path, the owner must decide whether email confirmation can ever count as a verified receipt and define the required verification threshold.

## Integration boundary

When approved, integration should record a candidate-scoped evidence link with the original Gmail communication ID, matched application ID, received time, and the verified quotes. It must not set `applied` directly. The existing reconciliation service should remain the single decision point for updating application stage/status after evidence is verified. The model must never receive reset tokens, full links, candidate email addresses, or unredacted message bodies.
