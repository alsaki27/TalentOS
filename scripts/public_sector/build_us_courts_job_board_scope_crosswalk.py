#!/usr/bin/env python3
"""Relate US Courts directory descriptions to the central board's stated scope.

This is a category-level candidate crosswalk. It does not assert that a lead is
an employer, that the central board carries its vacancies, or that a vacancy is
available through an automated interface.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit


DATA = Path("data/public-sector")
INPUT = DATA / "public_sector_federal_court_discovery.csv"
SCOPE = DATA / "source-snapshots/uscourts_judiciary_jobs_review_2026-11-05.json"
OUTPUT = DATA / "public_sector_federal_court_board_scope_crosswalk_2026-11-05.csv"
SUMMARY = DATA / "source-snapshots/uscourts_judiciary_board_scope_crosswalk_2026-11-05.json"


def classify(row: dict[str, str]) -> str:
    name = row.get("entity_name_from_directory", "").casefold()
    typ = row.get("entity_type_candidate", "").casefold()
    if "defender" in name or typ == "federal_defender_organization" or ".fd.org" in row.get("official_website_candidate", "").casefold():
        return "public_defender_organization"
    if re.search(r"\b(probation|pretrial)\b", name):
        return "probation_or_pretrial_services"
    if typ == "court_of_appeals" or re.search(r"\b(circuit|court of appeals)\b", name):
        return "court_of_appeals"
    return "court_or_other_judiciary_site"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=INPUT)
    parser.add_argument("--scope", type=Path, default=SCOPE)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--summary", type=Path, default=SUMMARY)
    args = parser.parse_args()

    with args.input.open(encoding="utf-8-sig", newline="") as source:
        leads = list(csv.DictReader(source))
    scope = json.loads(args.scope.read_text(encoding="utf-8"))
    if len({row.get("discovery_id", "") for row in leads}) != len(leads):
        raise RuntimeError("Court directory has duplicate or blank discovery IDs")
    if not scope.get("job_board_url") or scope.get("automated_reuse_authorized") is not False:
        raise RuntimeError("Expected reviewed central board scope with unresolved automated reuse")

    fields = [
        "discovery_id", "entity_name_from_directory", "entity_type_candidate",
        "state_or_region", "official_website_candidate", "official_website_host",
        "directory_source_id", "published_board_source_id", "published_board_url",
        "named_scope_category", "published_scope_alignment", "exact_employer_match_status",
        "individual_board_coverage_status", "local_career_url_status",
        "oscar_scope_note", "access_and_use_status", "evidence_note",
    ]
    output_rows: list[dict[str, str]] = []
    categories: Counter[str] = Counter()
    hosts_by_category: dict[str, set[str]] = {}
    for row in leads:
        category = classify(row)
        categories[category] += 1
        url = row.get("official_website_candidate", "").strip()
        host = urlsplit(url).hostname or ""
        hosts_by_category.setdefault(category, set()).add(host.casefold())
        output_rows.append({
            "discovery_id": row.get("discovery_id", ""),
            "entity_name_from_directory": row.get("entity_name_from_directory", ""),
            "entity_type_candidate": row.get("entity_type_candidate", ""),
            "state_or_region": row.get("state_or_region", ""),
            "official_website_candidate": url,
            "official_website_host": host,
            "directory_source_id": row.get("source_id", ""),
            "published_board_source_id": scope.get("source_id", ""),
            "published_board_url": scope.get("job_board_url", ""),
            "named_scope_category": category,
            "published_scope_alignment": "source describes overlapping category; individual inclusion not verified",
            "exact_employer_match_status": "not_established",
            "individual_board_coverage_status": "not_verified",
            "local_career_url_status": "not_reviewed",
            "oscar_scope_note": "Source directs law clerk and appellate staff-attorney roles to OSCAR; role-level exceptions not resolved for this lead.",
            "access_and_use_status": "manual discovery only; automated read/reuse permission unresolved; no ingestion",
            "evidence_note": (
                "Official US Courts directory lead classified from its displayed name/type. The central Judiciary "
                "jobs page describes coverage across courts, probation/pretrial, public defenders, and other "
                "judiciary agencies, but does not establish this specific employer's inclusion or a record-level "
                "match. No linked lead site, posting, API, or query was fetched."
            ),
        })

    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("w", encoding="utf-8-sig", newline="") as target:
        writer = csv.DictWriter(target, fieldnames=fields)
        writer.writeheader()
        writer.writerows(output_rows)

    summary = {
        "review_date": scope.get("reviewed_on"),
        "directory_source_id": "uscourts_court_directory",
        "directory_record_count": len(leads),
        "distinct_candidate_url_count": len({r.get("official_website_candidate", "").rstrip("/").casefold() for r in leads}),
        "distinct_candidate_host_count": len({urlsplit(r.get("official_website_candidate", "")).hostname.casefold() for r in leads if urlsplit(r.get("official_website_candidate", "")).hostname}),
        "central_board_source_id": scope.get("source_id"),
        "central_board_url": scope.get("job_board_url"),
        "category_counts": dict(sorted(categories.items())),
        "distinct_hosts_by_category": {k: len(v) for k, v in sorted(hosts_by_category.items())},
        "exact_employer_matches": 0,
        "individual_board_coverage_verified": 0,
        "local_careers_urls_reviewed": 0,
        "automated_reuse_authorized": False,
        "job_details_retained": False,
        "limits": [
            "The category mapping is descriptive and source-scope alignment is a candidate only.",
            "Directory leads can represent multiple sites or hiring units; directory entries are not employer denominators.",
            "The central page's reported vacancy total is not used as a count of unique employers or covered leads.",
            "Law clerk and appellate staff-attorney roles use a separate OSCAR path; this crosswalk does not resolve role-level coverage.",
            "No linked lead websites, individual postings, API, or query-based search were fetched.",
            "Automated read/reuse permission remains unresolved; no ingestion occurred.",
        ],
    }
    args.summary.parent.mkdir(parents=True, exist_ok=True)
    args.summary.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(f"directory_records={len(leads)} candidate_urls={summary['distinct_candidate_url_count']} candidate_hosts={summary['distinct_candidate_host_count']}")
    print(f"categories={dict(sorted(categories.items()))}")
    print("exact_employer_matches=0 individual_board_coverage_verified=0 automated_access=unresolved")


if __name__ == "__main__":
    main()
