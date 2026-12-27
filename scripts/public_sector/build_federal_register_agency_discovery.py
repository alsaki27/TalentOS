#!/usr/bin/env python3
"""Capture source-faithful federal agency leads from the Federal Register API."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import shutil
import subprocess
import urllib.error
import urllib.request
from datetime import date
from pathlib import Path
from urllib.robotparser import RobotFileParser


API_URL = "https://www.federalregister.gov/api/v1/agencies"
ROBOTS_URL = "https://www.federalregister.gov/robots.txt"
USER_AGENT = "TalentOSPublicSectorInventory/1.0"


def get(url: str, accept: str = "*/*") -> bytes:
    curl = shutil.which("curl.exe") or shutil.which("curl")
    if curl:
        result = subprocess.run(
            [curl, "--silent", "--show-error", "--fail", "--location", "--max-time", "45", "--user-agent", USER_AGENT, "--header", f"Accept: {accept}", url],
            check=False,
            capture_output=True,
        )
        if result.returncode == 0:
            return result.stdout
        curl_error = result.stderr.decode("utf-8", "replace").strip()
    else:
        curl_error = "curl unavailable"

    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": accept})
    try:
        with urllib.request.urlopen(request, timeout=45) as response:
            if response.status != 200:
                raise RuntimeError(f"Unexpected HTTP status {response.status} for {url}")
            return response.read()
    except urllib.error.URLError as error:
        raise RuntimeError(f"Could not retrieve {url}; curl={curl_error}; urllib={error}") from error


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("data/public-sector/public_sector_federal_register_agency_discovery.csv"),
    )
    parser.add_argument(
        "--raw-snapshot",
        type=Path,
        default=None,
    )
    parser.add_argument("--snapshot-date", default=date.today().isoformat())
    args = parser.parse_args()
    if args.raw_snapshot is None:
        args.raw_snapshot = Path(
            f"data/public-sector/source-snapshots/federal_register_agencies_{args.snapshot_date}.json"
        )

    robots_bytes = get(ROBOTS_URL, "text/plain")
    robots_text = robots_bytes.decode("utf-8", "replace")
    robot_parser = RobotFileParser()
    robot_parser.set_url(ROBOTS_URL)
    robot_parser.parse(robots_text.splitlines())
    if not robot_parser.can_fetch(USER_AGENT, API_URL):
        raise RuntimeError("Robots policy disallows the Federal Register agencies API")

    payload = get(API_URL, "application/json")
    data = json.loads(payload)
    if not isinstance(data, list) or not data:
        raise RuntimeError("Federal Register agencies API did not return a non-empty agency list")
    if any(not isinstance(row, dict) or "id" not in row or "name" not in row for row in data):
        raise RuntimeError("Federal Register agency response is missing required id/name fields")
    ids = [str(row["id"]) for row in data]
    if len(ids) != len(set(ids)):
        raise RuntimeError("Federal Register agency response contains duplicate agency IDs")

    digest = hashlib.sha256(payload).hexdigest()
    args.raw_snapshot.parent.mkdir(parents=True, exist_ok=True)
    args.raw_snapshot.write_bytes(payload)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    fields = [
        "source_record_id", "federal_register_agency_id", "name_as_listed", "short_name",
        "slug", "source_parent_agency_id", "source_child_agency_ids_json",
        "source_child_agency_slugs_json", "official_website_candidate",
        "federal_register_agency_page", "recent_articles_api_url", "official_careers_url",
        "source_id", "source_vintage", "retrieved_on", "source_response_sha256",
        "record_status", "employer_status", "parentage_status", "career_board_status",
        "verification_note",
    ]
    with args.output.open("w", newline="", encoding="utf-8-sig") as output_file:
        writer = csv.DictWriter(output_file, fieldnames=fields)
        writer.writeheader()
        for row in sorted(data, key=lambda item: (str(item.get("name", "")).casefold(), str(item.get("id", "")))):
            writer.writerow({
                "source_record_id": f"federal-register-agency-{row['id']}",
                "federal_register_agency_id": row["id"],
                "name_as_listed": row.get("name", ""),
                "short_name": row.get("short_name", ""),
                "slug": row.get("slug", ""),
                "source_parent_agency_id": row.get("parent_id", ""),
                "source_child_agency_ids_json": json.dumps(row.get("child_ids", []), ensure_ascii=False),
                "source_child_agency_slugs_json": json.dumps(row.get("child_slugs", []), ensure_ascii=False),
                "official_website_candidate": row.get("agency_url", ""),
                "federal_register_agency_page": row.get("url", ""),
                "recent_articles_api_url": row.get("recent_articles_url", ""),
                "official_careers_url": "",
                "source_id": "federal_register_agencies_api",
                "source_vintage": f"Federal Register agencies API fetched {args.snapshot_date}",
                "retrieved_on": date.today().isoformat(),
                "source_response_sha256": digest,
                "record_status": "federal_register_directory_lead",
                "employer_status": "unresolved_directory_lead",
                "parentage_status": "source_parentage_recorded; legal_employer_relationship_unresolved",
                "career_board_status": "not_discovered",
                "verification_note": (
                    "Federal Register agency record only. Source parent/child relationships are preserved but do not "
                    "prove a separate legal employer or hiring unit. Agency records may be historical or cover a "
                    "regulatory publication entity; the Federal Register site describes its XML/API presentation as "
                    "an informational resource pending official legal status. Verify current status and employer identity. "
                    "No agency website or job board was fetched."
                ),
            })

    print(f"output={args.output}")
    print(f"raw_snapshot={args.raw_snapshot}")
    print(f"federal_register_agency_records={len(data)}")
    print(f"unique_agency_ids={len(set(ids))}")
    print(f"agency_response_sha256={digest}")


if __name__ == "__main__":
    main()
