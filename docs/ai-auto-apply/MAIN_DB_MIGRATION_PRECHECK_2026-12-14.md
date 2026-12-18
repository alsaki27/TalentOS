# Main database migration precheck — 14 December 2026

Status: prepared from repository source only. No main database connection, backup, DDL, migration, deployment or feature activation was performed for this document. The owner subsequently authorized scoped main-database migration work **with a backup of the affected portion**; that does not establish which migrations are absent or authorize replaying an entire migration range.

The current Day 1–2 change adds **no migration SQL file and no new schema requirement**. C2.2, C3 and C4 use existing structures. If the verified main database already satisfies these contracts, the correct migration result is **no DDL needed**. Do not invent a migration to make this request appear complete. Schema verification, requested scoped backup and a recorded no-op result can still be completed.

## Authority and references

- Current owner instruction and no-push/no-deployment boundary remain authoritative. Schema work alone does not deploy the local TypeScript/CJS repairs or enable a live pilot.
- The installed `talentos-ops` skill requires runtime/schema discovery, the configured secret-store connection, scoped operations, transactions, backup and post-state verification. Never print a connection URL, token, password, ciphertext, mailbox body or private resume URL.
- `docs/TALENTOS_OPERATIONS_PLAYBOOK.md` was not found in this attached checkout or the original checkout's `docs/`. The available related reference is `.claude/skills/talentos-ops/references/TALENTOS_MASTER_PLAYBOOK.md`, especially section 3 (scope/schema/source precedence) and 14.12 (backup/restore). Its repository examples are not proof of live schema.
- `docs/neon-safe-migration-runbook.md` is a dated July Supabase-to-Neon migration guide. Preserve its first-rehearsal/backup/secret rules, but discover the current provider and deployment rather than assuming its old hybrid architecture or rollback switch still applies. `scripts/apply-migration-pg.mjs` itself describes a self-hosted PostgreSQL track; neither document is proof of today's main target.
- Source migrations below are existing prerequisites, **not a pending-migration list**. The table/column contract is more reliable than a migration filename alone.

## Required existing contract

| Area | Objects/fields to verify | Existing migration anchors | Important checks |
|---|---|---|---|
| Queue and worker binding | `browser_worker_queue_workers`; `browser_worker_queue_jobs` with worker/application/candidate/job snapshots, status/attempt/profile, lease hash/expiry, `queue_lane`, `started_at`, `pickup_after`, `parked_resume_pending`, `browser_policy`; worker advertised candidates, working-hours and browser/ATS origins | 145, 152, 154, 155, 167, 170 | One active lease per worker; active-application index includes parked; pinned-snapshot trigger is the current parked-aware version, not an older replayed function. |
| Existing submission guard | `browser_worker_submission_attempts.application_id` | 153 plus subsequent receipt migrations already applicable to the deployed application | C2.2 reads this to refuse unsafe parked resume. No final-submit permission follows from its presence. |
| Live help | `browser_handoff_tickets`, `browser_handoff_events`; ticket worker/attempt/profile snapshot, AE lease, deadline, `park_lease_token_hash`, parked/resumed states | 165, 170 | FK bindings, one active ticket per request, one interactive ticket per worker, once-detected event index, valid status checks. |
| Credentials/account ledger | `candidate_employer_accounts`, `candidate_employer_account_events`, `candidate_employer_credentials`, `candidate_employer_credential_events` | 163, 168 | Existing pending/confirmed checks, candidate+portal primary key and audit FKs; ciphertext prefix and signup-confirmed account-event state support. |
| Versioned credentials | `candidate_employer_credential_versions`, `candidate_employer_credential_version_events` | 171; 177 if recovery was subsequently installed | `worker_signup` and AE sources; pending/confirmed/invalid/superseded states; timestamps consistent with state; exactly one actor; worker/request pairing; candidate+portal+idempotency uniqueness; audit supports `credential_autofilled` and `credential_invalidated`. Preserve later `worker_reset` source support if present. |
| Navigator groundwork | `ai_apply_agent_settings` with `automation_id`, `mode`, `auto_min_confidence`, `max_calls_per_hour`; parent `ai_automations` | 173 catalog dependency, 174, 176 | Existing numeric confidence/call-cap checks. Local C3 returns off/shadow with **zero** rounds/minutes; no new budget columns or operational values are required. |
| Default-off controls | `automation_controls`, `ai_apply_pilot_candidates` | 182 | Seven named controls, default false; preserve existing enabled values and pilot membership. Migration 182 inserts only missing controls and does not prove current effective production controls are off. |

Existing applications/candidates/jobs/profiles/extension keys and other referenced parent tables remain prerequisites. Do not migrate their data or stages merely to install these features. C2.1 and C3.5 are principally coverage/wiring work; this request does not establish that all question-loop/outbox/answer-table migrations need replay.

## Read-only catalog inventory

Run only through the verified main target and approved secret-store mechanism. Schema `public` below is an explicit candidate to confirm, not a discovered fact. Capture metadata only in the review report. An absent object is evidence for the next inspection; it is not permission to apply every prior file.

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '10s';

SELECT current_database() AS database_name, current_user AS actor,
       current_schema() AS current_schema,
       current_setting('server_version') AS server_version;

WITH expected(table_name, columns) AS (VALUES
 ('browser_worker_queue_workers', ARRAY['id','credential_hash','revoked_at','advertised_candidate_ids','schedule_time_zone','next_claim_at','browser_submission_origins','ats_preparation_origins']),
 ('browser_worker_queue_jobs', ARRAY['id','worker_id','application_id','candidate_id','job_id','status','attempt','profile_version','lease_token_hash','lease_expires_at','queue_lane','started_at','pickup_after','parked_resume_pending','browser_policy','job_url','created_at','completed_at','result','result_hash']),
 ('browser_worker_submission_attempts', ARRAY['application_id']),
 ('browser_handoff_tickets', ARRAY['id','request_id','worker_id','attempt','profile_version','gate_key','phase','reason','origin','status','ae_user_id','ae_lease_expires_at','deadline_at','created_at','updated_at','resolved_at','park_lease_token_hash','verification_note']),
 ('browser_handoff_events', ARRAY['id','ticket_id','actor_type','actor_id','action','from_status','to_status','created_at']),
 ('candidate_employer_accounts', ARRAY['candidate_id','portal_key','portal_origin','login_email','state']),
 ('candidate_employer_account_events', ARRAY['candidate_id','portal_key','portal_origin','event_type','event_id','instance_id']),
 ('candidate_employer_credentials', ARRAY['candidate_id','portal_origin','login_email','encrypted_password','state','confirmed_at','created_by_worker_id']),
 ('candidate_employer_credential_events', ARRAY['id','candidate_id','portal_origin','worker_id','request_id','action','login_email']),
 ('candidate_employer_credential_versions', ARRAY['id','candidate_id','application_id','portal_origin','login_email','encrypted_password','source','state','created_by_user_id','created_by_worker_id','worker_request_id','idempotency_key','created_at','confirmed_at','invalidated_at']),
 ('candidate_employer_credential_version_events', ARRAY['id','version_id','candidate_id','application_id','actor_user_id','actor_worker_id','worker_request_id','action','occurred_at']),
 ('ai_apply_agent_settings', ARRAY['automation_id','mode','auto_min_confidence','max_calls_per_hour']),
 ('automation_controls', ARRAY['key','enabled','updated_at','updated_by']),
 ('ai_apply_pilot_candidates', ARRAY['candidate_id','active','added_at','added_by'])
), fields AS (
 SELECT table_name, unnest(columns) AS column_name FROM expected
)
SELECT f.table_name, f.column_name, c.data_type, c.udt_name,
       c.is_nullable, c.column_default,
       c.column_name IS NOT NULL AS present
FROM fields f
LEFT JOIN information_schema.columns c
  ON c.table_schema='public' AND c.table_name=f.table_name
 AND c.column_name=f.column_name
ORDER BY f.table_name,f.column_name;

-- Check actual definitions, not just familiar object names.
SELECT r.relname AS table_name,c.conname,c.contype,
       pg_get_constraintdef(c.oid,true) AS definition
FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid
 JOIN pg_namespace n ON n.oid=r.relnamespace
WHERE n.nspname='public' AND r.relname IN (
 'browser_worker_queue_workers','browser_worker_queue_jobs','browser_handoff_tickets','browser_handoff_events',
 'candidate_employer_credentials','candidate_employer_credential_events',
 'candidate_employer_credential_versions','candidate_employer_credential_version_events',
 'candidate_employer_accounts','candidate_employer_account_events',
 'ai_apply_agent_settings','automation_controls','ai_apply_pilot_candidates')
ORDER BY table_name,c.conname;

SELECT schemaname,tablename,indexname,indexdef FROM pg_indexes
WHERE schemaname='public' AND tablename IN (
 'browser_worker_queue_jobs','browser_handoff_tickets','browser_handoff_events',
 'candidate_employer_credential_versions','candidate_employer_credential_version_events')
ORDER BY tablename,indexname;

SELECT n.nspname,p.proname,pg_get_functiondef(p.oid) AS definition
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN
 ('protect_browser_worker_queue_job','set_browser_worker_pickup_time');

SELECT t.tgrelid::regclass::text AS table_name,t.tgname,
       pg_get_triggerdef(t.oid,true) AS definition
FROM pg_trigger t WHERE NOT t.tgisinternal
 AND t.tgrelid=to_regclass('public.browser_worker_queue_jobs');

SELECT to_regprocedure('gen_random_uuid()') IS NOT NULL AS uuid_function,
       to_regprocedure('sha256(bytea)') IS NOT NULL AS sha256_function,
       to_regprocedure('md5(text)') IS NOT NULL AS md5_function;
SELECT extname,extversion FROM pg_extension WHERE extname IN ('plpgsql','pgcrypto');

-- Discover incoming FKs before choosing the backup/restore boundary.
SELECT c.conrelid::regclass::text AS dependent_table,
       c.confrelid::regclass::text AS referenced_table,c.conname,
       pg_get_constraintdef(c.oid,true) AS definition
FROM pg_constraint c WHERE c.contype='f'
 AND c.confrelid IN (
  to_regclass('public.browser_worker_queue_jobs'),
  to_regclass('public.browser_handoff_tickets'),
  to_regclass('public.candidate_employer_credential_versions'),
  to_regclass('public.ai_apply_agent_settings'),
  to_regclass('public.automation_controls'))
ORDER BY referenced_table,dependent_table,c.conname;

-- Discover an actual migration tracker; do not assume one exists or its format.
SELECT table_schema,table_name FROM information_schema.tables
WHERE table_schema NOT IN ('pg_catalog','information_schema')
 AND table_name ILIKE '%migration%';
ROLLBACK;
```

These statements return metadata only. Inspect controls/settings rows separately **after** their structures are confirmed. Preserve only the seven control keys' enabled values, agent modes/thresholds/call caps, and pilot row counts in the sanitized pre/post manifest; omit free-text reasons/notes and candidate identities from chat. No new PostgreSQL extension is introduced by the local change. Verify built-in function availability instead of installing `pgcrypto` by assumption.

## Scoped backup before a verified change

Resolve exact existing tables from the discovered gap. The following is the maximum directly related current-runtime portion, not a command to export unrelated business data:

- Queue/live-help core: `browser_worker_queue_workers`, `browser_worker_queue_jobs`, `browser_handoff_tickets`, `browser_handoff_events`. Include `browser_worker_submission_attempts`, queue handoffs/routing events or other discovered dependents only when the actual migration/restore boundary affects them.
- Credential core: `candidate_employer_accounts`, `candidate_employer_account_events`, `candidate_employer_credentials`, `candidate_employer_credential_events`, `candidate_employer_credential_versions`, `candidate_employer_credential_version_events`. Existing ciphertext stays encrypted; do not decrypt it for backup or verification.
- Navigator/controls: `ai_apply_agent_settings`, `automation_controls`, `ai_apply_pilot_candidates`. Add `ai_automations`, `ai_automation_routes`, `ai_agent_configs` **only** if a verified catalog/config gap needs a separately reviewed seed change. No catalog seed is required just because C3 adds claim fields.
- Credential pruning can cascade version events and set `employer_account_recovery_requests.credential_version_id` to NULL (migration 177). If a repair touches credential records or those FKs, include the affected recovery-request rows/metadata in the rollback inventory. Encrypted recovery-secret payloads are outside a simple schema precheck; broaden only if the actual change requires them. Re-check all live incoming FKs rather than relying only on this source list.

Use the installed compatible `pg_dump`/`pg_restore` version against the verified direct target. Supply connection material through the approved secret mechanism; do not place a password/DSN in a visible shell argument, generated script or log. The concrete backup command must be assembled from the **discovered table allowlist**, use custom format (`pg_dump --format=custom`) for table data/schema, and also save a readable targeted schema-only export (`--schema-only`) for review. Do not call a table-filtered dump a self-contained database backup: referenced parent objects/functions outside the filter may be absent.

For queue-related DDL, capture the exact pre-change `pg_get_functiondef` for `protect_browser_worker_queue_job` and `set_browser_worker_pickup_time` plus trigger/index/constraint definitions. Table-filtered dump selection does not automatically supply every external dependency. Save schema/object definitions, row counts from the same consistent backup snapshot where feasible, selected migration SHA-256, backup size/SHA-256 and start/finish timestamps in a separate sanitized manifest. Keep archives outside tracked Git directories with restrictive access. Backup contents remain sensitive even when passwords are ciphertext.

Verify the archive is non-empty and `pg_restore --list` succeeds; verify every intended table/data/schema entry and record SHA-256. A successful archive listing is **not a restore rehearsal**. Restore the scoped archive into a disposable database with the necessary parent schema/rows or a verified compatible clone, then compare scoped row counts, constraints, triggers/functions and ciphertext bytes/hashes without displaying values. Do not claim restore-tested until that rehearsal passes. Never use `pg_restore --clean`, `DROP ... CASCADE` or `TRUNCATE` against the main database as a verification shortcut.

## Apply and rollback decision

1. If all contracts are present, record no new DDL needed. Preserve current production controls/settings and membership; a schema request does not authorize changing them.
2. If a specific required object/column/constraint is absent, prepare only that delta, include its dependencies and backup/restore artifact list, rehearse it against a disposable restored/compatible database, then apply within the already authorized scope. Root owns live target/secret resolution and any actual execution; this document contains no apply command.
3. Use bounded lock/statement timeouts, a transaction where supported and immediate rollback on error. Re-read the same metadata and sanitized config/count manifest after success. Do not run application tests, synthetic candidate inserts or fixtures against main.
4. Preserve existing recruiting stages, records, controls, pilot membership and later-compatible source/state checks. Newly inserted controls may default false; do not reset an already configured control to manufacture an all-off claim.
5. Prefer reverting application code/keeping additive schema to destructive down-migrations. A failed uncommitted transaction can roll back normally. After commit and concurrent production writes, restoring an older table dump can erase newer work and requires an exact reconciliation plan; partial archives also depend on unchanged parent/FK rows. Do not restore or drop a whole live table blindly.

Replay risks to check explicitly:

- 145/152/154 replace the shared queue-protection function with historical definitions. Replaying one alone can regress parked-aware protections from 170.
- 170 adds named constraints without an existence guard and drops/recreates an active-application index. It is not safe to treat as a generic idempotent replay; current parked/submission-unknown rows require current constraints and function semantics.
- 168 and 177 replace account/source check constraints. Preserve later allowed states/sources and validate existing data before changing a check. A later `worker_reset` source cannot be removed safely by an earlier-source contract.
- 173 upserts catalog metadata and inserts enabled provider routes/active agent configs; 174 seeds shadow modes; 176 backfills NULL caps and changes default/not-null/check constraints; 182 inserts missing controls. These have data/config effects, despite additive or idempotent wording.
- `scripts/apply-migrations.mjs` catches and logs SQL errors while continuing, so its completion count is not reliable success evidence. `scripts/apply-migration-pg.mjs` reads environment files and disables TLS certificate verification. Do not invoke either blindly for this operation; use the approved target/secret/TLS contract and explicit transaction/error handling.

No live schema or backup state is claimed by this precheck. Current local repair behavior still requires code deployment separately, which remains outside the owner's no-deployment instruction.

## Actual execution disposition

The readonly audit found116requiredfields present and the obsolete result-check conflict only. Main186is now applied/verified after a627-row restricted snapshot backup. Windows blockedpg_dump; a compressed PostgreSQL-rowJSON export plus schema/protection definitions was used instead, with all627rows decompressed, typed throughjson_populate_record and compared equal read-only. No restoreINSERTwasrun. Full receipt/limitations: ../../talentos-docs/MAIN_DB_M186_2026-12-14.md/json. No older migration bundle was replayed.
