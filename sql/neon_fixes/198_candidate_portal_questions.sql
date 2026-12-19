-- Candidate-owned observations, independent of the queue and any approved answers.
-- Never copy an entire result, URL, file, or displayed value into this history.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '90s';
SET LOCAL search_path = public, pg_catalog;

CREATE TABLE IF NOT EXISTS candidate_portal_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  application_id uuid NOT NULL,
  job_id uuid NOT NULL,
  job_title text,
  request_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('queue_missing','queue_review','prepare_missing')),
  ordinal integer NOT NULL CHECK (ordinal BETWEEN 1 AND 80),
  question text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 400),
  detected_at timestamptz NOT NULL,
  choice_report jsonb CHECK (choice_report IS NULL OR jsonb_typeof(choice_report)='object'),
  is_answered boolean NOT NULL DEFAULT false CHECK (NOT is_answered OR source='queue_review'),
  UNIQUE (source,request_id,ordinal)
);
CREATE INDEX IF NOT EXISTS candidate_portal_questions_by_candidate
  ON candidate_portal_questions (candidate_id,detected_at DESC,id DESC);
COMMENT ON TABLE candidate_portal_questions IS
  'Historical portal labels only. Ticket, job and worker request identifiers are snapshots. Only candidate deletion removes this history.';
COMMENT ON COLUMN candidate_portal_questions.is_answered IS
  'A nonempty value was visible at manual Review. This flag does not mean approved or submitted.';

-- Apply to question labels, option labels and titles. Preserve ordinary postal
-- and country code questions. Reject private fields, control characters,
-- contact values and pasted file or secret material even in old results.
CREATE OR REPLACE FUNCTION portal_question_safe_text(t text, max_chars integer) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $safe$
  SELECT CASE WHEN char_length(t) BETWEEN 1 AND max_chars
    AND t !~ '[[:cntrl:]]'
    AND t !~ U&'[\061C\200B-\200F\202A-\202E\2066-\2069\FEFF]'
    AND t !~* '(https?://|www\.|[^[:space:]]@[^[:space:]]|%PDF-|data:|[.](pdf|docx?)\M|-----BEGIN|[[:alnum:]+/]{64,}|<[^>]*>)'
    AND replace(replace(t,'_',' '),'-',' ') !~*
      '(pass[ ]?(word|code|wd)|one[ ]?time|verification[ ]?(code|pin)|security[ ]?(code|pin|question|answer)|authenticat(or|ion)[ ]?code|2fa|captcha|\m(mfa|otp|pin|cvv|cvc|ssn|iban|credentials?|secret|token|bearer|password|passphrase)\M|social security|credit card|card number|bank account|routing number|api[ ]?key|private[ ]?key|access[ ]?token|login[ ]?code|recovery[ ]?code|sms[ ]?code|passport[ ]?(number|id)|[0-9]{3} [0-9]{2} [0-9]{4})'
    THEN nullif(btrim(regexp_replace(t,'[[:space:]]+',' ','g')),'') END
$safe$;

-- A malformed, duplicate or conflicting choice report leaves a plain question.
-- Construct a new object from the allowlisted fields only.
CREATE OR REPLACE FUNCTION portal_question_choices(reports jsonb, label text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = public, pg_catalog AS $choices$
DECLARE
  report jsonb;
  item jsonb;
  option_label text;
  labels text[] := '{}';
  normalized text[] := '{}';
  ambiguous text[] := '{}';
BEGIN
  IF jsonb_typeof(reports)<>'array' THEN RETURN NULL; END IF;
  IF jsonb_array_length(reports)>50 THEN RETURN NULL; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(reports) LOOP
    IF jsonb_typeof(item->'question')='string' AND item->>'question'=label THEN
      IF report IS NOT NULL THEN RETURN NULL; END IF;
      report := item;
    END IF;
  END LOOP;
  IF report IS NULL OR jsonb_typeof(report->'choices') IS DISTINCT FROM 'array'
      OR jsonb_typeof(coalesce(report->'ambiguousChoices','[]'::jsonb))<>'array' THEN RETURN NULL; END IF;
  IF jsonb_array_length(report->'choices') NOT BETWEEN 1 AND 20
      OR jsonb_array_length(report->'ambiguousChoices')>20 THEN RETURN NULL; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(report->'choices') LOOP
    IF jsonb_typeof(item)<>'string' THEN RETURN NULL; END IF;
    option_label := portal_question_safe_text(item #>> '{}',200);
    IF option_label IS NULL OR lower(option_label)=ANY(normalized) THEN RETURN NULL; END IF;
    labels := array_append(labels,option_label);
    normalized := array_append(normalized,lower(option_label));
  END LOOP;
  FOR item IN SELECT value FROM jsonb_array_elements(report->'ambiguousChoices') LOOP
    IF jsonb_typeof(item)<>'string' THEN RETURN NULL; END IF;
    option_label := portal_question_safe_text(item #>> '{}',200);
    IF option_label IS NULL OR NOT option_label=ANY(labels) OR option_label=ANY(ambiguous) THEN RETURN NULL; END IF;
    ambiguous := array_append(ambiguous,option_label);
  END LOOP;
  RETURN jsonb_build_object('question',label,'choices',labels) ||
    CASE WHEN cardinality(ambiguous)>0 THEN jsonb_build_object('ambiguousChoices',ambiguous) ELSE '{}'::jsonb END;
END $choices$;

-- One extractor for backfill and new worker results. Ordinals refer to the
-- original array, including entries filtered out by the privacy checks.
CREATE OR REPLACE FUNCTION portal_question_rows(state text, payload jsonb, legacy boolean)
RETURNS TABLE(source text, ordinal integer, question text, choice_report jsonb, is_answered boolean)
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = public, pg_catalog AS $rows$
DECLARE
  fields jsonb;
  item jsonb;
BEGIN
  IF jsonb_typeof(payload)<>'object' OR (payload ? 'status' AND payload->>'status' IS DISTINCT FROM state) THEN RETURN; END IF;
  IF state='needs_human' AND payload->>'reason' IN
    ('missing_required_answers','missing_verified_contact','linkedin_missing_required_answers','linkedin_missing_verified_contact') THEN
    source := CASE WHEN legacy THEN 'prepare_missing' ELSE 'queue_missing' END;
    fields := payload->'missingQuestions';
  ELSIF NOT legacy AND state='prepared' AND payload->>'reason'='final_review_ready' AND payload->'manualReview'='true'::jsonb THEN
    source := 'queue_review';
    fields := payload->'reviewSnapshot';
  ELSE RETURN;
  END IF;
  IF jsonb_typeof(fields) IS DISTINCT FROM 'array' THEN RETURN; END IF;
  ordinal := 0;
  FOR item IN SELECT value FROM jsonb_array_elements(fields) LIMIT 80 LOOP
    ordinal := ordinal+1;
    IF source='queue_review' THEN
      CONTINUE WHEN jsonb_typeof(item->'label') IS DISTINCT FROM 'string';
      question := portal_question_safe_text(item->>'label',160);
      choice_report := NULL;
      is_answered := coalesce(jsonb_typeof(item->'displayedValue')='string' AND
        (item->>'displayedValue') ~ '[^[:space:]]', false);
    ELSE
      EXIT WHEN ordinal>50;
      CONTINUE WHEN jsonb_typeof(item)<>'string';
      question := portal_question_safe_text(item #>> '{}',400);
      choice_report := portal_question_choices(payload->'missingQuestionChoices',question);
      is_answered := false;
    END IF;
    IF question IS NOT NULL THEN RETURN NEXT; END IF;
  END LOOP;
END $rows$;

CREATE OR REPLACE FUNCTION capture_candidate_portal_questions() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $capture$
DECLARE
  candidate uuid;
  application uuid;
  job uuid;
  legacy boolean := TG_TABLE_NAME='browser_worker_prepare_runs';
BEGIN
  IF legacy THEN
    SELECT e.candidate_id,e.application_id,e.job_id INTO candidate,application,job
      FROM browser_worker_prepare_enrollments e WHERE e.id=NEW.enrollment_id;
  ELSE
    candidate := NEW.candidate_id;
    application := NEW.application_id;
    job := NEW.job_id;
  END IF;
  INSERT INTO candidate_portal_questions
    (candidate_id,application_id,job_id,job_title,request_id,detected_at,source,ordinal,question,choice_report,is_answered)
  SELECT candidate,application,job,portal_question_safe_text(j.title,300),NEW.id,NEW.completed_at,
    f.source,f.ordinal,f.question,f.choice_report,f.is_answered
  FROM portal_question_rows(NEW.status,NEW.result,legacy) f
  JOIN jobs j ON j.id=job
  WHERE candidate IS NOT NULL AND application IS NOT NULL
  ON CONFLICT (source,request_id,ordinal) DO NOTHING;
  RETURN NEW;
END $capture$;

DROP TRIGGER IF EXISTS queue_portal_question_capture ON browser_worker_queue_jobs;
CREATE TRIGGER queue_portal_question_capture
  AFTER INSERT OR UPDATE OF status,result,completed_at ON browser_worker_queue_jobs
  FOR EACH ROW WHEN (NEW.completed_at IS NOT NULL AND NEW.result IS NOT NULL AND NEW.status IN ('needs_human','prepared'))
  EXECUTE FUNCTION capture_candidate_portal_questions();

INSERT INTO candidate_portal_questions
  (candidate_id,application_id,job_id,job_title,request_id,detected_at,source,ordinal,question,choice_report,is_answered)
SELECT q.candidate_id,q.application_id,q.job_id,portal_question_safe_text(j.title,300),q.id,q.completed_at,
  f.source,f.ordinal,f.question,f.choice_report,f.is_answered
FROM browser_worker_queue_jobs q JOIN jobs j ON j.id=q.job_id
CROSS JOIN LATERAL portal_question_rows(q.status,q.result,false) f
WHERE q.status IN ('needs_human','prepared') AND q.completed_at IS NOT NULL
ON CONFLICT (source,request_id,ordinal) DO NOTHING;

DO $legacy$
BEGIN
  IF to_regclass('public.browser_worker_prepare_runs') IS NOT NULL AND
     to_regclass('public.browser_worker_prepare_enrollments') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS prepare_portal_question_capture ON browser_worker_prepare_runs;
    CREATE TRIGGER prepare_portal_question_capture
      AFTER INSERT OR UPDATE OF status,result,completed_at ON browser_worker_prepare_runs
      FOR EACH ROW WHEN (NEW.completed_at IS NOT NULL AND NEW.result IS NOT NULL AND NEW.status='needs_human')
      EXECUTE FUNCTION capture_candidate_portal_questions();
    INSERT INTO candidate_portal_questions
      (candidate_id,application_id,job_id,job_title,request_id,detected_at,source,ordinal,question,choice_report,is_answered)
    SELECT e.candidate_id,e.application_id,e.job_id,portal_question_safe_text(j.title,300),r.id,r.completed_at,
      f.source,f.ordinal,f.question,f.choice_report,f.is_answered
    FROM browser_worker_prepare_runs r JOIN browser_worker_prepare_enrollments e ON e.id=r.enrollment_id
    JOIN jobs j ON j.id=e.job_id CROSS JOIN LATERAL portal_question_rows(r.status,r.result,true) f
    WHERE r.status='needs_human' AND r.completed_at IS NOT NULL
    ON CONFLICT (source,request_id,ordinal) DO NOTHING;
  END IF;
END $legacy$;
COMMIT;
