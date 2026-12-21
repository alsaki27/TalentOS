# Isolated employer inspection

## Intake without a browser

Leave `AI_APPLY_PORTAL_INSPECTION_V1` unset. To rehearse in an isolated environment, use the existing portal coverage schema (190), canonical routes, scoped grants, identity checks and staff holds (203–205). Enable the canonical, scoped and portal playbook paths with the inspection flag only on that test system. The regular queue and pause controls still apply.

A Ready ticket with an unrecognized employer URL and no current grant may need a Portal Operations investigation. Opening the readiness explanation is read-only. Actual routing can add one case to the existing list, link each affected ticket once and show its case ID. This path has no browser lease, worker registration, candidate file lookup or answer read. A case authorizes no network or form action. The assigned person can still use the separate manual path.

Case evidence uses a static path shape and internal fingerprint. Grouping includes the employer label and a conservative first-segment tenant hint. Grouping is triage only. Never treat it as evidence that two employers, applications, credentials, approvals or sessions are interchangeable. Keep the ticket's original URL. Recheck every destination and account separately.

Disabling inspection stops new intake. Preserve the cases and linked tickets for staff. Do not switch a held ticket to an older unguarded worker as a workaround.

## Existing workers and playbooks

The public discovery lease cannot read facts, account details or the résumé, even if an earlier client tries. A managed profile with only `generic_form_inspect_v1` must go to staff before writes. Preparation on an existing named adapter requires that adapter's approved behavior on pickup and when using the lease. Flag affected inspection-only playbooks for independent review and use the manual path in the meantime. Never rename an inspection approval to make it write-capable.

## Optional one-use inspection

Migration 206 adds `ai_apply_inspections`. It provisions no access. Rehearse on a disposable system only. The worker uses the dedicated `portal-profiles/inspect` POST with a single inspection credential. It has no browser worker queue key, candidate profile, lease, answer or file permission. The route requires a current independently verified employer destination and the original posting on an open case. A source with an unknown route stays at intake.

A database operator can record a reviewed grant only after verifying the permitted source, employer name and identifier, requisition, tenant, region, route version, exact posting and destination, reviewer and evidence reference. Use a new version, an active approver, a maximum 15-minute lifetime and a fresh, secret-store-generated 32-byte random key rendered as `tins_` followed by 64 lowercase hexadecimal digits. Store only the SHA-256 hex digest of that full credential. Never put the key in a command argument, ticket, log, browser or repository. No grant can originate from the inspection runner. Use the dedicated synthetic tests to exercise the protocol without real credentials or a network.

The first POST binds a run. Six sequential checks cover DNS, GET, browser creation, rendering, observation and return of evidence. Each step rechecks the permission. Only one closed reason code and, for a confirmed static form, a count and file-input indicator can be recorded. The case stays open. The result cannot approve a playbook or change a ticket. Staff can review `result` on the matching case and version in `ai_apply_inspections`.

Stop by setting `revoked_at` on an unfinished grant or disabling inspection. Expired and interrupted grants cannot be replayed. Revoke unfinished grants before issuing a new version. Disable the feature before rolling back worker changes and preserve the journal for review.
