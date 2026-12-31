-- Call categories and the end-of-day list for admins. Additive and safe to rerun. Apply after 232.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Set by an admin, for a call that is not a candidate call. Such a call also has kind = 'internal',
-- so who may open it follows the one rule in src/lib/calls/access.ts: admins, and approved requests.
ALTER TABLE call_records ADD COLUMN IF NOT EXISTS category text
  CHECK (category IN ('exec','internal','outreach','consultation','hiring'));
-- Only a suggestion. NULL until processing has looked.
ALTER TABLE call_records ADD COLUMN IF NOT EXISTS proposed_category text
  CHECK (proposed_category IN ('candidate','exec','internal','outreach','consultation','hiring','unsure'));
-- Which minutes prompt wrote the minutes.
ALTER TABLE call_minutes ADD COLUMN IF NOT EXISTS style text NOT NULL DEFAULT 'team'
  CHECK (style IN ('team','consultation'));

-- One row per admin and day, so that the list is never sent twice.
CREATE TABLE IF NOT EXISTS call_digests (
  day date NOT NULL,
  recipient text NOT NULL,
  state text NOT NULL DEFAULT 'sending' CHECK (state IN ('sending','sent','retry','failed')),
  attempts integer NOT NULL DEFAULT 1,
  error text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, recipient)
);
ALTER TABLE call_digests ENABLE ROW LEVEL SECURITY;
COMMIT;
