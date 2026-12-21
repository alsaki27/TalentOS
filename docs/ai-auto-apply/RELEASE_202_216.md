# AI Apply local release inventory for 202–216

Run these from the TalentOS checkout. Neither command needs a database or credentials.

```sh
node scripts/release/check-ai-apply-inventory.mjs
node --test scripts/release/check-ai-apply-inventory.test.mjs
```

The [manifest](../../scripts/release/ai-apply-202-216.sha256) pins the 15 new SQL files in replay order. The check accepts Windows line endings. A missing, renamed, duplicate, reordered or changed file stops the check. Review and rehearse any changed SQL before updating the manifest. A match establishes the local file set only.

## Review before release

1. Record the approved server and worker commits, CI results and target environment. Compare the target schema with the base revision, including 200 (worker concurrency) and 201 (lab controls). The existing `scripts/release/apply-ai-apply-schema.sh` stops at 182. Check the intervening changes separately. The checkout has no numbered 187 SQL file in `sql/neon_fixes`. Do not fill that gap or infer installed migrations from file numbers.
2. Confirm a protected backup of the affected objects and existing rows, and restore to an isolated destination. Include dependencies on earlier tables and functions. Record the backup reference without credentials or candidate information. Verify the recovered row counts, holds and receipts before scheduling a release.
3. Rehearse with the disposable fixture in `src/test/services/aiApplyRoutingLocalDb.test.ts`. It replays 201–216 twice. Its AP14 test also needs `AI_APPLY_REHEARSAL_PG_BIN` pointing to local pg_dump and pg_restore tools and a passwordless loopback test role in `AI_APPLY_TICKET_TEST_DB`. That test restores only a synthetic schema into a new test database. Never point it at an application database.
4. Review each capability in order. Files 202–205 cover interventions, portal grants, identity and staff holds. Files 206–209 cover inspection, generic forms, candidate questions and resumed evidence. Files 210–214 cover visual policy, attempts, reviews, cases and stops. Files 215–216 cover human submission evidence. Compare with other pending changes immediately before approval, including other branches using the same numbers.
5. Obtain independent release review. With approval, install the reviewed schema before the compatible server, then the pinned worker. Leave new features off. Verify older workers, ordinary queue behavior and the lab key and profile bindings. A separate sign-off is needed for live observation or portal trials. Only staff perform the final Apply or Submit action.

## Stop and rollback

If any comparison fails, stop the release. On an operating incident, pause the affected capability, revoke the precise version or use Pause all, and verify no new authorizations. Preserve pending outcomes, leases, evidence and holds. Check interrupted jobs with staff before any retry. Restore the last compatible application versions while retaining additive schema. Check compatibility with existing held jobs before downgrading. Never bulk reset outstanding tickets or automatically restore over newer data.
