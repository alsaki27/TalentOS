#!/usr/bin/env python3
"""Crosswalk Alabama county website links listed by ACCA to Census queue candidates.

The association directory is secondary discovery evidence. This script does not
fetch or validate linked county websites and does not promote a link to a
verified official homepage or job source.
"""

from __future__ import annotations

import argparse
import csv
import re
from pathlib import Path
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[2]
INVENTORY = ROOT / "data/public-sector/public_employer_inventory_seed_2026.csv"
SITE_EVIDENCE = ROOT / "data/public-sector/public_employer_site_verification_ledger.csv"
SEED = ROOT / "data/public-sector/alabama_county_association_link_seed_2026.csv"
OUTPUT = ROOT / "data/public-sector/alabama_county_association_link_crosswalk_2026.csv"
DIRECTORY_URL = "https://www.alabamacounties.org/resources/county-links"


def normalize_county(value: str) -> str:
    value = re.sub(r"^COUNTY OF\s+", "", (value or "").strip(), flags=re.I)
    return re.sub(r"[^A-Z0-9]", "", value.upper())


def host(value: str) -> str:
    parsed = urlsplit(value if "://" in value else f"https://{value}")
    return (parsed.hostname or "").lower().removeprefix("www.")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--inventory", type=Path, default=INVENTORY)
    parser.add_argument("--site-evidence", type=Path, default=SITE_EVIDENCE)
    parser.add_argument("--seed", type=Path, default=SEED)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()

    with args.seed.open(encoding="utf-8-sig", newline="") as stream:
        links = {normalize_county(row["county_name_as_listed"]): row["linked_host"] for row in csv.DictReader(stream)}
    if len(links) != 54:
        raise RuntimeError(f"Expected 54 directory links from reviewed page; got {len(links)}")

    fields = [
        "state", "county_name_as_listed", "census_unit_id", "census_source_candidate_url",
        "census_candidate_host", "site_reviewed_homepage_url", "site_verification_id",
        "site_verification_status",
        "association_linked_host", "association_directory_url",
        "directory_retrieved_local_date", "crosswalk_status",
        "site_reconciliation_status", "evidence_limit",
    ]
    matches = 0
    differing = 0
    missing_candidates = 0
    county_count = 0
    with args.site_evidence.open(encoding="utf-8-sig", newline="") as evidence_file:
        evidence = {row["census_unit_id"].strip(): row for row in csv.DictReader(evidence_file)}
    with args.inventory.open(encoding="utf-8-sig", newline="") as stream, args.output.open(
        "w", encoding="utf-8-sig", newline=""
    ) as output:
        writer = csv.DictWriter(output, fieldnames=fields)
        writer.writeheader()
        for row in csv.DictReader(stream):
            if not (
                row.get("active_in_source", "").strip().upper() == "Y"
                and row.get("state") == "AL"
                and row.get("source_category") == "general_purpose_government"
                and row.get("entity_type_label") == "COUNTY"
            ):
                continue
            county_count += 1
            county_key = normalize_county(row.get("entity_name", ""))
            listed_host = links.get(county_key, "")
            candidate = row.get("official_homepage_candidate", "").strip()
            candidate_host = host(candidate) if candidate else ""
            verified = evidence.get(row.get("census_unit_id", "").strip(), {})
            reviewed_homepage = verified.get("homepage_url", "").strip()
            verification_status = verified.get("homepage_verification_status", "")
            if listed_host and reviewed_homepage and verification_status.startswith("first_party_"):
                reconciliation = (
                    "first_party_site_matches_association_host"
                    if host(reviewed_homepage) == host(listed_host)
                    else "first_party_site_differs_from_association_host"
                )
            elif reviewed_homepage:
                reconciliation = "reviewed_site_candidate_unverified"
            else:
                reconciliation = "no_first_party_site_reconciliation"
            if listed_host and candidate_host and host(listed_host) == candidate_host:
                status = "candidate_host_matches_association_link"
                matches += 1
            elif listed_host and candidate:
                status = "candidate_host_differs_from_association_link"
                differing += 1
            elif listed_host:
                status = "association_link_found_no_census_candidate"
                missing_candidates += 1
            else:
                status = "not_listed_in_association_directory"
            writer.writerow({
                "state": "AL",
                "county_name_as_listed": row.get("entity_name", ""),
                "census_unit_id": row.get("census_unit_id", ""),
                "census_source_candidate_url": candidate,
                "census_candidate_host": candidate_host,
                "site_reviewed_homepage_url": reviewed_homepage,
                "site_verification_id": verified.get("verification_id", ""),
                "site_verification_status": verification_status,
                "association_linked_host": listed_host,
                "association_directory_url": DIRECTORY_URL,
                "directory_retrieved_local_date": "2026-11-04",
                "crosswalk_status": status,
                "site_reconciliation_status": reconciliation,
                "evidence_limit": "ACCA is secondary directory evidence. Where first-party page review exists, its evidence is recorded in the linked site-verification ledger. This crosswalk does not establish a job-feed endpoint or automated-access permission.",
            })
    if county_count != 67:
        raise RuntimeError(f"Expected 67 Alabama county records in Census queue; got {county_count}")
    print(f"output={args.output}")
    print(f"alabama_counties={county_count}")
    print(f"listed_by_association={sum(bool(value) for value in links.values())}")
    print(f"host_matches={matches}")
    print(f"host_differences={differing}")
    print(f"association_links_without_census_candidate={missing_candidates}")
    print(f"not_listed_by_association={county_count - len(links)}")


if __name__ == "__main__":
    main()
