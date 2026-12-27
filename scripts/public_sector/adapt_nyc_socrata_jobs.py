#!/usr/bin/env python3
"""Read a bounded NYC jobs Socrata snapshot into a local discovery-only JSONL.

No TalentOS database, import workflow, or external application is called. Every
returned source occurrence is retained; repeated IDs and exact payloads are not
collapsed. The output is a discovery artifact because the source has no
structured official application URL and its job_id is not a unique row key.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = ROOT / "data/public-sector"
API_URL = "https://data.cityofnewyork.us/resource/kpav-sd4t.json"
METADATA_URL = "https://data.cityofnewyork.us/api/views/kpav-sd4t.json"
ROBOTS_URL = "https://data.cityofnewyork.us/robots.txt"
DATASET_URL = "https://data.cityofnewyork.us/City-Government/Jobs-NYC-Postings/kpav-sd4t"
PUBLIC_JOBS_PORTAL_URL = "https://cityjobs.nyc.gov/"
TERMS_URL = "https://data.cityofnewyork.us/stories/s/Terms-of-Use/k9k7-3cje/"
FAQ_URL = "https://www.nyc.gov/opendata/get-started/FAQs"
USER_AGENT = "TalentOSPublicSectorInventory/1.0 (read-only source verification)"
MIN_INTERVAL_SECONDS = 1.1
MAX_PAGE_SIZE = 1000
MAX_PAGES = 10
SOURCE_ID = "nyc_open_data_jobs_kpav_sd4t"

EXPECTED_FIELDS = {
    "job_id", "agency", "posting_type", "number_of_positions", "business_title",
    "civil_service_title", "title_classification", "title_code_no", "level",
    "job_category", "full_time_part_time_indicator", "career_level",
    "salary_range_from", "salary_range_to", "salary_frequency", "work_location",
    "division_work_unit", "job_description", "minimum_qual_requirements",
    "preferred_skills", "additional_information", "to_apply", "hours_shift",
    "work_location_1", "recruitment_contact", "residency_requirement", "posting_date",
    "post_until", "posting_updated", "process_date",
}
REQUIRED_ROW_FIELDS = {"job_id", "agency", "posting_type"}

TEXT_FIELDS = [
    "agency", "posting_type", "number_of_positions", "business_title",
    "civil_service_title", "title_classification", "title_code_no", "level",
    "job_category", "full_time_part_time_indicator", "career_level",
    "salary_range_from", "salary_range_to", "salary_frequency", "work_location",
    "division_work_unit", "job_description", "minimum_qual_requirements",
    "preferred_skills", "additional_information", "to_apply", "hours_shift",
    "work_location_1", "residency_requirement",
]
DATE_FIELDS = ["posting_date", "post_until", "posting_updated", "process_date"]


def request_bytes(url: str, accept: str) -> tuple[bytes, dict[str, str], int]:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": accept})
    with urllib.request.urlopen(request, timeout=45) as response:
        body = response.read()
        return body, {key.lower(): value for key, value in response.headers.items()}, response.status


def check_access() -> tuple[int, int]:
    body, _, status = request_bytes(ROBOTS_URL, "text/plain")
    parser = urllib.robotparser.RobotFileParser()
    parser.set_url(ROBOTS_URL)
    parser.parse(body.decode("utf-8", "replace").splitlines())
    if not parser.can_fetch(USER_AGENT, API_URL):
        raise RuntimeError("Current NYC Open Data robots rules disallow the jobs API")
    if not parser.can_fetch(USER_AGENT, METADATA_URL):
        raise RuntimeError("Current NYC Open Data robots rules disallow dataset metadata")
    delay = parser.crawl_delay(USER_AGENT) or parser.crawl_delay("*") or 0
    return status, max(MIN_INTERVAL_SECONDS, float(delay))


def verify_registry_gate() -> tuple[str, str]:
    registry_path = DATA_DIR / "public_sector_source_registry.csv"
    with registry_path.open(newline="", encoding="utf-8-sig") as stream:
        registry = next((row for row in csv.DictReader(stream) if row["source_id"] == SOURCE_ID), None)
    if not registry:
        raise RuntimeError("NYC source is missing from the source registry")
    if not any(
        status in registry["board_verification_status"]
        for status in ("feed_confirmed_discovery_only", "read_only_local_discovery_adapter")
    ):
        raise RuntimeError("NYC source registry does not mark this source discovery-feed eligible")
    ledger_path = DATA_DIR / "public_sector_board_test_ledger.csv"
    with ledger_path.open(newline="", encoding="utf-8-sig") as stream:
        ledger = next((row for row in csv.DictReader(stream) if row["source_id"] == SOURCE_ID), None)
    terms_basis = ledger["crawl_rules_and_terms_review"].lower() if ledger else ""
    if not ledger or not any(marker in terms_basis for marker in ("permit public use", "do not prohibit this read")):
        raise RuntimeError("NYC source ledger lacks the reviewed terms basis for this read")
    if "no application url field" not in ledger["job_payload_evidence"].lower():
        raise RuntimeError("NYC source ledger no longer records the missing application URL caveat")
    return registry["official_source_url"], ledger["crawl_rules_and_terms_review"]


def verify_portal_review(max_age_days: int = 7) -> dict:
    reviews = sorted((DATA_DIR / "source-snapshots").glob("cityjobs_nyc_access_review_*.json"))
    if not reviews:
        raise RuntimeError("No current robots review exists for the official City Jobs portal")
    review = json.loads(reviews[-1].read_text(encoding="utf-8"))
    retrieved = datetime.fromisoformat(review["retrieved_at_utc"])
    age = datetime.now(timezone.utc) - retrieved
    if age.total_seconds() > max_age_days * 86400:
        raise RuntimeError("City Jobs portal robots review is older than seven days; refresh before using portal links")
    paths = review.get("path_checks", {})
    if not paths.get("portal_homepage") or not paths.get("known_posting_detail_route"):
        raise RuntimeError("Current City Jobs robots rules disallow its public portal or detail route")
    if paths.get("job_search_query_route"):
        raise RuntimeError("Expected City Jobs robots to disallow its query-based search route")
    return review


def fetch_json(url: str, interval: float, last_request: float | None) -> tuple[dict | list, dict[str, str], float, int]:
    if last_request is not None:
        time.sleep(max(0.0, interval - (time.monotonic() - last_request)))
    for attempt in range(4):
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                body = response.read()
                payload = json.loads(body)
                return payload, {key.lower(): value for key, value in response.headers.items()}, time.monotonic(), len(body)
        except urllib.error.HTTPError as exc:
            if exc.code != 429 or attempt == 3:
                raise
            retry_after = exc.headers.get("Retry-After", "")
            try:
                wait = max(interval, float(retry_after))
            except ValueError:
                wait = max(interval, interval * (2**attempt))
            time.sleep(wait)
    raise RuntimeError("unreachable retry state")


def source_hash(row: dict) -> str:
    published_fields = {key: row.get(key) for key in EXPECTED_FIELDS}
    encoded = json.dumps(published_fields, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def normalize_row(row: dict, run_id: str, offset: int, index: int) -> dict:
    system_row_id = str(row.get(":id") or "")
    posting_type = str(row.get("posting_type") or "")
    if posting_type.casefold() == "external":
        application_portal_url = PUBLIC_JOBS_PORTAL_URL
        application_route_status = "public_portal_entry_only; search by source job ID where source instructions say; direct posting URL unavailable"
    elif posting_type.casefold() == "internal":
        application_portal_url = ""
        application_route_status = "internal_posting; official FAQ directs current City employees to NYCAPS ESS; direct posting URL unavailable"
    else:
        application_portal_url = ""
        application_route_status = "posting_type_unrecognized; application route unresolved"
    record = {
        "observation_id": f"{SOURCE_ID}:{run_id}:{offset}:{index}",
        "source_id": SOURCE_ID,
        "source_dataset_url": DATASET_URL,
        "source_api_url": API_URL,
        "source_job_id": str(row.get("job_id") or ""),
        "source_posting_type": posting_type,
        "source_payload_sha256": source_hash(row),
        "source_system_row_id": system_row_id,
        "source_system_created_at": str(row.get(":created_at") or ""),
        "source_system_updated_at": str(row.get(":updated_at") or ""),
        "observation_identity_status": (
            "Socrata_system_row_id_observed_but_requisition_identity_unresolved"
            if system_row_id else
            "no_stable_source_row_id_returned; retrieval_occurrence_id_only; requisition_identity_unresolved"
        ),
        "employer": "City of New York",
        "employer_department": str(row.get("agency") or ""),
        "application_url": "",
        "application_url_status": "no record-specific URL present in source; none synthesized",
        "application_portal_url": application_portal_url,
        "application_route_status": application_route_status,
        "retrieved_at_utc": run_id,
    }
    for field in TEXT_FIELDS + DATE_FIELDS:
        value = row.get(field)
        record[field] = "" if value is None else str(value)
    return record


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--page-size", type=int, default=MAX_PAGE_SIZE)
    parser.add_argument("--max-pages", type=int, default=3)
    parser.add_argument("--output-date", default=datetime.now(timezone.utc).date().isoformat())
    args = parser.parse_args()
    if not 1 <= args.page_size <= MAX_PAGE_SIZE:
        parser.error(f"--page-size must be between 1 and {MAX_PAGE_SIZE}")
    if not 1 <= args.max_pages <= MAX_PAGES:
        parser.error(f"--max-pages must be between 1 and {MAX_PAGES}")

    attribution_source, terms_review = verify_registry_gate()
    portal_review = verify_portal_review()
    robots_status, interval = check_access()
    run_id = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    last_request = None
    metadata_payload, metadata_headers, last_request, metadata_bytes = fetch_json(METADATA_URL, interval, last_request)
    columns = {
        column.get("fieldName")
        for column in metadata_payload.get("columns", [])
        if column.get("fieldName")
    }
    if columns != EXPECTED_FIELDS:
        missing = sorted(EXPECTED_FIELDS - columns)
        added = sorted(columns - EXPECTED_FIELDS)
        raise RuntimeError(f"NYC dataset schema drift; missing={missing}, added={added}")
    if "application_url" in columns or "application_uri" in columns:
        raise RuntimeError("NYC dataset schema changed; review the new application link field before adapting")

    output_rows = []
    page_reports = []
    last_modified = None
    for page in range(args.max_pages):
        offset = page * args.page_size
        params = {"$limit": str(args.page_size), "$offset": str(offset)}
        url = f"{API_URL}?{urllib.parse.urlencode(params)}"
        payload, headers, last_request, response_bytes = fetch_json(url, interval, last_request)
        if not isinstance(payload, list) or any(not isinstance(row, dict) for row in payload):
            raise RuntimeError("NYC API response was not a JSON array of objects")
        for row in payload:
            returned_fields = {key for key in row if not key.startswith(":")}
            if returned_fields - columns or REQUIRED_ROW_FIELDS - returned_fields:
                raise RuntimeError(
                    "NYC row fields differ from metadata; "
                    f"missing_required={sorted(REQUIRED_ROW_FIELDS - returned_fields)}, added={sorted(returned_fields - columns)}"
                )
        output_rows.extend(
            normalize_row(row, run_id, offset, index)
            for index, row in enumerate(payload)
        )
        last_modified = headers.get("last-modified", last_modified)
        page_reports.append({"offset": offset, "row_count": len(payload), "bytes": response_bytes})
        if len(payload) < args.page_size:
            break

    duplicate_id_counts = Counter(row["source_job_id"] for row in output_rows)
    duplicate_pair_counts = Counter((row["source_job_id"], row["source_posting_type"]) for row in output_rows)
    duplicate_hash_counts = Counter(row["source_payload_sha256"] for row in output_rows)
    output_dir = DATA_DIR / "source-snapshots"
    output_dir.mkdir(parents=True, exist_ok=True)
    jsonl_path = output_dir / f"nyc_jobs_discovery_{args.output_date}.jsonl"
    with jsonl_path.open("w", encoding="utf-8", newline="\n") as stream:
        for row in output_rows:
            stream.write(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n")
    output_sha256 = hashlib.sha256(jsonl_path.read_bytes()).hexdigest()

    summary = {
        "source_id": SOURCE_ID,
        "source_dataset_url": DATASET_URL,
        "source_api_url": API_URL,
        "source_terms_url": TERMS_URL,
        "source_faq_url": FAQ_URL,
        "public_jobs_portal_url": PUBLIC_JOBS_PORTAL_URL,
        "public_jobs_portal_robots_review": str(portal_review["robots_snapshot"]),
        "public_jobs_portal_search_route_disallowed": not portal_review["path_checks"]["job_search_query_route"],
        "source_attribution": attribution_source,
        "terms_review_basis": terms_review,
        "retrieved_at_utc": run_id,
        "robots_url": ROBOTS_URL,
        "robots_status": robots_status,
        "robots_allowed_metadata_and_api": True,
        "minimum_request_interval_seconds": interval,
        "metadata_response_last_modified": metadata_headers.get("last-modified", ""),
        "metadata_response_bytes": metadata_bytes,
        "data_response_last_modified": last_modified or "",
        "dataset_rows_as_cataloged": metadata_payload.get("metadata", {}).get("rowCount"),
        "pages": page_reports,
        "records_written": len(output_rows),
        "distinct_source_job_ids": len(duplicate_id_counts),
        "repeated_source_job_id_values": sum(count > 1 for count in duplicate_id_counts.values()),
        "repeated_source_job_id_posting_type_pairs": sum(count > 1 for count in duplicate_pair_counts.values()),
        "repeated_full_payload_hash_groups": sum(count > 1 for count in duplicate_hash_counts.values()),
        "socrata_system_row_ids_observed": sum(bool(row["source_system_row_id"]) for row in output_rows),
        "distinct_socrata_system_row_ids": len({row["source_system_row_id"] for row in output_rows if row["source_system_row_id"]}),
        "posting_type_counts": dict(sorted(Counter(row["source_posting_type"] for row in output_rows).items())),
        "possibly_truncated_at_page_cap": bool(
            len(page_reports) == args.max_pages and page_reports[-1]["row_count"] == args.page_size
        ),
        "application_url_status": "source schema has no record-specific application URL; application_url stays blank; an official portal-level URL is recorded for external postings only",
        "application_portal_counts": dict(sorted(Counter(row["application_route_status"] for row in output_rows).items())),
        "deduplication": "none; every retrieval occurrence preserved, including repeated source IDs and equal payload hashes",
        "output_file": str(jsonl_path.relative_to(ROOT)),
        "output_sha256": output_sha256,
        "retained_contact_fields": False,
        "external_or_production_writes": False,
    }
    summary_path = output_dir / f"nyc_jobs_adapter_summary_{args.output_date}.json"
    summary_path.write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
