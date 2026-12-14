# Remaining Day 1-2 work — current-source audit, 14 December 2026

The owner requested one focused chunk at a time. Finish verification and the local commit of the current pickup-isolation chunk, report its result, and leave later chunks pending. This document is an evidence map, not approval of unresolved choices or a claim that all Day 1-2 work is complete.

| Chunk | Existing source evidence | Remaining work |
|---|---|---|
| C1.1 supply | Supported policy routing and Ready filters exist. | Current supported-ticket count/OD-13 remains unknown; dated counts are not live supply evidence. |
| C1.2 lab access | Lab instructions exist. | Verify console/SSH identity, approved viewer and real Brave focus; OD-5 remains open. |
| C1.3 profiles | Candidate/profile validation, registry tests and Windows mutex exist. | Verify actual mappings, registry/process per PC and M6 evidence; scale depends on OD-4 and deferred Windows checks. |
| C1.4 configuration | Preflight, exact origins, availability and working hours exist. | Verify each PC. Current transport needs JSON-array origin strings, unlike the dated comma-separated example. No automatic portal/rollout activation. |
| C2.1 question loop | Approved facts/global answers, missing-question stop, AE approval/provenance and requeue exist. | EC-62/63 named actual-DB and synthetic worker coverage is now verified; see C2.1 evidence. Owner accepted preserving/documenting the current ATS contact reason. |
| C2.2 stop/live help | Lease/result, duplicates, park limits, AE ownership and retained-tab tests exist. | EC-104 remains: effective live-help off/paused makes calls return 404 and cron skip, conflicting with in-flight completion/parking copy. Characterize and obtain the specific behavior/copy choice before changing that contract. |
| C3.1 navigator contract | Agent mode/confidence/hourly-call settings exist. | Claims lack navigatorMode and rounds/minutes/confidence budget. A default-off contract is separate independent work; active values still OD-3. |
| C3.2 shadow | CJS/TS proposals are validated; worker returns executionCount=0, including auto-labelled replies. | Verify shadow subset separately; execution/promotion still OD-3. |
| C3.5 answers | Outbox calls matcher/drafter; matcher suggestions use 0.92 and sensitive-global guards; drafter requires AE approval. | No applyAuto callback at matcher call site. Current suggestion flow does not prove automatic match application; record the missing auto caller as its own planned chunk. |
| C4.1 credentials | Encrypted capture, states, binding and signup/reuse tests exist. | Retention helper keeps one confirmed plus two nonconfirmed; production pruning caller found is new AE capture. Worker/recovery-wide automatic retention is unproven. Password is intentionally private to lease-bound retrieval; list/capture responses must not expose it. |
| C4.2 rejection | Explicit rejection invalidates pending AE versions; CAPTCHA does not. | Confirmed/worker-created version rejection needs focused verification. Name the EC-51 account-reason cases; do not claim blanket rejection handling from pending-AE coverage. |

EC-66: unanswered question requests remain visible with “Waiting for a new inbound email.” No question-specific reminder/expiry transition was found. Generic inbox reminders serve another inbound-email workflow and do not establish this policy.

EC-67: the prompt instructs ambiguous replies to be unanswered; this is not deterministic semantic ambiguity detection. Parser auto-approval is disabled. AE acceptance requires one current bound answer, valid quote/options and confidence at least 0.8. An unanswered reply cannot approve facts or requeue. Relevant sources/tests include candidateQuestionLoop, factReplyParser, aiApplyTicketAnswersLocalDb/Batch and candidateReplyGmailSync.localDb. These are source audit findings, not an extra live pilot run.

C0.1 remains unqualified. The owner-deferred resume-upload, Windows browser and CI repairs remain open. No push, deployment, pilot activation, new reminder policy, portal approval or active navigator choice follows from this audit.

C2.1 source nuances and fresh results are authoritative in talentos-docs/C2.1_QUESTION_LOOP_2026-12-14.md; no reminder/rebinding policy was added.
