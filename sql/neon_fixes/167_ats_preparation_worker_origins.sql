-- Preparation-capable ATS origins are separate from origins authorized for
-- browser submission. This column does not grant any final-action capability.
ALTER TABLE browser_worker_queue_workers
  ADD COLUMN IF NOT EXISTS ats_preparation_origins text[] NOT NULL DEFAULT '{}';
