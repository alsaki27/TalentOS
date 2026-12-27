#!/usr/bin/env python3
"""Build review-only exact-name links between federal agency directory sources."""

from __future__ import annotations

import argparse
import csv
import json
import re
import unicodedata
from pathlib import Path


USAGOV_SOURCE = "data/public-sector/public_sector_federal_agency_node_seed.csv"
FEDERAL_REGISTER_SOURCE = "data/public-sector/public_sector_federal_register_agency_discovery.csv"


def normalized_name(value: str) -> str:
    value = unicodedata.normalize("NFKC", value or "").casefold()
    return " ".join(re.findall(r"[a-z0-9]+", value))


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8-sig", newline="") as source:
        return list(csv.DictReader(source))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--usagov", type=Path, default=Path(USAGOV_SOURCE))
    parser.add_argument("--federal-register", type=Path, default=Path(FEDERAL_REGISTER_SOURCE))
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("data/public-sector/public_sector_federal_agency_crosswalk_candidates.csv"),
    )
    args = parser.parse_args()

    usagov_rows = read_csv(args.usagov)
    federal_register_rows = read_csv(args.federal_register)
    usagov_by_name: dict[str, list[dict[str, str]]] = {}
    for row in usagov_rows:
        for name in json.loads(row["agency_name_candidates_json"]):
            usagov_by_name.setdefault(normalized_name(name), []).append(row)

    matches: list[dict[str, str]] = []
    for row in federal_register_rows:
        name_key = normalized_name(row["name_as_listed"])
        for candidate in usagov_by_name.get(name_key, []):
            matches.append({
                "crosswalk_candidate_id": f"fr{row['federal_register_agency_id']}_usagov{candidate['source_node_id']}",
                "federal_register_source_id": "federal_register_agencies_api",
                "federal_register_agency_id": row["federal_register_agency_id"],
                "federal_register_name": row["name_as_listed"],
                "federal_register_source_parent_id": row["source_parent_agency_id"],
                "federal_register_website_candidate": row["official_website_candidate"],
                "usagov_source_id": "usagov_federal_agency_index",
                "usagov_directory_node_id": candidate["source_node_id"],
                "usagov_name_candidates_json": candidate["agency_name_candidates_json"],
                "usagov_homepage_candidates_json": candidate["homepage_candidates_json"],
                "match_method": "exact_normalized_display_name",
                "crosswalk_status": "candidate_requires_review_do_not_merge",
                "source_relationship_status": "not_established",
                "review_note": (
                    "Exact normalized display-name match only. Confirm legal identity, current status, "
                    "parentage, and whether both directory records represent the same hiring organization "
                    "before creating an entity crosswalk."
                ),
            })

    fields = [
        "crosswalk_candidate_id", "federal_register_source_id", "federal_register_agency_id", "federal_register_name",
        "federal_register_source_parent_id", "federal_register_website_candidate",
        "usagov_source_id", "usagov_directory_node_id", "usagov_name_candidates_json",
        "usagov_homepage_candidates_json", "match_method", "crosswalk_status",
        "source_relationship_status", "review_note",
    ]
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("w", newline="", encoding="utf-8-sig") as output_file:
        writer = csv.DictWriter(output_file, fieldnames=fields)
        writer.writeheader()
        writer.writerows(matches)

    print(f"output={args.output}")
    print(f"usagov_nodes={len(usagov_rows)}")
    print(f"federal_register_agencies={len(federal_register_rows)}")
    print(f"exact_name_candidates={len(matches)}")


if __name__ == "__main__":
    main()
