"""Daily inflow: postings that fit a field, sent to Job CEO.

Works like the Actalent ingest, for many employers:

1. ask TalentOS which employers have had applications,
2. read those employers' own job boards where they are Greenhouse, Lever,
   Ashby or Workday,
3. add the latest OpenJobData changes for every other employer,
4. keep what fits a field in fields.json, skip what was sent before, and post
   at most --limit postings to /api/job-ceo/ingest.

Very large employers and SmartRecruiters postings are never sent. Logs carry
counts only, because this runs in a public repository.

    python -m scripts.job_pool.inflow --dry-run
"""

from __future__ import annotations

import argparse
import collections
import itertools
import os
import re
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import requests

from . import boards, pool
from .match import Profile, load_profiles, required_years, run_parallel

SOURCE = "job_pool"
FIELDS = Path(__file__).with_name("fields.json")
PER_COMPANY = 5
MAX_AGE_DAYS = boards.MAX_AGE_DAYS
# Boards not reached in this time come from the feed instead.
BOARD_MINUTES = 30
# Workday rate limits hard, so only the most applied-to boards fit; ten minutes
# gets those, and the feed carries the other Workday employers.
WORKDAY_MINUTES = 10
# Not roles anyone in the cohort is applying to; "(m/f/d)" marks a job in Germany.
_NOT_FOR_US = re.compile(r"\b(intern|internship|co-?op|student|faculty|adjunct|instructor|professor)\b|\(\s*[mwfdx](\s*/\s*[mwfdx]){2}\s*\)", re.IGNORECASE)
_SUFFIXES = re.compile(r"\b(inc|llc|ltd|corp|corporation|co|company|limited|plc|group|holdings|the)\b")


# Too big to apply to whatever size the dataset gives them (the team's calls).
_TOO_BIG_NAMES = {"spacex", "space exploration technologies", "nidec", "schneider electric", "lg",
                  "lg electronics", "evolution"}


def company_key(name) -> str:
    if not isinstance(name, str):
        return ""
    cleaned = re.sub(r"[^a-z0-9 ]", " ", name.lower().replace("&", " and "))
    return " ".join(_SUFFIXES.sub(" ", cleaned).split())


def too_large(size) -> bool:
    return str(size or "").replace(",", "").startswith("10001")


def pick_boards(companies: list[dict], applied: dict[str, int]) -> list[dict]:
    """The boards we can read directly, most applied-to employers first."""
    chosen = {}
    for company in companies:
        key = company_key(company.get("name"))
        if (key in applied and company.get("ats") in boards.ATS and company.get("slug")
                and key not in _TOO_BIG_NAMES and not too_large(company.get("size"))):
            chosen.setdefault((company["ats"], company["slug"]), {**company, "applications": applied[key]})
    return sorted(chosen.values(), key=lambda b: -b["applications"])


def fresh(posting: dict, now: datetime, days: int = MAX_AGE_DAYS) -> bool:
    """Undated postings count as fresh; the sent-before check stops repeats."""
    try:
        posted = datetime.fromisoformat(str(posting.get("posted_at")).replace("Z", "+00:00"))
    except ValueError:
        return True
    if posted.tzinfo is None:
        posted = posted.replace(tzinfo=timezone.utc)
    return posted >= now - timedelta(days=days)


_JUNIOR = re.compile(r"\b(junior|jr\.?|entry[- ]level|associate|assistant|trainee|graduate|technician|i)\b(?![-&])", re.I)


def select(matches: list[dict], postings: dict[str, dict], seen: set[str], applied: dict[str, int],
           blocked: set[str], limit: int, now: datetime) -> list[tuple[dict, dict]]:
    """(posting, match) pairs to send, best first, spread over employers and fields."""
    best: dict[str, dict] = {}
    for match in matches:
        # Skills without a fitting title are too often another job altogether.
        if not match["reason"].startswith(("title", "general title")):
            continue
        current = best.get(match["posting_id"])
        if current is None or (current["verdict"] != "match" and match["verdict"] == "match"):
            best[match["posting_id"]] = match

    def rank(match: dict):
        posting = postings[match["posting_id"]]
        years = required_years(posting.get("description") or "")
        # Experience is the commonest thing that stops a match, so junior first.
        junior = bool(_JUNIOR.search(posting.get("title") or "")) or bool(years and years[0] <= 2)
        return (match["verdict"] == "match", junior, company_key(posting.get("company")) in applied,
                not match["reason"].startswith("general"), str(posting.get("posted_at") or ""))

    by_field: dict[str, collections.deque] = collections.defaultdict(collections.deque)
    for match in sorted(best.values(), key=rank, reverse=True):
        by_field[match["profile_id"]].append(match)

    chosen, per_company, repeats = [], collections.Counter(), set()
    queues = list(by_field.values())
    # One from each field in turn, so a big field cannot use up the whole limit.
    while queues and len(chosen) < limit:
        for queue in list(queues):
            if not queue:
                queues.remove(queue)
                continue
            match = queue.popleft()
            posting = postings[match["posting_id"]]
            key = company_key(posting.get("company"))
            repeat = (key, posting["title"].lower(), posting.get("region"))
            url = posting.get("apply_url") or ""
            if (not key or not url or key in _TOO_BIG_NAMES or _NOT_FOR_US.search(posting["title"]) or "smartrecruiters" in url.lower() or posting["company_id"] in blocked
                    or posting["posting_id"].lower() in seen or repeat in repeats
                    or per_company[key] >= PER_COMPANY or not fresh(posting, now)):
                continue
            repeats.add(repeat)
            per_company[key] += 1
            chosen.append((posting, match))
            if len(chosen) >= limit:
                break
    return chosen


def placed_fields(profiles: list[Profile], active: dict) -> list[Profile]:
    """Only the fields of candidates being placed now; all of them if that is unknown."""
    wanted = {f.get("field") for f in active.get("fields") or []}
    return [p for p in profiles if p.id in wanted] or profiles


def payload(posting: dict, match: dict) -> dict:
    place = ", ".join(p for p in (posting.get("city"), pool.region_code(posting.get("region") or "")) if p)
    if not place:
        place = posting.get("location_text") or posting.get("country") or ""
    if posting.get("remote"):
        place = f"Remote, {place}" if place else "Remote"
    description = (posting.get("description") or "")[:20000]
    return {
        "title": posting["title"], "company": posting["company"], "location": place,
        "source_url": posting["apply_url"], "external_job_id": posting["posting_id"],
        "description_text": description or None, "snippet": description[:300],
        "raw": {"source": SOURCE, "prematched": True, "match_reason": match["reason"],
                "field": match["profile_id"], "apply_url": posting["apply_url"],
                "posted_at": posting.get("posted_at") or None},
    }


def read_boards(chosen: list[dict], profiles: list[Profile], seen: set[str] = frozenset(),
                minutes: float = BOARD_MINUTES) -> tuple[list[dict], set[str], collections.Counter]:
    """(postings, names of employers read, failures by board system and reason)."""
    def wanted(title: str) -> bool:
        return any(p.title_hit(title) for p in profiles)

    started = time.monotonic()

    def one(board: dict):
        limit = min(minutes, WORKDAY_MINUTES) if board["ats"] == "workday" else minutes
        if time.monotonic() > started + limit * 60:  # most applied-to employers went first
            return board, None, "not reached in time"
        try:
            extra = {"seen": frozenset(seen)} if board["ats"] == "workday" else {}
            return board, boards.FETCHERS[board["ats"]](board, wanted, **extra), ""
        except Exception as exc:  # one broken board must not stop the rest
            status = getattr(getattr(exc, "response", None), "status_code", "")
            return board, None, f"{board['ats']} {type(exc).__name__} {status}".strip()

    rows, read, failed = [], set(), collections.Counter()
    # Workday is slow and rate limited, so it gets its own threads: waiting on it
    # must not keep the other boards from being read.
    slow = [b for b in chosen if b["ats"] == "workday"]
    quick = [b for b in chosen if b["ats"] != "workday"]
    with ThreadPoolExecutor(2) as workday_threads, ThreadPoolExecutor(8) as threads:
        results = [workday_threads.map(one, slow), threads.map(one, quick)]
        for board, found, reason in itertools.chain.from_iterable(results):
            if found is None:
                failed[reason] += 1
            else:
                rows.extend(found)
                read.add(company_key(board["name"]))
    return rows, read, failed


def _api(base_url: str, secret: str, path: str) -> dict:
    response = requests.get(f"{base_url}{path}", headers={"Authorization": f"Bearer {secret}"}, timeout=60)
    response.raise_for_status()
    return response.json()


def load_companies(fs, manifest: dict) -> list[dict]:
    columns = ["id", "name", "ats", "slug", "career_url", "size"]
    rows = []
    for path in manifest["companies"]:
        rows.extend(pool._fetch_frame(fs, f"{pool.DATASET}/{path}", columns).to_dict("records"))
    return rows


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dry-run", action="store_true", help="count, but send nothing")
    parser.add_argument("--limit", type=int, default=1000)
    parser.add_argument("--runs", type=int, default=2, help="latest OpenJobData change runs to read")
    parser.add_argument("--pool", type=Path, help="keep the downloaded pool here")
    args = parser.parse_args()

    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from agency_sources_common import fetch_seen_external_ids, post_jobs_in_batches, resolve_base_url

    base_url = resolve_base_url().rstrip("/")
    secret = os.environ.get("INGEST_SECRET", "")
    if not secret and not args.dry_run:
        print("::error::INGEST_SECRET is not set")
        return 1

    applied: dict[str, int] = collections.Counter()
    seen: set[str] = set()
    if secret:
        try:
            for row in _api(base_url, secret, "/api/job-ceo/target-companies")["companies"]:
                applied[company_key(row["company"])] += int(row["applications"])
        except (requests.RequestException, KeyError, ValueError) as exc:
            status = getattr(getattr(exc, "response", None), "status_code", "")
            print(f"::warning::Could not load employers with applications ({type(exc).__name__} {status}); "
                  "reading OpenJobData only")
        seen = fetch_seen_external_ids(base_url, secret, SOURCE)
    applied.pop("", None)

    folder = args.pool or Path(tempfile.mkdtemp(prefix="job-pool-"))
    pool.load(folder, args.runs, active=False)
    fs = pool._filesystem()
    companies = load_companies(fs, pool._manifest(fs))
    blocked = {str(c["id"]) for c in companies if too_large(c.get("size")) or c.get("ats") == "smartrecruiters"}

    profiles = load_profiles(FIELDS)
    if secret:
        try:
            profiles = placed_fields(profiles, _api(base_url, secret, "/api/job-ceo/active-fields"))
        except (requests.RequestException, KeyError, ValueError) as exc:
            status = getattr(getattr(exc, "response", None), "status_code", "")
            print(f"::warning::Could not load active candidates' fields ({type(exc).__name__} {status}); "
                  "matching every field")
    # The team skips clearance and citizens-only jobs.
    for profile in profiles:
        profile.citizen = False
    print(f"Fields matched: {len(profiles)}")
    direct_boards = pick_boards(companies, applied)
    direct, read, failed = read_boards(direct_boards, profiles, seen)
    print(f"Employers with applications: {len(applied):,}. Own boards: {len(direct_boards):,} tried, "
          f"{len(read):,} employers read, {len(direct):,} postings. Failed: {dict(failed)}")

    # An employer read from its own board is not taken from the feed as well.
    rows = [r for r in pool.read_pool(folder).to_dict("records") if company_key(r.get("company")) not in read]
    rows.extend(direct)
    matches, _ = run_parallel(rows, profiles)
    by_id = {r["posting_id"]: r for r in rows}
    chosen = select(matches, by_id, seen, applied, blocked, args.limit, datetime.now(timezone.utc))
    jobs = [payload(posting, match) for posting, match in chosen]

    fields = collections.Counter(m["profile_id"] for _, m in chosen)
    print(f"Pool: {len(rows):,} postings, {len(matches):,} field matches. Sending {len(jobs)} "
          f"({sum(1 for p, _ in chosen if p.get('direct'))} from own boards). By field: {dict(fields)}")
    if args.dry_run or not jobs:
        return 0
    result = post_jobs_in_batches(jobs, base_url=base_url, ingest_secret=secret, dry_run=False)
    print(f"Staged {result['staged']}, already known {result['skipped']}, "
          f"failed batches {len(result['failed_batches'])}")
    return 1 if result["failed_batches"] else 0


if __name__ == "__main__":
    sys.exit(main())
