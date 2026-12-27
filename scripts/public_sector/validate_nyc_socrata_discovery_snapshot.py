"""Validate the locally captured NYC Open Data adapter output end to end.

This check reads only the existing JSONL and summary files, then upserts a
local source-test ledger row. It does not call the NYC API, TalentOS importer,
or any database.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
from collections import Counter
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
SNAPSHOT_DIR = ROOT / "data/public-sector/source-snapshots"
DEFAULT_DATE = "2026-11-05"
SOURCE_ID = "nyc_open_data_jobs_kpav_sd4t"
PUBLIC_PORTAL = "https://cityjobs.nyc.gov/"
FORBIDDEN_STRUCTURED_CONTACT_FIELDS = {"recruitment_contact", "email", "phone", "phone_number"}
TEST_ID = "PSJ-0180"


def record_test_ledger(date: str, record_count: int, digest: str, type_counts: dict[str, int], distinct_ids: int) -> None:
    ledger_path = ROOT / "data/public-sector/public_sector_board_test_ledger.csv"
    with ledger_path.open(newline="", encoding="utf-8-sig") as stream:
        rows = list(csv.DictReader(stream))
        fields = list(rows[0])
    record = {
        "test_id": TEST_ID,
        "test_date": date,
        "source_id": SOURCE_ID,
        "official_employer": "City of New York Department of Citywide Administrative Services (DCAS)",
        "official_career_url": "https://data.cityofnewyork.us/City-Government/Jobs-NYC-Postings/kpav-sd4t",
        "board_source_or_api_url": "https://data.cityofnewyork.us/resource/kpav-sd4t.json",
        "final_url": "local snapshot validation; no network request",
        "vendor": "NYC Open Data / Socrata",
        "tenant": "Local discovery-only snapshot",
        "fetch_method": "Offline end-to-end validation of existing JSONL and adapter summary; no API refetch or TalentOS import",
        "fetch_result": f"{record_count} rows; SHA-256 {digest}; source page totals match; posting types={json.dumps(type_counts, sort_keys=True)}",
        "parse_result": f"Unique observation IDs; {distinct_ids} distinct source job IDs; duplicate occurrences preserved; payload hashes and page totals match summary",
        "job_payload_evidence": "Existing public-data snapshot checked for schema/invariants; no new payload fetched; structured contact field absent; record-specific application_url blank",
        "crawl_rules_and_terms_review": "This offline validation did not refresh robots or terms evidence; see the existing source and portal access-review records.",
        "schedule_viability": "No schedule configured; no API call made during validation",
        "board_verification_status": "Local adapter snapshot integrity and import-safety validation passed; no TalentOS ingestion performed",
        "limits_or_next_action": "This verifies the normalized snapshot and summary, not source completeness or unique requisition identity. Keep ingestion held: source job_id values repeat, no record-specific application URL exists, and the portal search route is disallowed by robots.",
    }
    for row in rows:
        if row.get("test_id") == TEST_ID:
            row.update(record)
            break
    else:
        rows.append(record)
    with ledger_path.open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--date", default=DEFAULT_DATE)
    args = parser.parse_args()
    snapshot_path = SNAPSHOT_DIR / f"nyc_jobs_discovery_{args.date}.jsonl"
    summary_path = SNAPSHOT_DIR / f"nyc_jobs_adapter_summary_{args.date}.json"
    if not snapshot_path.is_file() or not summary_path.is_file():
        raise FileNotFoundError(f"Expected both snapshot and summary for {args.date}")
    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    rows = []
    with snapshot_path.open(encoding="utf-8") as stream:
        for line_number, line in enumerate(stream, start=1):
            try:
                row = json.loads(line)
            except json.JSONDecodeError as exc:
                raise RuntimeError(f"Malformed JSONL at line {line_number}") from exc
            if not isinstance(row, dict):
                raise RuntimeError(f"Expected object at JSONL line {line_number}")
            rows.append(row)

    if not rows:
        raise RuntimeError("NYC adapter snapshot is empty")
    if summary.get("source_id") != SOURCE_ID or any(row.get("source_id") != SOURCE_ID for row in rows):
        raise RuntimeError("Source ID mismatch between snapshot and summary")
    if len(rows) != summary.get("records_written"):
        raise RuntimeError("Snapshot row count differs from summary records_written")
    payload_hash = hashlib.sha256(snapshot_path.read_bytes()).hexdigest()
    if payload_hash != summary.get("output_sha256"):
        raise RuntimeError("Snapshot SHA-256 differs from summary")
    if summary.get("external_or_production_writes") is not False:
        raise RuntimeError("Summary does not affirm zero external or production writes")
    if summary.get("retained_contact_fields") is not False:
        raise RuntimeError("Summary does not affirm structured contact fields were excluded")
    if not summary.get("public_jobs_portal_search_route_disallowed"):
        raise RuntimeError("Expected public portal query-based search route to be disallowed")

    observation_ids = [row.get("observation_id", "") for row in rows]
    if any(not value for value in observation_ids) or len(set(observation_ids)) != len(rows):
        raise RuntimeError("Observation IDs are blank or duplicated")
    if any(FORBIDDEN_STRUCTURED_CONTACT_FIELDS.intersection(row) for row in rows):
        raise RuntimeError("A structured contact field was retained")
    if any(row.get("application_url") != "" for row in rows):
        raise RuntimeError("A record-specific application URL was synthesized or retained")
    if any(row.get("application_url_status") != "no record-specific URL present in source; none synthesized" for row in rows):
        raise RuntimeError("Application URL caveat is missing or inconsistent")
    if any(not re.fullmatch(r"[0-9a-f]{64}", row.get("source_payload_sha256", "")) for row in rows):
        raise RuntimeError("A source payload hash is missing or malformed")
    if any(not row.get("source_job_id") or not row.get("source_posting_type") for row in rows):
        raise RuntimeError("A row is missing the source job ID or posting type")

    posting_type_counts = Counter(row["source_posting_type"] for row in rows)
    if dict(sorted(posting_type_counts.items())) != summary.get("posting_type_counts"):
        raise RuntimeError("Posting type counts differ from summary")
    source_id_counts = Counter(row["source_job_id"] for row in rows)
    if len(source_id_counts) != summary.get("distinct_source_job_ids"):
        raise RuntimeError("Distinct source job ID count differs from summary")
    if sum(count > 1 for count in source_id_counts.values()) != summary.get("repeated_source_job_id_values"):
        raise RuntimeError("Repeated source job ID groups differ from summary")
    pair_counts = Counter((row["source_job_id"], row["source_posting_type"]) for row in rows)
    if sum(count > 1 for count in pair_counts.values()) != summary.get("repeated_source_job_id_posting_type_pairs"):
        raise RuntimeError("Repeated source ID/posting type groups differ from summary")
    hash_counts = Counter(row["source_payload_sha256"] for row in rows)
    if sum(count > 1 for count in hash_counts.values()) != summary.get("repeated_full_payload_hash_groups"):
        raise RuntimeError("Repeated payload hash groups differ from summary")
    if summary.get("deduplication") != "none; every retrieval occurrence preserved, including repeated source IDs and equal payload hashes":
        raise RuntimeError("Duplicate-preservation policy changed")

    for row in rows:
        posting_type = row["source_posting_type"].casefold()
        if posting_type == "external":
            if row.get("application_portal_url") != PUBLIC_PORTAL:
                raise RuntimeError("External row lacks the official portal-level application entry")
        elif posting_type == "internal":
            if row.get("application_portal_url") != "":
                raise RuntimeError("Internal row received a public application URL")
        else:
            if row.get("application_route_status") != "posting_type_unrecognized; application route unresolved":
                raise RuntimeError("Unknown posting type lacks an unresolved-route status")

    page_rows = sum(int(page["row_count"]) for page in summary.get("pages", []))
    if page_rows != len(rows):
        raise RuntimeError("Recorded API page totals differ from normalized output rows")
    if summary.get("possibly_truncated_at_page_cap"):
        raise RuntimeError("Snapshot reports a page-cap truncation")

    record_test_ledger(
        args.date,
        len(rows),
        payload_hash,
        dict(sorted(posting_type_counts.items())),
        len(source_id_counts),
    )

    print(f"validation=passed date={args.date} records={len(rows)} sha256={payload_hash}")
    print(f"posting_types={dict(sorted(posting_type_counts.items()))}")
    print(f"distinct_source_job_ids={len(source_id_counts)} repeated_id_groups={sum(c > 1 for c in source_id_counts.values())}")
    print("structured_contact_fields=absent record_application_urls=blank duplicate_occurrences=preserved")
    print("api_refetch=false external_or_production_writes=false local_test_ledger_upsert=true")
    print(f"test_ledger_record={TEST_ID}")


if __name__ == "__main__":
    main()
