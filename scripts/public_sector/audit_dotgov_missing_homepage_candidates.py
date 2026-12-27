#!/usr/bin/env python3
"""Review robots policies for .gov leads matched to Census units without homepages.

This is an access-policy audit only. It requests robots.txt, never a homepage,
career page, board, feed, or job record. A matching domain is still a candidate
and does not establish a legal employer or career-source relationship.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import time
import urllib.error
import urllib.request
import urllib.robotparser
from datetime import date, datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DEFAULT_CROSSWALK = DATA / "public_sector_dotgov_census_crosswalk_candidates.csv"
DEFAULT_QUEUE = DATA / "public_employer_discovery_queue_2026.csv"
USER_AGENT = "TalentOSPublicSectorInventory/1.0 (source discovery; contact: public data project)"
MIN_INTERVAL_SECONDS = 1.1
PATHS_TO_CHECK = {
    "homepage": "/",
    "careers": "/careers",
    "jobs": "/jobs",
    "employment": "/employment",
    "human_resources": "/human-resources",
}


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(newline="", encoding="utf-8-sig") as stream:
        return list(csv.DictReader(stream))


def fetch_robots(domain: str) -> dict[str, object]:
    robots_url = f"https://{domain}/robots.txt"
    request = urllib.request.Request(
        robots_url,
        headers={"User-Agent": USER_AGENT, "Accept": "text/plain"},
    )
    result: dict[str, object] = {
        "robots_url": robots_url,
        "http_status": None,
        "final_url": "",
        "body_sha256": "",
        "body_bytes": 0,
        "crawl_delay_seconds": None,
        "path_access": {},
        "error": "",
    }
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            body = response.read()
            result.update(
                http_status=response.status,
                final_url=response.geturl(),
                body_sha256=hashlib.sha256(body).hexdigest(),
                body_bytes=len(body),
            )
        parser = urllib.robotparser.RobotFileParser()
        parser.set_url(robots_url)
        parser.parse(body.decode("utf-8", "replace").splitlines())
        result["crawl_delay_seconds"] = parser.crawl_delay(USER_AGENT)
        result["path_access"] = {
            label: parser.can_fetch(USER_AGENT, f"https://{domain}{path}")
            for label, path in PATHS_TO_CHECK.items()
        }
    except urllib.error.HTTPError as exc:
        result.update(http_status=exc.code, final_url=exc.geturl())
        result["error"] = f"HTTP {exc.code}; rules not inferred"
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        result["error"] = f"request_error:{type(exc).__name__}"
    return result


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--crosswalk", type=Path, default=DEFAULT_CROSSWALK)
    parser.add_argument("--queue", type=Path, default=DEFAULT_QUEUE)
    parser.add_argument(
        "--output",
        type=Path,
        default=DATA / "source-snapshots" / f"dotgov_missing_homepage_robots_{date.today().isoformat()}.json",
    )
    parser.add_argument("--minimum-interval", type=float, default=MIN_INTERVAL_SECONDS)
    args = parser.parse_args()
    if args.minimum_interval < 1.0:
        parser.error("minimum interval must be at least 1 second")

    queue = {row["discovery_entity_id"]: row for row in read_csv(args.queue)}
    candidates = read_csv(args.crosswalk)
    leads: dict[str, dict[str, object]] = {}
    for row in candidates:
        if row["domain_type"].casefold() != "county":
            continue
        unit = queue.get(row["inventory_record_id"])
        if not unit or unit.get("official_homepage_candidate", "").strip():
            continue
        key = row["domain_name"].strip().lower().rstrip(".")
        leads.setdefault(
            key,
            {
                "domain_name": key,
                "domain_registry_organization": row["organization_name"],
                "domain_registry_type": row["domain_type"],
                "domain_city": row["domain_city"],
                "domain_state": row["domain_state"],
                "source_url": row["domain_source_url"],
                "census_candidates": [],
            },
        )
        lead = leads[key]
        lead["census_candidates"].append(
            {
                "inventory_record_id": row["inventory_record_id"],
                "inventory_entity_name": row["inventory_entity_name"],
                "inventory_source_category": row["inventory_source_category"],
                "inventory_parent_name": row["inventory_parent_name"],
                "state": unit["state"],
                "candidate_class_alignment": row["candidate_class_alignment"],
                "registrant_city_matches_inventory_city": row["registrant_city_matches_inventory_city"],
                "domain_candidate_count_for_inventory_record": row["domain_candidate_count_for_inventory_record"],
                "same_name_state_candidate_count_for_domain": row["same_name_state_candidate_count_for_domain"],
                "crosswalk_review_status": row["review_status"],
            }
        )

    results = []
    for index, lead in enumerate(sorted(leads.values(), key=lambda item: str(item["domain_name"]))):
        domain = str(lead["domain_name"])
        robots = fetch_robots(domain)
        row = dict(lead)
        row["robots_review"] = robots
        row["homepage_permission_inferred"] = False
        row["homepage_or_career_page_fetched"] = False
        row["terms_reviewed"] = False
        row["job_payload_fetched"] = False
        row["automation_authorized"] = False
        results.append(row)
        if index + 1 < len(leads):
            time.sleep(args.minimum_interval)

    report = {
        "generated_at_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "source_frame": "CISA .gov registry county-type domain crosswalk candidates matched to 2026 Census Government Units Listing records without a homepage candidate",
        "candidate_domains": len(results),
        "census_candidate_rows": sum(len(row["census_candidates"]) for row in results),
        "distinct_census_records": len({candidate["inventory_record_id"] for row in results for candidate in row["census_candidates"]}),
        "request_scope": "robots.txt only; no homepage, career page, job board, API, or job record requested",
        "reuse_note": "Domain registry presence and robots allowance are not legal-employer verification, source terms, or permission to collect job postings.",
        "user_agent": USER_AGENT,
        "minimum_interval_seconds": args.minimum_interval,
        "results": results,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    statuses: dict[str, int] = defaultdict(int)
    for row in results:
        status = row["robots_review"]["http_status"]
        statuses[str(status) if status is not None else "request_error"] += 1
    print(json.dumps({
        "output": str(args.output),
        "candidate_domains": len(results),
        "census_candidate_rows": report["census_candidate_rows"],
        "distinct_census_records": report["distinct_census_records"],
        "robots_http_status_counts": dict(sorted(statuses.items())),
    }, indent=2))


if __name__ == "__main__":
    main()
