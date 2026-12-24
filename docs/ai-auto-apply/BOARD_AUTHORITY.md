> This covers the guarded path only. The ordinary path in current production config allows LinkedIn preparation (never submission). See [current state](../CURRENT_STATE.md#configured-in-wranglertoml).

# Board access decisions for the guarded pilot

**Reviewed 21 December 2026** · AP09 · Decision owner for any change — platform partnerships and release owner

**Decision for all regions — human only.** No project-specific agreement, candidate-side delegated authority, sandbox credentials, named platform approver, effective date or expiry was verified in the project materials. No automation rights were granted. This record describes the new guarded path. Check older running workers, queues, extensions and environment switches separately before a pilot.

| Service | Operations and scope | Evidence and reason |
|---|---|---|
| LinkedIn | In every region, the candidate handles native Easy Apply, login and consent. No worker interaction or browser helper on LinkedIn in the new path. No candidate-side sandbox verified. | [LinkedIn on automated activity](https://www.linkedin.com/help/linkedin/answer/a1341543) addresses unauthorized software and extensions. [Apply Connect](https://learn.microsoft.com/en-us/linkedin/talent/apply-connect) describes a partner ATS receiving applications. It provides no evidence of delegated candidate-side rights for this project. |
| Indeed | In every region, a human handles Indeed Apply. No worker discovery, form access or automation on Indeed. No written allowance or approved applicant sandbox verified. | [Indeed terms](https://www.indeed.com/legal?hl=en) restrict automated site access and application submission. [Indeed Apply partner documentation](https://docs.indeed.com/indeed-apply/) concerns receiving applicants and enabling Indeed Apply on jobs. |
| Glassdoor | In every region, a human handles the board. Apply Indeed restrictions when it handles the form. No written automation rights or candidate sandbox verified. | [Glassdoor terms](https://www.glassdoor.com/about/terms) describe Indeed processing of Glassdoor applications and restrictions on automated agents. Verify both services before considering any change. |

### What staff can do now

Use [Manual assistance](MANUAL_ASSISTANCE.md) in TalentOS for authorized data. Limit it to the assigned ticket, approved résumé, confirmed answers, outstanding decisions and proof checklist. The candidate remains responsible for personal accounts and identity challenges. Do not share a session, request a password, send automatic outreach or assume consent. Preserve unknown outcomes for reconciliation. A person performs the final action.

For each board the permitted set of automated board operations is empty. This includes navigation, redirect or frame discovery, account operations, screenshots, visual inference, candidate data transfer, file attachment, form edits, proof reads and submission. An authorized import can supply existing evidence without opening a board. A separately obtained employer page requires its own approved destination, exact employer, tenant, requisition, candidate authority, region and operation-level grant under the [guarded protocol](SCOPED_EMPLOYER_PREPARATION.md). No additional rights come from a source URL.

### Conditional connector gate

Leave AP20 connectors off. If a partner later provides scope, verify one service at a time. Record the contracting party, approving human, written evidence reference, purpose, allowed regions, exact operations, involved processors, candidate authorization, data retention and deletion, sandbox test identity, valid dates, revocation process and owner. Store secret references only. Recheck the current terms for that locale. Missing, expired or conflicting evidence keeps the human decision in force.

Qualification requires a synthetic draft-only sandbox trace with zero submission, scope checks at each operation, refusal after revocation during an attempt, independent approval and release rehearsal. Approval of one service cannot extend to another service. An intervening restricted host or a missing link stops the attempt. A named release decision is still required after those checks.

### Staff fallback in the guarded pilot

The AP20 synthetic integration cases start with a separately authorized employer route and revoke it. After the route becomes native, all three services deny claim, navigation, preparation, facts, upload and capture. With manual assistance configured, the assigned operator can claim the manual packet for the original posting. The packet has no automated destination. The tests check for zero queue requests, zero submission attempts and no recruiting stage change. Glassdoor requires the corresponding accepted observation before a route can be classified as verified. The test does not open a board or contact a candidate.

### Verification

Use the operation matrix and shared fixtures in `src/test/services/portalAccessPolicy.test.ts`, the disposable PostgreSQL route tests in `src/test/services/aiApplyRoutingLocalDb.test.ts` and the worker tests in `scripts/test-scoped-portal-session.cjs`. Test policy decisions without opening a board or loading a live candidate. A local pass cannot establish partner rights, account consent or a live result.
