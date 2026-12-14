-- The original anonymous result CHECK from 145 still rejects parked/NULL rows.
-- 170 installed a validated parked-aware replacement but did not remove it.
-- Repair only that exact obsolete CHECK; preserve all rows, other constraints,
-- indexes, triggers/functions, configuration and recruiting stages.
-- Back up the target portion and rehearse this file before applying to main.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '10s';
LOCK TABLE public.browser_worker_queue_jobs IN ACCESS EXCLUSIVE MODE;

DO $migration_186$
DECLARE
  target_oid regclass := 'public.browser_worker_queue_jobs'::regclass;
  replacement_definition text;
  replacement_validated boolean;
  replacement_type "char";
  legacy_definition text;
  legacy_type "char";
  expected_legacy constant text := $expected_legacy$CHECK ((((status = ANY (ARRAY['queued'::text, 'leased'::text])) AND (completed_at IS NULL) AND (result IS NULL) AND (result_hash IS NULL)) OR ((status <> ALL (ARRAY['queued'::text, 'leased'::text])) AND (completed_at IS NOT NULL) AND (result IS NOT NULL) AND (result_hash IS NOT NULL))))$expected_legacy$;
  expected_parked constant text := $expected_parked$CHECK ((((status = ANY (ARRAY['queued'::text, 'leased'::text, 'parked'::text])) AND (completed_at IS NULL) AND (result IS NULL) AND (result_hash IS NULL)) OR ((status <> ALL (ARRAY['queued'::text, 'leased'::text, 'parked'::text])) AND (completed_at IS NOT NULL) AND (result IS NOT NULL) AND (result_hash IS NOT NULL))))$expected_parked$;
BEGIN
  -- Refuse inheritance/partition layouts: this fix is for the verified ordinary table.
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid=target_oid AND relkind='r')
     OR EXISTS (SELECT 1 FROM pg_inherits WHERE inhrelid=target_oid OR inhparent=target_oid) THEN
    RAISE EXCEPTION 'Migration 186 refused: unexpected queue table inheritance or partition layout';
  END IF;

  -- Compare canonical deparse text exactly. Stripping whitespace would also
  -- strip it inside status literals and could accept a different constraint.
  SELECT pg_get_constraintdef(oid),convalidated,contype
    INTO replacement_definition,replacement_validated,replacement_type
    FROM pg_constraint
   WHERE conrelid=target_oid AND conname='browser_worker_queue_park_result_check';
  IF replacement_definition IS NULL OR replacement_type<>'c' OR replacement_validated IS DISTINCT FROM true
     OR replacement_definition <> expected_parked THEN
    RAISE EXCEPTION 'Migration 186 refused: validated parked result constraint is missing or unexpected';
  END IF;

  SELECT pg_get_constraintdef(oid),contype
    INTO legacy_definition,legacy_type
    FROM pg_constraint
   WHERE conrelid=target_oid AND conname='browser_worker_queue_jobs_check1';
  IF legacy_definition IS NULL THEN
    RETURN; -- Idempotent only after the exact validated replacement was verified.
  END IF;
  IF legacy_type<>'c' OR legacy_definition <> expected_legacy THEN
    RAISE EXCEPTION 'Migration 186 refused: legacy result constraint definition is unexpected';
  END IF;

  ALTER TABLE public.browser_worker_queue_jobs
    DROP CONSTRAINT browser_worker_queue_jobs_check1;
END
$migration_186$;
COMMIT;
