# Employer account review for an A# ticket

Apply migration `163_candidate_employer_account_ledger.sql`, then
`166_candidate_employer_account_ticket_reviews.sql` after the intervening
migrations. The extension ledger is an observation stream: visiting a sign-in,
signup, reset, or challenge page does not prove account access.

Staff may review one ticket through `GET /api/ai-apply-queue/{applicationId}/account-review`
and record a transition with `POST` to the same route. The POST body has only
`state`, `sourceObservationId`, `proofId`, and `idempotencyKey`. A verified access,
challenge-cleared, or recovery-completed state requires a same-ticket image
proof uploaded through the existing application proof endpoint within 24 hours.
The review is bound to the candidate and the latest queued A# ticket's exact
employer portal; unresolved shared portal keys are rejected. Staff identity and
timestamp come from the server. The history is append-only.

Challenge-required and recovery-requested states document blockers. They do
not assert sign-in success. This API does not store passwords, verification codes,
reset links, or free-text notes. Gmail recovery messages require a separate
secret-scoped workflow; the general recruiting mail/facts pipeline remains
unsuitable for them. A staff proof is an attestation and still needs visual
review; the service cannot verify the employer site's session independently.

Release gate: migrate a local database copy, verify the queue and proof tables,
exercise staff review and handoff end to end, and keep final application actions
disabled. Deployment and production migration are separate decisions.
