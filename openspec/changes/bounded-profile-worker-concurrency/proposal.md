# Change: Bounded concurrent candidate profiles

## Why

The owner needs one registered lab PC to prepare multiple candidates concurrently while keeping each candidate's browser profile isolated.

## What Changes

- Store an AI Apply concurrency limit per registered worker, defaulting to 1 for existing registrations; accept worker updates from 1 through 5.
- Permit AI Apply claims only below the worker's configured live-lease limit and never lease two active AI Apply jobs for the same candidate profile.
- Serialize each worker's capacity check and claim under a worker-row lock with a fresh statement snapshot.
- Preserve one active lease per worker for non-AI lanes and prevent non-AI work from overlapping AI Apply work.
- Keep existing automation controls, enrollment, queue eligibility and AE final Apply/Submit workflow unchanged.

## Impact

- Migration `200_worker_ai_apply_concurrency.sql`, v3 worker claim/availability request validation, worker queue service and disposable-Postgres integration coverage.
- Worker-side default is 2; TalentOS keeps existing worker rows at 1 until a current worker explicitly reports its configured limit.
- Deploy migration and TalentOS API before installing a worker that advertises concurrency greater than 1.
