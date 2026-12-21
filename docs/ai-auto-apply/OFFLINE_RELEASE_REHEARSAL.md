# Auto Apply release rehearsal

Status is **local evidence only**. A passing synthetic run cannot enable a portal, model, lab or job. A person owns the last Apply or Submit action. Keep legacy manual work available.

## Reproduce the database check

Use a disposable loopback PostgreSQL cluster with no external access, a local test role allowed to create databases and compatible PostgreSQL command line tools. Do not use a shared database, a forwarded port or any real credentials. Set `AI_APPLY_TICKET_TEST_DB` to that cluster's local postgres database using an explicit port, numeric loopback host and test username. Set `AI_APPLY_REHEARSAL_PG_BIN` to the absolute PostgreSQL tools directory. With the pinned dependencies installed, run the following from TalentOS.

```sh
node node_modules/vitest/vitest.mjs run --no-file-parallelism --maxWorkers=1 --hookTimeout=90000 --testTimeout=60000 src/test/services/aiApplyRoutingLocalDb.test.ts -t "AP14"
```

Expect **two** tests. A missing tool directory omits the restore test. A missing database URL skips the suite. Neither result qualifies. Use the same settings to run the full routing file before release. The fixture mocks automation availability. Run the separate pause, authorization, proof, UI and worker suites to cover those boundaries.

The schema fixture runs 201–216 in order twice. The first scenario replays 204 on its own while an authorized action has no outcome. With recovery off, reads and replay remain blocked and terminal accounting still works. The second disables submission in the test, creates an interrupted preparation, dumps only the generated schema to memory, restores into a fresh random database and checks the hold before and after a rejected retry. It compares the original state and removes only the database created for this test. This proves neither production backup access nor the restore time of a full database.

## Before release

1. Record both exact revisions, passing CI, installed versions, registry revision, available memory, profile separation, backup ID and an independent restore result. Confirm current upstream migration numbers. Local changes start at 202. The AI Apply batch in `scripts/release/apply-ai-apply-schema.sh` ends at 182. The separate controls workflow references 201. Neither installs 202–216. Verify dependencies through 201 and prepare a separately reviewed migration inventory before any deployment. If another release took the same numbers, reconcile before applying.
2. Review the capture and tenant permissions, enrollment and cost limits separately. Keep recovery, new release actions, account handling and submission off. A normal worker with live transport does not negotiate the synthetic helper. No production model is qualified.
3. Rehearse with `TALENTOS_ATS_PREPARATION_ONLY=true`, the approved exact origins and one slot. Check the two application route settings, the two portal playbook settings, rollout and queue gates, candidate assignment and stored PDF version. No legacy submission origins belong in a preparation pilot. Verify old clients and a missing optional migration preserve ordinary work.
4. Use the worker's `node scripts/qualify-visual-windows.cjs --offline` with fresh profiles. Record the result separately from Chromium CI. Confirm retained tabs and staff takeover interactively on the authorized machine before any rollout.
5. Only after independent release and lab approval, ship additive schema first, compatible server second and pinned worker last with new modes off. Recheck effective settings and the original workflow at each step. Live observation needs separate approval.

## Stop and reconcile

For a localized incident stop that policy, portal profile, handler, model or portal in the manager panel. For a wider incident pause all, stop all recovery, disable `AI_APPLY_VISUAL_RECOVERY_V1` and stop the affected worker's helper. Confirm that new authorizations are denied. Keep the terminal endpoint available for outstanding outcomes. Never clear an uncertain action, human takeover or proof hold merely to resume work.

Keep additive schema and evidence during an application downgrade. Pin the last approved compatible worker and server. Preserve local profile bindings, keys, approved URLs and pending reviews. Verify zero new actions, blocked replay and unchanged staff stages. Resolve uncertain work independently. Clearing a stop does not renew old grants. A fresh approval and a fresh claim are required. Restore a backup only under an authorized database recovery procedure.
