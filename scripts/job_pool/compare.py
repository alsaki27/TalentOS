"""Compare trial matches with what today's title list and keep-or-drop step keep.

    python -m scripts.job_pool.compare --pool /tmp/pool --matches /tmp/matches/matches.jsonl

"Old keeps" is the title list, senior filter and US limit of openjobdata_ingest.py.
The later keep-or-drop step drops more, so the old figures here are a ceiling.
"""

from __future__ import annotations

import argparse
import collections
import json
import sys
from pathlib import Path

from .pool import read_pool

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from openjobdata_ingest import is_senior_title, matches_role  # noqa: E402


def old_keeps(title: str, country: str) -> bool:
    return country == "US" and matches_role(title) and not is_senior_title(title)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--pool", type=Path, required=True)
    parser.add_argument("--matches", type=Path, required=True)
    parser.add_argument("--sample", type=int, default=20)
    args = parser.parse_args()
    frame = read_pool(args.pool)
    old = {r.posting_id for r in frame.itertuples(index=False) if old_keeps(r.title, r.country)}
    totals = collections.defaultdict(lambda: collections.Counter())
    matched = set()
    for line in args.matches.read_text(encoding="utf-8").splitlines():
        item = json.loads(line)
        matched.add(item["posting_id"])
        row = totals[item["profile_id"]]
        row[item["verdict"]] += 1
        row[f"{item['verdict']}_old"] += item["posting_id"] in old
    print(f"Pool: {len(frame):,}. Old title list keeps: {len(old):,}.")
    print("profile | match | of which old keeps | review | of which old keeps")
    for name, row in sorted(totals.items()):
        print(f"{name} | {row['match']} | {row['match_old']} | {row['review']} | {row['review_old']}")
    missed = frame[frame.posting_id.isin(old - matched)]
    print(f"Old keeps that no profile matched: {len(missed):,}. A sample to check by hand:")
    for row in missed.sample(min(args.sample, len(missed)), random_state=0).itertuples():
        print(f"  {row.title} | {row.apply_url}")


if __name__ == "__main__":
    main()
