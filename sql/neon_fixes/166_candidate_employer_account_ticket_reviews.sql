-- Staff-attested, ticket-scoped account access. Extension observations alone never verify access.
BEGIN;

CREATE TABLE IF NOT EXISTS candidate_employer_account_ticket_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  portal_key text NOT NULL CHECK (length(portal_key) BETWEEN 1 AND 512),
  portal_origin text NOT NULL CHECK (portal_origin ~ '^https://[^/?#]+$'),
  review_state text NOT NULL CHECK (review_state IN (
    'access_verified','challenge_required','challenge_cleared',
    'recovery_requested','recovery_completed','access_unverified'
  )),
  source_observation_id uuid NOT NULL REFERENCES candidate_employer_account_events(id),
  proof_id uuid REFERENCES application_proofs(id),
  reviewed_by uuid NOT NULL REFERENCES profiles(user_id),
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  idempotency_key uuid NOT NULL,
  CHECK ((review_state IN ('access_verified','challenge_cleared','recovery_completed')) = (proof_id IS NOT NULL)),
  UNIQUE (application_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS candidate_employer_account_ticket_reviews_latest_idx
  ON candidate_employer_account_ticket_reviews (application_id, portal_key, reviewed_at DESC, id DESC);

COMMENT ON TABLE candidate_employer_account_ticket_reviews IS
  'Immutable staff review of employer account access for one A# ticket and portal. A page observation is only a source; verified states require a same-ticket proof. No passwords, OTPs, or recovery links.';

COMMIT;
