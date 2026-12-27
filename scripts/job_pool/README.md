# Job pool

A second way to find jobs, for every field the team places people in. It runs
beside the older title-list ingests.

## Daily inflow

`inflow.py` (workflow `job-pool-ingest.yml`, 06:30, 14:30 and 22:30 UTC) reads the boards of
employers that have had applications (Greenhouse, Lever, Ashby, Workday), adds
the latest OpenJobData changes for everyone else, and posts field matches to
Job CEO with `raw.source = "job_pool"`. Job CEO keeps them without the QA
Bouncer, which only knows the OSP/fiber/GIS/CAD fields.

It matches only the fields of candidates being placed now (from
`/api/job-ceo/active-fields`), sends at most 1,000 a run, at most 5 per employer, shared between fields. It
never sends very large employers, SmartRecruiters postings or internships.

- Off: set the repository variable `JOB_POOL_INFLOW` to `off`.
- Size: repository variable `JOB_POOL_LIMIT`.
- Preview: run the workflow with `dry_run` set to `true`.

## Trying a matching rule

These write local files only.

1. `pool.py` loads US and Canada postings from the full feed, with employer, city,
   state and description, and drops closed ones. Nothing is judged or blacklisted.
   `--active` seeds it with every open posting (about 5 GB).
2. `match.py` matches the pool against one profile per base resume. Uncertain
   postings go to "review". Rejections are counted and sampled.
3. `compare.py` shows what the new matching and today's title list each find that
   the other does not.

```bash
pip install -r scripts/requirements-openjobdata.txt
python -m scripts.job_pool.pool --runs 2 --out /tmp/pool
python -m scripts.job_pool.match --pool /tmp/pool --profiles scripts/job_pool/fields.json --out /tmp/matches
python -m scripts.job_pool.compare --pool /tmp/pool --matches /tmp/matches/matches.jsonl
python -m unittest scripts.job_pool.test_job_pool scripts.job_pool.test_inflow
```

`fields.json` is made up by job family. Real profiles come from approved
resumes and must stay out of this public repository.

Not built yet: matching by meaning, the AI reading of survivors, per-resume profiles.
