> Since 22 December `AI_APPLY_GENERIC_FORMS_V1` is `true` in `wrangler.toml` for the reviewed generic lane, which has no listed `generic` origin. See [current state](../CURRENT_STATE.md#configured-in-wranglertoml).

# Reviewed generic employer forms

Keep `AI_APPLY_GENERIC_FORMS_V1` off pending a separate rollout decision. The opt-in is independent of public inspection. Migration 207 adds optional pins to the existing permission journal and creates no grants. Apply it only after portal coverage, route and permission migrations. The server also needs the existing portal access, canonical route and playbook switches, an explicitly configured generic employer origin and a compatible preparation-only worker. The worker must advertise `genericPreparationSupport: 1` on claims together with canonical routes, scoped access and approved playbooks. Earlier workers skip these jobs.

## Approval sequence

1. Confirm the employer, posting, application route, exact tenant prefix, candidate authority and permitted operations. A first public discovery or a board link cannot establish those rights. This first version expects an HTTPS employer path with an exact first tenant segment and a separate requisition segment. Unconfirmed paths stay with staff.
2. Capture the ordered form fingerprints using an approved synthetic or attended fixture. A different person must verify the capture. Keep it scoped to one origin and tenant prefix.
3. In Automation's portal coverage panel draft a new version with **Prepare reviewed generic forms** as its only behavior and human account handling. An independent admin must approve it. Never convert an older inspection version in place.
4. For each eligible application, bind the approved employer name, playbook ID and version and ordered fingerprints on a new, independently authorized `ai_apply_portal_grants` entry. The matching adapter is `generic`. Use only `request`, `claim`, `navigate`, `prepare`, `facts`, `resume` and `upload`. Keep account consent false. The permission row retains the normal source, candidate, job, route ID and version, destination, evidence, reviewer and expiry checks.
5. At claim and every protected read, the server rechecks the current employer, registered origin, route, tenant, playbook, evidence and step sequence. An incompatible worker, different target, more specific profile or retired version cannot acquire these rights. A matching first step does not authorize submission. The AE owns final Apply or Submit.

## Withdrawal

Disable generic preparation, revoke the affected approval or retire its reviewed playbook. Do not fall back to public preparation or broaden the site configuration. Review unfinished tickets manually. Keep the journal and case evidence. Leave the six existing ATS adapters and unrelated claims on their existing settings. A stale or failed active lease must be reconciled before a fresh version is used.
