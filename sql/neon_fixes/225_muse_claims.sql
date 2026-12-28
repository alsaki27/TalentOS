-- One Muse worker holds a ticket in the Muse queue at a time. Safe to rerun.
CREATE TABLE IF NOT EXISTS muse_claims (
  application_id uuid PRIMARY KEY REFERENCES applications(id) ON DELETE CASCADE,
  muse_number smallint NOT NULL CHECK (muse_number BETWEEN 1 AND 3),
  claimed_by uuid,
  claimed_at timestamptz NOT NULL DEFAULT now()
);
