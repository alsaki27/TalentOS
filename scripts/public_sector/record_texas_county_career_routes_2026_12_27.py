"""Record Texas County career-route leads from a dated search-index snapshot.

This script makes no network requests and records no job payloads.
"""
from __future__ import annotations
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
SNAPSHOT = DATA / "source-snapshots/texas_county_career_route_search_review_2026-12-27.json"


def read_csv(path: Path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        return list(reader.fieldnames or []), list(reader)


def write_csv(path: Path, fields, rows):
    temp = path.with_suffix(path.suffix + ".tmp")
    with temp.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    temp.replace(path)


def main():
    snapshot = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    records = {item["census_unit_id"]: item for item in snapshot["records"]}
    if len(records) != 5:
        raise RuntimeError(f"Expected five route records, got {len(records)}")
    for filename in ("public_employer_site_verification_ledger.csv", "public_employer_discovery_queue_2026.csv"):
        path = DATA / filename
        fields, rows = read_csv(path)
        by_id = {row["census_unit_id"].strip(): row for row in rows}
        if len(by_id) != len(rows):
            raise RuntimeError(f"Duplicate Census IDs in {filename}")
        for census_id, item in records.items():
            row = by_id[census_id]
            row["official_careers_url"] = item["url"]
            if filename.endswith("ledger.csv"):
                row["career_verification_status"] = "search_indexed_first_party_durable_career_route_identified_page_not_requested; " + item["note"]
                row["hiring_authority_status"] = item["authority"]
                row["board_status"] = "route_discovery_only_no_job_source_tested"
                row["fetch_status"] = "search_index_only_career_page_not_requested"
                row["payload_evidence_status"] = "no_job_payload_observed"
                row["schedule_viability_status"] = "not_assessed_no_feed_test"
                if item["note"] not in row.get("evidence_note", ""):
                    row["evidence_note"] = (row.get("evidence_note", "") + " " + item["note"]).strip()
            else:
                row["career_url_status"] = "search_indexed_first_party_durable_career_route_identified_page_not_requested"
                row["hiring_authority_status"] = item["authority"]
                row["board_status"] = "route_discovery_only_no_job_source_tested"
                row["fetch_status"] = "search_index_only_career_page_not_requested"
                row["payload_evidence_status"] = "no_job_payload_observed"
                row["schedule_viability_status"] = "not_assessed_no_feed_test"
                if item["note"] not in row.get("discovery_note", ""):
                    row["discovery_note"] = (row.get("discovery_note", "") + " " + item["note"]).strip()
        write_csv(path, fields, rows)
    print(f"recorded_career_routes={len(records)}")


if __name__ == "__main__":
    main()
