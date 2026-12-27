"""Record the current USAJOBS data-host robots gate without calling its API."""

from __future__ import annotations

import csv
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
ROBOTS_URL = "https://data.usajobs.gov/robots.txt"
ROBOTS_BODY = "User-agent: *\nDisallow: /\n"
ROBOTS_SHA256 = hashlib.sha256(ROBOTS_BODY.encode("utf-8")).hexdigest()


def update_csv(path: Path, key: str, updates: dict[str, dict[str, str]]) -> None:
    with path.open(newline="", encoding="utf-8-sig") as stream:
        rows = list(csv.DictReader(stream))
        fields = list(rows[0])
    seen: set[str] = set()
    for row in rows:
        row_key = row[key]
        if row_key in updates:
            row.update(updates[row_key])
            seen.add(row_key)
    missing = set(updates) - seen
    if missing:
        raise KeyError(f"Missing {key} rows in {path}: {sorted(missing)}")
    with path.open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def main() -> None:
    snapshot = {
        "reviewed_at_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "review_date": DATE,
        "source_id": "usajobs_data_host_robots_gate",
        "robots_url": ROBOTS_URL,
        "http_status": 200,
        "content_type": "text/plain",
        "body": ROBOTS_BODY,
        "body_sha256": ROBOTS_SHA256,
        "policy": "User-agent: * Disallow: /",
        "affected_routes": [
            "https://data.usajobs.gov/api/Search",
            "https://data.usajobs.gov/api/AnnouncementText",
            "https://data.usajobs.gov/api/codelist/agencysubelements",
        ],
        "api_credentials_present_in_isolated_worktree": {
            "USAJOBS_API_KEY": False,
            "USAJOBS_USER_AGENT": False,
        },
        "api_routes_requested": False,
        "job_payload_requested_or_retained": False,
        "interpretation": "The API hostname robots policy disallows all paths. No endpoint was called; API documentation and public-data terms do not override this access gate.",
        "next_action": "Use an OPM-authorized alternative or obtain an authoritative policy clarification before making any request to the data host. Retest the Search API only with approved credentials and an allowed access route.",
    }
    snapshot_path = DATA / "source-snapshots/usajobs_data_robots_gate_2026-11-05.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    update_csv(
        DATA / "public_sector_source_registry.csv",
        "source_id",
        {
            "usajobs_search_api": {
                "source_vintage": "Current docs and data-host robots reviewed 2026-11-05",
                "fetch_status": "not_attempted_robots_disallow_all",
                "crawl_rules_status": f"{ROBOTS_URL} returned HTTP 200: User-agent: * Disallow: / (body SHA-256 {ROBOTS_SHA256}); search and announcement-text routes are on this host; no API request made",
                "board_verification_status": "blocked_robots_disallow_all_and_credentials_missing",
                "provenance_or_caveat": "No USAJOBS_API_KEY or USAJOBS_USER_AGENT is configured in this isolated worktree. The data host robots.txt disallows all paths, including Search and AnnouncementText; no endpoint request was made. API documentation and reuse terms do not override the robots access gate. Retest only after an authorized access route is established and approved credentials are configured.",
            },
            "usajobs_agency_subelements_codes": {
                "source_vintage": "USAJOBS Code List API docs, API terms and data-host robots reviewed 2026-11-05",
                "fetch_status": "not_attempted_robots_disallow_all",
                "crawl_rules_status": f"{ROBOTS_URL} returned HTTP 200: User-agent: * Disallow: / (body SHA-256 {ROBOTS_SHA256}); code-list endpoint is on this host; no API request made",
                "board_verification_status": "blocked_by_robots",
                "provenance_or_caveat": "The code-list endpoint is documented as unauthenticated, but its data host robots.txt disallows all paths. No endpoint request was made. Use an authorized alternative or obtain authoritative policy clarification before retrieval; do not infer permission from lack of authentication.",
            },
        },
    )
    update_csv(
        DATA / "public_sector_board_test_ledger.csv",
        "test_id",
        {
            "PSJ-0001": {
                "test_date": DATE,
                "fetch_result": "not_attempted_robots_disallow_all",
                "crawl_rules_and_terms_review": f"Official API docs and API terms reviewed; data host {ROBOTS_URL} returned HTTP 200 with User-agent: * Disallow: / (body SHA-256 {ROBOTS_SHA256}); credentials are also missing; no endpoint request made",
                "board_verification_status": "blocked_robots_disallow_all_and_credentials_missing",
                "limits_or_next_action": "No USAJOBS_API_KEY or USAJOBS_USER_AGENT configured in isolated worktree. Do not call Search or AnnouncementText while the data-host robots file disallows all paths. Retest after an authorized access route is established and approved credentials are present; then capture a sample announcement including stable ID and official application URL.",
            }
        },
    )
    print(f"Wrote {snapshot_path}")
    print(f"Robots body SHA-256: {ROBOTS_SHA256}")


if __name__ == "__main__":
    main()
