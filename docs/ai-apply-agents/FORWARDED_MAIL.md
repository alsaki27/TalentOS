# Forwarded account-recovery mail: finding and owner check

## Header-only Gmail review

Reviewed metadata only for 10 password-reset messages found in the connected Gmail account. No message bodies, links, tokens, codes, or attachments were read or retained.

- All 10 had one `X-Forwarded-To`, two `Delivered-To` entries, and three ARC records of each type (`ARC-Authentication-Results` and `ARC-Seal`).
- They had 4–8 `Received` hops. Every message had Gmail `Authentication-Results` with ARC pass plus SPF, DKIM, and DMARC pass, and a three-record Google ARC chain whose final seal reported `cv=pass`. DMARC/DKIM authenticated the sender domain exactly in 7 messages and via its configured organization domain in the other 3.
- Some had two `DKIM-Signature` headers, so requiring exactly one signature would reject valid examples.
- The `To` and `X-Forwarded-To` values differed, and `Delivered-To` contained both recipients. This is consistent with Gmail preserving the original recipient while forwarding to the shared mailbox; the parser must still compare the original recipient to the exact candidate account email and the forwarding recipient to the configured shared mailbox.

The review confirms the direct-delivery-only matcher cannot process these forwarded examples. It does not by itself establish that any particular reset message belongs to a candidate or prove an ATS sender is safe. The owner separately approved the fail-closed parser rule below.

## Synthetic test result

The direct-delivery fixture passes. A synthetic forwarded message based on this header shape is now accepted only when candidate and shared-mailbox binding, the exact sender-domain allowlist, Gmail authentication, and the complete ARC chain all validate.

The fixture verifies realistic recipient preservation and rejects wrong forwarding targets, missing candidate delivery, failed ARC chains, failed original-sender authentication, and sender domains outside the exact list. The shared Gmail account must match the configured shared account record while the candidate's portal email remains bound to the application.

## Approved rule and implementation

Accept forwarded reset mail only when all of these checks pass:

1. Exactly one `X-Forwarded-To` matches the configured shared mailbox.
2. Exactly one `To` matches the candidate's approved portal login email.
3. `Delivered-To` contains exactly those two distinct addresses: the candidate and configured shared mailbox.
4. Gmail reports `arc=pass`; the ARC records form a complete Google chain with the final seal at `cv=pass`; and ARC plus final Gmail authentication show aligned DKIM and DMARC for the original sender. Exact sender-to-organization-domain pairs are explicit in code. Multiple DKIM signatures are allowed only when an authenticated signature is aligned.
5. The sender domain matches an exact allowlist entry observed in the approved samples: `bureauveritas.com`, `paycomonline.com`, `notifications.ukg.net`, `alert.refer.io`, `otp.workday.com`, or `icims.com`. No suffix or lookalike-domain matching.
6. The existing request-time window, subject-kind, unique-message, and candidate/account-binding checks still pass.

If any element is absent, duplicated, or ambiguous, refuse the email and send the ticket to an AE. The matcher validates only Gmail metadata and does not read bodies or reset links.

The owner approved this exact rule. The implementation remains fail-closed for sender domains outside the exact allowlist.

## Ticket portal-family binding

Forwarded sender authentication is now paired with the ticket's public portal hostname. A sender on the approved list cannot satisfy a ticket on a different ATS family.

| Exact sender domain | Permitted ticket-host root |
| --- | --- |
| `otp.workday.com` | `myworkdayjobs.com` |
| `myworkday.com` | `myworkdayjobs.com` |
| `paycomonline.com` | `paycomonline.net` |
| `notifications.ukg.net` | `ultipro.com` |
| `icims.com` | `icims.com` |

The sender domains `alert.refer.io` and `bureauveritas.com` remain rejected for forwarded mail until they can be tied to an ATS portal host with evidence. Direct-delivery matching is unchanged. Tests cover a matching Workday message, a sender/portal mismatch, all four mapped host families, and both unmapped senders. These are synthetic parser tests; they do not prove that a particular forwarded message belongs to a particular live ticket.

## Workday candidate account mail (25 December 2026)

Workday sends a new candidate account's message from `<name>@myworkday.com` with the subject `Verify your candidate account` (a real example is kept in `src/test/gmailSuppression.test.ts`). Neither was accepted before, so no Workday sign-up could have been verified. Both are now on the exact lists. All Workday employers share that sender domain, so it does not identify the employer: the link in the message must still be on the ticket's exact `myworkdayjobs.com` tenant. The DKIM domain is assumed to be `myworkday.com`; confirm it on the first real message.

The first real sign-up (25 December 2026) was sent from `otp.workday.com` instead, and passed every check. That message is HTML only and writes the activation address as plain text, with no `<a href>`, so the reader also takes addresses from the visible text of an HTML part. The host rules are the same as for any other link.
