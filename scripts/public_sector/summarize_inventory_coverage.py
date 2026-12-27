#!/usr/bin/env python3
"""Summarize public-employer inventory coverage without promoting candidates to verified sources."""

from __future__ import annotations

import argparse
import csv
from collections import Counter
from pathlib import Path


INPUT = Path("data/public-sector/public_employer_inventory_seed_2026.csv")
OUTPUT = Path("data/public-sector/public_employer_inventory_coverage_2026.csv")


def has_value(value: str | None) -> bool:
    return bool((value or "").strip())


def active_value(value: str | None) -> bool:
    return (value or "").strip().upper() == "Y"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=INPUT)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()

    counts: dict[tuple[str, str, str, str], Counter[str]] = {}
    with args.input.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        fields = set(reader.fieldnames or [])
        required = {
            "source_sheet", "source_category", "entity_type_code", "entity_type_label", "active_in_source",
            "official_homepage_candidate", "careers_url", "board_vendor", "board_tenant", "board_status",
            "fetch_status", "parse_status", "payload_evidence_status", "crawl_rules_status",
            "schedule_viability_status",
        }
        if missing := required - fields:
            raise RuntimeError(f"Inventory input is missing columns: {sorted(missing)}")
        for row in reader:
            key = (
                row["source_category"], row["source_sheet"], row["entity_type_code"], row["entity_type_label"],
            )
            counter = counts.setdefault(key, Counter())
            active = active_value(row["active_in_source"])
            counter["records"] += 1
            counter["active_records"] += int(active)
            counter["inactive_or_unknown_records"] += int(not active)
            counter["homepage_candidates"] += int(has_value(row["official_homepage_candidate"]))
            counter["active_homepage_candidates"] += int(active and has_value(row["official_homepage_candidate"]))
            counter["career_urls_recorded"] += int(has_value(row["careers_url"]))
            counter["active_career_urls_recorded"] += int(active and has_value(row["careers_url"]))
            counter["board_vendor_values"] += int(has_value(row["board_vendor"]))
            counter["board_tenant_values"] += int(has_value(row["board_tenant"]))
            counter["board_status_reviewed"] += int(row["board_status"].strip().lower() != "not_reviewed")
            counter["fetch_tested"] += int(row["fetch_status"].strip().lower() not in ("", "not_tested"))
            counter["parse_tested"] += int(row["parse_status"].strip().lower() not in ("", "not_tested"))
            counter["payload_observed"] += int(row["payload_evidence_status"].strip().lower() not in ("", "not_observed"))
            counter["crawl_rules_reviewed"] += int(row["crawl_rules_status"].strip().lower() != "not_reviewed")
            counter["schedule_assessed"] += int(row["schedule_viability_status"].strip().lower() != "not_tested")

    output_fields = [
        "source_category", "source_sheet", "entity_type_code", "entity_type_label", "record_count",
        "active_record_count", "inactive_or_unknown_record_count", "homepage_candidate_count",
        "active_homepage_candidate_count", "career_url_count", "active_career_url_count",
        "board_vendor_value_count", "board_tenant_value_count", "board_status_reviewed_count",
        "fetch_tested_count", "parse_tested_count", "payload_observed_count",
        "crawl_rules_reviewed_count", "schedule_assessed_count",
        "career_url_coverage_pct_of_active", "homepage_candidate_pct_of_active",
        "coverage_interpretation",
    ]
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("w", encoding="utf-8-sig", newline="") as output_file:
        writer = csv.DictWriter(output_file, fieldnames=output_fields)
        writer.writeheader()
        total = Counter()
        for key, counter in sorted(counts.items()):
            total.update(counter)
            active = counter["active_records"]
            writer.writerow({
                "source_category": key[0],
                "source_sheet": key[1],
                "entity_type_code": key[2],
                "entity_type_label": key[3],
                "record_count": counter["records"],
                "active_record_count": active,
                "inactive_or_unknown_record_count": counter["inactive_or_unknown_records"],
                "homepage_candidate_count": counter["homepage_candidates"],
                "active_homepage_candidate_count": counter["active_homepage_candidates"],
                "career_url_count": counter["career_urls_recorded"],
                "active_career_url_count": counter["active_career_urls_recorded"],
                "board_vendor_value_count": counter["board_vendor_values"],
                "board_tenant_value_count": counter["board_tenant_values"],
                "board_status_reviewed_count": counter["board_status_reviewed"],
                "fetch_tested_count": counter["fetch_tested"],
                "parse_tested_count": counter["parse_tested"],
                "payload_observed_count": counter["payload_observed"],
                "crawl_rules_reviewed_count": counter["crawl_rules_reviewed"],
                "schedule_assessed_count": counter["schedule_assessed"],
                "career_url_coverage_pct_of_active": round(100 * counter["active_career_urls_recorded"] / active, 2) if active else 0,
                "homepage_candidate_pct_of_active": round(100 * counter["active_homepage_candidates"] / active, 2) if active else 0,
                "coverage_interpretation": "Homepage links are unverified candidates; recorded career URLs and board statuses are separate evidence fields.",
            })
        active = total["active_records"]
        writer.writerow({
            "source_category": "ALL",
            "source_sheet": "ALL",
            "entity_type_code": "",
            "entity_type_label": "All Census source classes",
            "record_count": total["records"],
            "active_record_count": active,
            "inactive_or_unknown_record_count": total["inactive_or_unknown_records"],
            "homepage_candidate_count": total["homepage_candidates"],
            "active_homepage_candidate_count": total["active_homepage_candidates"],
            "career_url_count": total["career_urls_recorded"],
            "active_career_url_count": total["active_career_urls_recorded"],
            "board_vendor_value_count": total["board_vendor_values"],
            "board_tenant_value_count": total["board_tenant_values"],
            "board_status_reviewed_count": total["board_status_reviewed"],
            "fetch_tested_count": total["fetch_tested"],
            "parse_tested_count": total["parse_tested"],
            "payload_observed_count": total["payload_observed"],
            "crawl_rules_reviewed_count": total["crawl_rules_reviewed"],
            "schedule_assessed_count": total["schedule_assessed"],
            "career_url_coverage_pct_of_active": round(100 * total["active_career_urls_recorded"] / active, 2) if active else 0,
            "homepage_candidate_pct_of_active": round(100 * total["active_homepage_candidates"] / active, 2) if active else 0,
            "coverage_interpretation": "Homepage links are unverified candidates; recorded career URLs and board statuses are separate evidence fields.",
        })

    print(f"output={args.output}")
    print(f"source_groups={len(counts)}")
    print(f"records={total['records']}")
    print(f"active_records={total['active_records']}")
    print(f"active_homepage_candidates={total['active_homepage_candidates']}")
    print(f"active_career_urls={total['active_career_urls_recorded']}")
    print(f"board_status_reviewed={total['board_status_reviewed']}")
    print(f"fetch_tested={total['fetch_tested']}")
    print(f"payload_observed={total['payload_observed']}")


if __name__ == "__main__":
    main()
