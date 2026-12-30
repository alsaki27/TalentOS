-- Dedicated D1 only. No applicant data or raw tokens.
CREATE TABLE IF NOT EXISTS desk_grant (
  digest TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  resource TEXT NOT NULL,
  client TEXT NOT NULL,
  challenge TEXT,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS desk_expiry ON desk_grant(expires);
