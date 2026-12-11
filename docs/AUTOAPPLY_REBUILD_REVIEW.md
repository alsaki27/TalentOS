# Auto-apply rebuild: review and local test handoff

This branch is an isolated review build. It has not been deployed, has not changed production data, and has not submitted an application. The paired Windows worker branch has the same name in `skarion-dev/talent-os-ai`. Review and test both branches together.

## What was reused

| Source | Adapted into this rebuild | Rights and boundary |
| --- | --- | --- |
| [Formwright](https://github.com/KshitijBharambe/Formwright/tree/e0fcdd49482089b1b228e7f353f84200bd418922) | Exact ATS host detection, attribution-only URL cleanup, and unambiguous form-option matching in the worker | MIT; copied license and exact adaptation notes in the worker's `third_party/formwright` directory. Its global applicant profile and submission loop were not imported. |
| [HarshadLambate/workday-autofill](https://github.com/HarshadLambate/workday-autofill/tree/0b288e522b075d4174f63eec86e8cc273b683963) | Multi-step Workday navigation idea, constrained to verified non-submit controls and exact TalentOS facts | MIT; attribution in the worker branch. This remains experimental until representative live forms pass supervised preparation tests. |
| [devdattatalele/auto-apply](https://github.com/devdattatalele/auto-apply/tree/be05095da900ef531ac8f7f47005e06be922b774) | Field-scan and upload/readback design review | MIT; no code copied in this branch. Its retrying Submit loop and keyword-selected résumé are unsuitable. |
| Other seven reviewed projects | Account, challenge, answer, and receipt design comparisons | No code copied. Some are GPL, noncommercial, or unlicensed; several guess answers or count clicks as success. The full ten-repository review is in the local research workspace under `research/autoapply-repos/TALENTOS_REUSE_REPORT.md`. |

## Workflow implemented here

1. The server pins candidate, A# ticket, original posting, approved PDF export/hash, and approved fact revisions before a worker can prepare anything.
2. ATS preparation uses its own origin advertisement and ticket policy. It does not inherit an employer final-action grant. The worker uses the registered candidate Chrome profile.
3. The adapter verifies the portal, posting, approved answers, exact uploaded PDF, and field readback. Unknown controls, missing facts, account or CAPTCHA gates, and references requested during application return named blockers. No fabricated data is entered.
4. Verified Review is handed to the user. Final Submit is default-denied by the server and is absent from the new worker path. A browser click alone cannot set the application to AE Applied; existing receipt-backed reconciliation remains separate.
5. The read-only submission-history audit groups the historical extension events by candidate, portal, question, and latest field state. It flags contradictions and reference requests. It does not write approved facts, applications, or stage history.
6. The account review panel binds each staff attestation to one candidate, A# ticket, portal, source observation, and recent same-ticket image proof. A verified state requires the observed login email to match a candidate address or current approved candidate-attested alias. The account observation itself does not prove access.
7. The account review UI offers only a connected mailbox whose address exactly matches an identity-checked, submitted signup or reset observation for that ticket and portal. Its staff-only recovery-email lookup returns only authenticated message category and receipt time when the candidate address, portal, sender, delivery window, and message type match. It does not read or return the message body, reset link, or code; a person completes recovery in the registered browser.

## Local verification and rollout gates

Run the web app typecheck and focused ATS policy, queue, submission, audit, and UI tests. Run the worker build plus dedicated transport, ATS synthetic browser, and final-action tests. The synthetic forms must record **zero final POST requests** and no application-stage changes. Exercise candidate isolation, stale facts, wrong PDF bytes/hash, changed posting, missing questions, references, CAPTCHA, account gates, and an abandoned Review.

Before any deployment, verify migrations `163_candidate_employer_account_ledger.sql`, `164_candidate_account_mail_events.sql`, `165_ae_live_browser_handoff.sql`, `166_candidate_employer_account_ticket_reviews.sql`, `167_ats_preparation_worker_origins.sql`, `168_candidate_employer_credentials.sql`, and `169_global_application_answers.sql` in order on a local database copy. The updated base branch now supplies 164 and 165; our ATS migration was renumbered to 167 to avoid a collision. Compare both branches' packet contract, confirm the installed worker is updated, and keep automated final action disabled. Enable only explicit ATS origins in a supervised pilot. Inspect the effective production flags; local source alone does not prove production behavior.

Real employer portals vary. Greenhouse, Lever, and Ashby have fixture coverage; Workday is experimental. Paycom and Paylocity currently report specific account, entry-navigation, or unverified multistep blockers from read-only public-page evidence; they do not prepare a full application. Password reset and CAPTCHA remain human handoffs; the new Gmail lookup provides metadata correlation only. The employer-account ledger records observations, not proven account creation or sign-in. LinkedIn's on-site third-party automation is disabled by default; use the off-site TalentOS packet and human on-site flow unless a platform-authorized integration is obtained.

## Review owner checklist

- Confirm exact approved PDF and facts reach each synthetic ATS form without cross-candidate reuse.
- Confirm final Apply is never clicked by the worker and no old provider path auto-sends.
- Confirm references during application block the ticket.
- Confirm Review remains available in the candidate's existing Chrome profile and retained PDF cleanup is bounded.
- Confirm a completed sign-in or CAPTCHA resumes only the original ticket and Chrome tab; a closed or stale tab must require an explicit fresh attempt.
- Confirm account reviews and recovery-email metadata cannot cross candidate, ticket, portal, or approved login identity boundaries.
- Test a supervised pilot with real, eligible postings, stopping before Submit; capture site-specific blockers and add fixtures before expanding origin allowlists.
- Merge and deploy only after both repositories and the migration pass the team's ordinary release gates.
