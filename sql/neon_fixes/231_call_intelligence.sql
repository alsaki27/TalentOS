-- Call Intelligence: candidate call records, transcripts, minutes and action items.
-- Additive and safe to rerun. Nothing existing is changed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS call_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_key text NOT NULL UNIQUE,
  title text NOT NULL,
  started_at timestamptz,
  duration_ms bigint NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
  -- Only 'candidate' calls can ever be shown to anyone but an admin.
  kind text NOT NULL DEFAULT 'unknown' CHECK (kind IN ('candidate','internal','unknown')),
  match_state text NOT NULL DEFAULT 'unmatched' CHECK (match_state IN ('unmatched','proposed','confirmed')),
  candidate_id uuid REFERENCES candidates(id) ON DELETE SET NULL,
  proposed_candidate_id uuid REFERENCES candidates(id) ON DELETE SET NULL,
  match_reason text,
  reviewed_by uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  processing_state text NOT NULL DEFAULT 'receiving'
    CHECK (processing_state IN ('receiving','queued','processing','ready','failed')),
  processing_error text,
  attempts integer NOT NULL DEFAULT 0,
  lease_until timestamptz,
  expected_chunks integer NOT NULL DEFAULT 0,
  chunk_sha256 jsonb NOT NULL DEFAULT '[]'::jsonb,
  received_chunks jsonb NOT NULL DEFAULT '[]'::jsonb,
  attendees jsonb NOT NULL DEFAULT '[]'::jsonb,
  audio_object_key text,
  audio_content_type text,
  audio_bytes bigint,
  audio_sha256 text,
  sharepoint_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS call_records_candidate_idx ON call_records(candidate_id, started_at DESC);
CREATE INDEX IF NOT EXISTS call_records_queue_idx ON call_records(processing_state, lease_until);

CREATE TABLE IF NOT EXISTS call_segments (
  call_id uuid NOT NULL REFERENCES call_records(id) ON DELETE CASCADE,
  segment_id text NOT NULL,
  start_ms bigint NOT NULL,
  end_ms bigint NOT NULL,
  speaker text NOT NULL DEFAULT 'Speaker',
  language text NOT NULL DEFAULT 'unknown' CHECK (language IN ('en','bn','mixed','unknown')),
  hypotheses jsonb NOT NULL DEFAULT '[]'::jsonb,
  final_text text,
  english_text text,
  needs_review boolean NOT NULL DEFAULT false,
  PRIMARY KEY (call_id, segment_id)
);

CREATE TABLE IF NOT EXISTS call_minutes (
  call_id uuid PRIMARY KEY REFERENCES call_records(id) ON DELETE CASCADE,
  overview text NOT NULL DEFAULT '',
  points jsonb NOT NULL DEFAULT '[]'::jsonb,
  decisions jsonb NOT NULL DEFAULT '[]'::jsonb,
  open_questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  model text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS call_action_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid NOT NULL REFERENCES call_records(id) ON DELETE CASCADE,
  position integer NOT NULL,
  description text NOT NULL,
  owner_text text,
  due_text text,
  segment_id text,
  state text NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed','approved','dismissed')),
  decided_by uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  decided_at timestamptz,
  UNIQUE (call_id, position)
);

CREATE TABLE IF NOT EXISTS call_emails (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid NOT NULL REFERENCES call_records(id) ON DELETE CASCADE,
  recipient text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','sending','sent','failed','cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  error text,
  lease_until timestamptz,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (call_id, recipient)
);

ALTER TABLE call_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_minutes ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_action_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_emails ENABLE ROW LEVEL SECURITY;

-- Staff can ask for a recording they may not open. An approval lets that one person open that one call.
CREATE TABLE IF NOT EXISTS call_access_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid NOT NULL REFERENCES call_records(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','denied','revoked')),
  note text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES profiles(user_id) ON DELETE SET NULL,
  decided_at timestamptz,
  emailed_at timestamptz,
  UNIQUE (call_id, user_id)
);
ALTER TABLE call_access_requests ENABLE ROW LEVEL SECURITY;
COMMIT;
