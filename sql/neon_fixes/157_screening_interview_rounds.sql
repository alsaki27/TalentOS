BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE interview_schedules
  ADD COLUMN IF NOT EXISTS round_type text NOT NULL DEFAULT 'interview'
    CHECK (round_type IN ('screening', 'interview')),
  ALTER COLUMN time_zone DROP NOT NULL;

-- Keep legacy writers compatible while giving screening its own editable round.
CREATE OR REPLACE FUNCTION normalize_screening_interview_round()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('replied', 'screening')
     OR (NEW.application_stage = 'screening' AND NEW.status NOT IN ('interview', 'offer', 'rejected', 'withdrawn')) THEN
    INSERT INTO interview_schedules (
      application_id, round_number, round_name, round_type, status,
      scheduled_at, time_zone, duration_minutes, interview_format, notes, created_by
    )
    SELECT NEW.id, COALESCE(MAX(s.round_number), 0) + 1,
      'Screening Round', 'screening', 'planned',
      NULL, NULL, NULL, NULL, NULLIF(BTRIM(NEW.notes), ''), 'TalentOS screening conversion'
    FROM interview_schedules s WHERE s.application_id = NEW.id
    HAVING NOT EXISTS (
      SELECT 1 FROM interview_schedules x WHERE x.application_id = NEW.id AND x.round_type = 'screening'
    );

    UPDATE applications SET status = 'interview', application_stage = 'interview', updated_at = now()
    WHERE id = NEW.id;
    INSERT INTO application_events (application_id, from_status, to_status, note)
    VALUES (NEW.id, NEW.status, 'interview', 'Screening is tracked as an interview round.');
    INSERT INTO application_stage_history (application_id, from_stage, to_stage, reason, source)
    VALUES (NEW.id, NEW.application_stage, 'interview', 'Screening is tracked as an interview round.', 'migration');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS application_screening_interview_round ON applications;
CREATE TRIGGER application_screening_interview_round
AFTER INSERT OR UPDATE OF status, application_stage ON applications
FOR EACH ROW EXECUTE FUNCTION normalize_screening_interview_round();

-- Preserve existing rounds and recordings. Add only a missing screening round.
UPDATE applications SET status = status
WHERE status IN ('replied', 'screening')
   OR (application_stage = 'screening' AND status NOT IN ('interview', 'offer', 'rejected', 'withdrawn'));
COMMIT;
