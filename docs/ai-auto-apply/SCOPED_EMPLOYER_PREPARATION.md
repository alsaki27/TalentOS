# Scoped employer preparation v1

## Activation and limits

This opt-in protocol is under local verification. No setting in this change enables a live rollout. Existing requests remain on their original contracts. Setting `AI_APPLY_PORTAL_ACCESS_V1=true` in an isolated environment makes all new AI Apply routing there require a versioned approval from migrations 203 and 204 and a verified canonical application route. Use that setting only in a dedicated pilot environment. It is not a per-PC rollout switch.

Keep production defaults. A missing approval, inactive reviewer, invalid setting, unverified route, inconsistent posting or denied operation stops the new flow. No permission is created by adding a hostname. A reviewer must validate source use, employer, tenant, exact requisition, region, candidate authority, permitted adapter, evidence reference, operation set and expiry. Account use also requires approved consent. Store only opaque evidence identifiers. The migration seeds no records. Use separate approval and revocation procedures. Do not edit a previously issued grant. Remove access by setting its revocation time and reviewing remaining work before issuing a different version.

The new path excludes native job boards. A verified employer destination is evaluated separately. Legacy submission routes do not participate. The initial version accepts only the six recognized employer adapters. Public inspection and general-form write permissions are distinct. A grant has no final submission operation.

## Source and duplicate checks

Apply migration 204 before enabling v1. It binds new approvals to an exact saved source observation and the original job and route details. Revoke and re-review older grants that lack that evidence. A staff correction requires fresh review. The automatic verifier and staff review are the recognized authorities. Old URLs remain in the observations. No original URL is overwritten. Workday, Lever and Greenhouse also require matching structured tenant and posting keys. Unrecognized formats stay on hold.

Use the same canonical employer identifier and requisition for the same opening across all imports. A title alone cannot identify a job. Conflicting source, role, tenant, location or destination evidence requires portal review. A guarded enqueue locks the candidate before reading again. A unique index prevents two open scoped requests for the same candidate and opening across PCs. A different applicant can use the same verified route. Existing unscoped attempts are compared by known job ID or exact destination. Never assume an unverified legacy URL identifies the same requisition.

A previous application, uncertain delivery or retained Review prevents another attempt, including after lease expiry or grant revocation. Reconcile the prior outcome first. Revoking a grant cannot erase that history. The router reuses a route case and preserves existing ownership and contradictory evidence. A readiness preview is read-only.

## Lifecycle

1. The router checks the reviewed posting and locks the matching approval during enqueue. The ticket keeps its original job URL. A new request pins one grant ID and the canonical route revision.
2. A compatible preparation-only worker must opt in to canonical routes and advertise `portalAccessSupport: 1`. Only this worker type can claim a pinned request. It receives a purpose-limited scope with the internal reviewer and evidence reference removed. No legacy worker can pick up a pinned request after a downgrade.
3. A worker rechecks an operation at `GET /api/browser-worker/v3/jobs/[id]/portal-access?operation=…` with the current worker and lease headers. Only a fresh 204 is positive. The worker must still verify the exact destination, local profile, document, operation and state. Never interpret this as a general permission. Sensitive or unclassified reads remain closed. The facts and résumé routes recheck the lease and current permission before and after reading.
4. Revoke grants first, pause pickup, reconcile open browser sessions manually and confirm that no pinned work is active. Keep the schema. A disabled v1 service refuses remaining pinned requests. Keep new routing paused until a reviewed rollback plan accounts for any tickets that could re-enter the original queue.

## Qualification

Use only disposable databases with the synthetic Workday fixture in `src/test/services/aiApplyRoutingLocalDb.test.ts`. Exercise the legacy route, a missing approval, a stale worker, loss of permission between reads, operation rejection and a changed route. Qualification also requires a real independently reviewed employer URL, authorized platform access and lab isolation evidence before any live session. No applicant or portal data is needed for the fixture.
