"""Summarize active Census discovery coverage by jurisdiction and source class."""
from collections import defaultdict
import csv
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "data/public-sector/public_employer_discovery_queue_2026.csv"
OUTPUT = ROOT / "data/public-sector/public_employer_geography_coverage_2026.csv"

GROUP_FIELDS = (
    "state",
    "source_state",
    "geography_assignment_basis",
    "fips_state",
    "source_category",
    "source_sheet",
    "entity_type_code",
    "entity_type_label",
)
COUNTS = (
    "record_count",
    "homepage_candidate_count",
    "official_homepage_verified_count",
    "career_url_count",
    "career_path_reviewed_count",
    "board_vendor_count",
    "board_tenant_count",
    "board_status_reviewed_count",
    "fetch_tested_count",
    "payload_observed_count",
    "crawl_rules_reviewed_count",
    "terms_reviewed_count",
    "schedule_assessed_count",
)


def present(value: str) -> int:
    return int(bool((value or "").strip()))


def parseable_robots_rules(value: str) -> int:
    """Count successful robots rule files across the ledger's status vocabularies."""
    status = (value or "").strip().lower()
    has_http_200 = "robots_200" in status or bool(
        re.search(r"robots(?:\.txt)?[^;\n]*\bhttp\s*200\b", status)
    )
    unusable = (
        "returned html", "html response", "html, not", "not_parseable",
        "not parseable", "empty body", "empty_body", "no_rules_inferred",
    )
    return int(has_http_200 and not any(marker in status for marker in unusable))


STATE_CODES = {
    "ALABAMA": "AL", "ALASKA": "AK", "ARIZONA": "AZ", "ARKANSAS": "AR",
    "CALIFORNIA": "CA", "COLORADO": "CO", "CONNECTICUT": "CT", "DELAWARE": "DE",
    "DISTRICT OF COLUMBIA": "DC", "FLORIDA": "FL", "GEORGIA": "GA", "HAWAII": "HI",
    "IDAHO": "ID", "ILLINOIS": "IL", "INDIANA": "IN", "IOWA": "IA", "KANSAS": "KS",
    "KENTUCKY": "KY", "LOUISIANA": "LA", "MAINE": "ME", "MARYLAND": "MD",
    "MASSACHUSETTS": "MA", "MICHIGAN": "MI", "MINNESOTA": "MN", "MISSISSIPPI": "MS",
    "MISSOURI": "MO", "MONTANA": "MT", "NEBRASKA": "NE", "NEVADA": "NV",
    "NEW HAMPSHIRE": "NH", "NEW JERSEY": "NJ", "NEW MEXICO": "NM", "NEW YORK": "NY",
    "NORTH CAROLINA": "NC", "NORTH DAKOTA": "ND", "OHIO": "OH", "OKLAHOMA": "OK",
    "OREGON": "OR", "PENNSYLVANIA": "PA", "RHODE ISLAND": "RI",
    "SOUTH CAROLINA": "SC", "SOUTH DAKOTA": "SD", "TENNESSEE": "TN", "TEXAS": "TX",
    "UTAH": "UT", "VERMONT": "VT", "VIRGINIA": "VA", "WASHINGTON": "WA",
    "WEST VIRGINIA": "WV", "WISCONSIN": "WI", "WYOMING": "WY",
}


groups: dict[tuple[str, ...], dict[str, int]] = defaultdict(lambda: {key: 0 for key in COUNTS})
with SOURCE.open(newline="", encoding="utf-8-sig") as stream:
    for row in csv.DictReader(stream):
        source_state = row.get("state", "")
        parent_state = STATE_CODES.get((row.get("parent_name", "") or "").strip().upper(), "")
        state = source_state or parent_state
        basis = "source_state" if source_state else "census_parent_name" if parent_state else "unassigned"
        derived = {**row, "state": state, "source_state": source_state, "geography_assignment_basis": basis}
        key = tuple(derived.get(field, "") for field in GROUP_FIELDS)
        metrics = groups[key]
        metrics["record_count"] += 1
        metrics["homepage_candidate_count"] += present(row.get("official_homepage_candidate", ""))
        metrics["official_homepage_verified_count"] += int(
            (row.get("homepage_candidate_status", "") or "").startswith("first_party_")
        )
        metrics["career_url_count"] += present(row.get("official_careers_url", ""))
        metrics["career_path_reviewed_count"] += int(
            (row.get("career_url_status", "") or "") not in {"", "not_discovered", "not_reviewed", "unknown"}
        )
        metrics["board_vendor_count"] += present(row.get("board_vendor", ""))
        metrics["board_tenant_count"] += present(row.get("board_tenant", ""))
        metrics["board_status_reviewed_count"] += int(
            present(row.get("board_status", ""))
            and row.get("board_status") not in {"not_reviewed", "unreviewed", "unknown"}
        )
        fetch_status = row.get("fetch_status", "").lower()
        metrics["fetch_tested_count"] += int(
            present(fetch_status) and not fetch_status.startswith("not_attempted")
        )
        payload_status = row.get("payload_evidence_status", "").lower()
        metrics["payload_observed_count"] += int(
            present(payload_status)
            and payload_status != "unknown"
            and not payload_status.startswith(("no_", "not_"))
        )
        metrics["crawl_rules_reviewed_count"] += parseable_robots_rules(
            row.get("crawl_rules_status", "")
        )
        metrics["terms_reviewed_count"] += int(
            present(row.get("terms_status", ""))
            and row.get("terms_status") not in {"not_reviewed", "not_checked", "unknown"}
        )
        metrics["schedule_assessed_count"] += int(
            present(row.get("schedule_viability_status", ""))
            and row.get("schedule_viability_status") not in {"not_tested", "not_assessed", "unknown"}
        )

fields = [*GROUP_FIELDS, *COUNTS, "homepage_candidate_pct", "verified_homepage_pct", "career_url_pct", "coverage_note"]
rows = []
for key, metrics in groups.items():
    row = dict(zip(GROUP_FIELDS, key))
    row["state"] = row["state"] or "UNASSIGNED"
    row.update(metrics)
    total = metrics["record_count"]
    row["homepage_candidate_pct"] = round(100 * metrics["homepage_candidate_count"] / total, 2)
    row["verified_homepage_pct"] = round(100 * metrics["official_homepage_verified_count"] / total, 2)
    row["career_url_pct"] = round(100 * metrics["career_url_count"] / total, 2)
    row["coverage_note"] = "State uses the Census state value or, when blank, the Census parent_name association; this is not address verification. Homepage candidates are unverified."
    rows.append(row)
rows.sort(key=lambda row: (row["state"], row["source_category"], row["entity_type_code"]))

with OUTPUT.open("w", newline="", encoding="utf-8") as stream:
    writer = csv.DictWriter(stream, fieldnames=fields)
    writer.writeheader()
    writer.writerows(rows)

print(f"groups={len(rows)} entities={sum(row['record_count'] for row in rows)} output={OUTPUT}")
