#!/usr/bin/env python3
"""Build an entity-level work queue from active Census government-unit records."""

from __future__ import annotations

import argparse
import csv
from datetime import date
from pathlib import Path


INPUT = Path("data/public-sector/public_employer_inventory_seed_2026.csv")
OUTPUT = Path("data/public-sector/public_employer_discovery_queue_2026.csv")
SITE_EVIDENCE = Path("data/public-sector/public_employer_site_verification_ledger.csv")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=INPUT)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--site-evidence", type=Path, default=SITE_EVIDENCE)
    args = parser.parse_args()

    fields = [
        "discovery_entity_id", "source_id", "source_vintage", "source_retrieved_on",
        "census_unit_id", "inventory_row_id", "source_sheet", "source_category",
        "entity_name_as_listed", "entity_type_code", "entity_type_label", "function_code",
        "function_label", "parent_census_unit_id", "parent_name", "state", "fips_state",
        "fips_county", "fips_place", "county_area_name", "city", "zip",
        "official_homepage_candidate", "homepage_candidate_status", "employer_status",
        "hiring_authority_status", "official_careers_url", "career_url_status", "board_vendor",
        "board_tenant", "board_status", "crawl_rules_status", "terms_status", "fetch_status",
        "payload_evidence_status", "schedule_viability_status", "discovery_note",
    ]
    args.output.parent.mkdir(parents=True, exist_ok=True)
    seen: set[str] = set()
    active_count = 0
    homepage_count = 0
    career_count = 0
    verified_homepage_count = 0
    with args.site_evidence.open(encoding="utf-8-sig", newline="") as evidence_file:
        evidence_rows = list(csv.DictReader(evidence_file))
    site_evidence = {row["census_unit_id"].strip(): row for row in evidence_rows}
    if len(site_evidence) != len(evidence_rows):
        raise RuntimeError("Site verification ledger has duplicate Census unit IDs")
    consumed_evidence: set[str] = set()
    with args.input.open(encoding="utf-8-sig", newline="") as source, args.output.open(
        "w", encoding="utf-8-sig", newline=""
    ) as output_file:
        reader = csv.DictReader(source)
        writer = csv.DictWriter(output_file, fieldnames=fields)
        writer.writeheader()
        for row in reader:
            if row.get("active_in_source", "").strip().upper() != "Y":
                continue
            inventory_id = row.get("inventory_row_id", "").strip()
            if not inventory_id or inventory_id in seen:
                raise RuntimeError(f"Missing or duplicate inventory_row_id: {inventory_id!r}")
            seen.add(inventory_id)
            active_count += 1
            homepage = row.get("official_homepage_candidate", "").strip()
            record = {
                "discovery_entity_id": inventory_id,
                "source_id": row.get("inventory_source_id", "census_gul_2026"),
                "source_vintage": row.get("source_vintage", ""),
                "source_retrieved_on": row.get("retrieved_on", ""),
                "census_unit_id": row.get("census_unit_id", ""),
                "inventory_row_id": inventory_id,
                "source_sheet": row.get("source_sheet", ""),
                "source_category": row.get("source_category", ""),
                "entity_name_as_listed": row.get("entity_name", ""),
                "entity_type_code": row.get("entity_type_code", ""),
                "entity_type_label": row.get("entity_type_label", ""),
                "function_code": row.get("function_code", ""),
                "function_label": row.get("function_label", ""),
                "parent_census_unit_id": row.get("parent_census_unit_id", ""),
                "parent_name": row.get("parent_name", ""),
                "state": row.get("state", ""),
                "fips_state": row.get("fips_state", ""),
                "fips_county": row.get("fips_county", ""),
                "fips_place": row.get("fips_place", ""),
                "county_area_name": row.get("county_area_name", ""),
                "city": row.get("city", ""),
                "zip": row.get("zip", ""),
                "official_homepage_candidate": homepage,
                "homepage_candidate_status": "candidate_unverified" if homepage else "no_candidate_url",
                "employer_status": "source_record_employer_unverified",
                "hiring_authority_status": "unresolved",
                "official_careers_url": "",
                "career_url_status": "not_discovered",
                "board_vendor": "",
                "board_tenant": "",
                "board_status": "not_reviewed",
                "crawl_rules_status": "not_reviewed",
                "terms_status": "not_reviewed",
                "fetch_status": "not_attempted",
                "payload_evidence_status": "not_observed",
                "schedule_viability_status": "not_assessed",
                "discovery_note": (
                    "Census Government Units Listing record is an entity lead, not proof of a hiring employer or board. "
                    "Homepage values are unverified candidates. Confirm current legal entity, parentage, hiring authority, "
                    "official careers URL, robots rules, terms, and API/feed permission before any job-source test."
                ),
            }
            census_id = row.get("census_unit_id", "").strip()
            evidence = site_evidence.get(census_id)
            if evidence:
                consumed_evidence.add(census_id)
                record.update({
                    "official_homepage_candidate": evidence.get("homepage_url", ""),
                    "homepage_candidate_status": evidence.get("homepage_verification_status", ""),
                    "employer_status": evidence.get("employer_status", ""),
                    "hiring_authority_status": evidence.get("hiring_authority_status", ""),
                    "official_careers_url": evidence.get("official_careers_url", ""),
                    "career_url_status": evidence.get("career_verification_status", ""),
                    "board_vendor": evidence.get("board_vendor", ""),
                    "board_tenant": evidence.get("board_tenant", ""),
                    "board_status": evidence.get("board_status", ""),
                    "crawl_rules_status": evidence.get("crawl_rules_status", ""),
                    "terms_status": evidence.get("terms_status", ""),
                    "fetch_status": evidence.get("fetch_status", ""),
                    "payload_evidence_status": evidence.get("payload_evidence_status", ""),
                    "schedule_viability_status": evidence.get("schedule_viability_status", ""),
                    "discovery_note": (
                        record["discovery_note"] + " Site verification evidence is recorded separately in "
                        "data/public-sector/public_employer_site_verification_ledger.csv. "
                        + evidence.get("evidence_note", "")
                    ),
                })
            homepage_count += int(bool(record["official_homepage_candidate"]))
            career_count += int(bool(record["official_careers_url"]))
            verified_homepage_count += int(record["homepage_candidate_status"].startswith("first_party_"))
            writer.writerow(record)

    unused = set(site_evidence) - consumed_evidence
    if unused:
        raise RuntimeError(f"Site evidence Census IDs were not matched to active inventory rows: {sorted(unused)}")

    print(f"output={args.output}")
    print(f"active_entity_records={active_count}")
    print(f"records_with_homepage_candidates={homepage_count}")
    print(f"records_without_homepage_candidates={active_count - homepage_count}")
    print(f"records_with_career_urls={career_count}")
    print(f"first_party_homepages_verified={verified_homepage_count}")
    print("job_feed_requests=0")
    print(f"site_verification_overlay_records={len(consumed_evidence)}")


if __name__ == "__main__":
    main()
