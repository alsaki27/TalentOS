# Job pool trial

A trial of a new way to find jobs. It runs beside the current pipeline and writes
nothing to TalentOS: it only reads the public OpenJobData feed and writes local files.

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
python -m scripts.job_pool.match --pool /tmp/pool --profiles scripts/job_pool/profiles.example.json --out /tmp/matches
python -m scripts.job_pool.compare --pool /tmp/pool --matches /tmp/matches/matches.jsonl
python -m unittest scripts.job_pool.test_job_pool
```

`profiles.example.json` is made up by job family. Real profiles come from approved
resumes and must stay out of this public repository.

Not built yet: matching by meaning, the AI reading of survivors, employer
endpoints, and anything that writes to TalentOS.
