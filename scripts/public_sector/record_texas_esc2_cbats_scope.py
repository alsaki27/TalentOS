"""Record ESC2's CBATS historical participant cohort and scope separately."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
TEA_INDEX = "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites"
CBATS_PAGE = "https://www.esc2.net/apps/pages/job_vacancies"
ESC_EMPLOYMENT = "https://www.esc2.net/apps/pages/index.jsp?pREC_ID=2493220&type=d&uREC_ID=4073496"
DISTRICTS_PAGE = "https://www.esc2.net/apps/pages/districts_map"


def upsert(path: Path, key: str, record: dict[str, str]) -> None:
    with path.open(newline="", encoding="utf-8-sig") as stream:
        rows = list(csv.DictReader(stream))
        fields = list(rows[0])
    for row in rows:
        if row[key] == record[key]:
            row.update(record)
            break
    else:
        rows.append(record)
    with path.open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def main() -> None:
    routes = [
        {
            "source_id": "texas_esc2_cbats_consortium_job_board",
            "test_id": "PSJ-0203",
            "scope": "texas_region_2_cbats_school_employers",
            "source_type": "regional_public_school_consortium_job_board_lead",
            "career_url": CBATS_PAGE,
            "board_url": "",
            "employer": "Coastal Bend Application Tracking System (CBATS) participating district and charter employers; current members unknown",
            "name": "ESC Region 2 Coastal Bend Application Tracking System job vacancies",
            "coverage": "Official ESC2 job-vacancies page describes CBATS as a common online application system for participating districts and lists 17 school-system employers for the 2025-2026 school year. This is the latest dated cohort found; current participation and active posting count are unknown.",
            "status": "Official page and historical participant list confirmed via indexed ESC2 source; page contains posting content and was not requested. Exact external board destination and current participation unknown.",
            "limits": "17 is a historical 2025-2026 listed-participant cohort, not a current 2026-2027 participant or active-job denominator. The 41-district/7-charter regional service scope is separate.",
        },
        {
            "source_id": "texas_esc2_esc_employment_route",
            "test_id": "PSJ-0204",
            "scope": "texas_region_2_esc_employment",
            "source_type": "official_education_service_center_career_route",
            "career_url": ESC_EMPLOYMENT,
            "board_url": "",
            "employer": "Education Service Center Region 2",
            "name": "Education Service Center Region 2 employment route",
            "coverage": "ESC2 has a separate official Employment page for its own workforce. The regional employee path is distinct from CBATS, which facilitates applications for participating LEAs.",
            "status": "Official ESC employment page identified through indexed source; no page, application system, or listing route requested.",
            "limits": "One ESC employer career path; no board identity, vacancy count, or applicant-tracking provider verified.",
        },
    ]
    snapshot = {
        "reviewed_at_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "official_tea_index_url": TEA_INDEX,
        "tea_lead": {"lead_id": "TEA-JOBS-02", "region": "ESC02 Region 2 - Corpus Christi", "label": "Employment Page", "host": "www.esc2.net"},
        "official_cbats_page_url": CBATS_PAGE,
        "official_esc_employment_url": ESC_EMPLOYMENT,
        "official_district_directory_url": DISTRICTS_PAGE,
        "official_cbats_evidence": "ESC2 Job Vacancies page describes the Coastal Bend Applicant Tracking System consortium, says postings and hiring are the responsibility of each district, and lists 17 participants for the 2025-2026 school year. The board page itself was not requested.",
        "reported_regional_service_scope": {"independent_school_districts": 41, "charter_schools": 7, "source_url": ESC_EMPLOYMENT, "note": "Publisher-reported regional service scope, not CBATS membership."},
        "latest_dated_participant_cohort": {"school_year": "2025-2026", "listed_participant_count": 17, "source_url": CBATS_PAGE, "unit": "school-system employers as listed by ESC2", "current_cohort_status": "No 2026-2027 or current roster confirmed."},
        "robots_url": "https://www.esc2.net/robots.txt",
        "robots_http_status": 200,
        "robots_review": "User-agent: * disallows /apps/email/* and specifies Crawl-delay: 5 seconds. The official employment and job-vacancy paths are not listed as disallowed.",
        "possible_legacy_board_host_robots_url": "https://jobbank.esc2.net/robots.txt",
        "possible_legacy_board_host_robots_result": "Timed out after 10 seconds; host is not established as the current board destination and was not requested.",
        "terms_review": "No applicable automated-access or content-reuse permission established. The official job-vacancies page includes job-board content and was not fetched; no current board terms reviewed.",
        "routes": routes,
        "current_cbats_participant_denominator": None,
        "job_vacancies_page_requested": False,
        "job_board_destination_requested": False,
        "job_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "personal_registration_or_contact": False,
        "access_status": "No posting page requested. Hold any listing access/collection pending applicable terms and reuse authorization. Honor ESC2's five-second crawl delay for future authorized first-party requests.",
    }
    snapshot["routes"] = routes
    snapshot_path = DATA / f"source-snapshots/texas_esc2_cbats_scope_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    for route in routes:
        upsert(DATA / "public_sector_source_registry.csv", "source_id", {
            "source_id": route["source_id"],
            "scope": route["scope"],
            "source_type": route["source_type"],
            "official_source_url": route["career_url"],
            "source_vintage": f"TEA and ESC2 official source review {DATE}",
            "source_key_or_identifier": route["name"],
            "coverage_and_use": route["coverage"],
            "official_employer": route["employer"],
            "official_career_url": route["career_url"],
            "final_url": route["board_url"],
            "vendor_or_tenant": "CBATS common online application via PowerSchool platform; direct tenant URL not confirmed" if "cbats" in route["source_id"] else "ESC2 employer path; provider not confirmed",
            "fetch_status": route["status"],
            "parse_status": "Only official search-indexed aggregate scope and route descriptions retained; no job listing content fetched",
            "payload_evidence_status": "No job payload requested or retained",
            "crawl_rules_status": "ESC2 robots HTTP 200 disallows /apps/email/* and specifies five-second crawl delay. No board-host robots rules reviewed because current tenant URL is unresolved.",
            "schedule_viability_status": "No feed tested; content reuse authorization unresolved",
            "board_verification_status": route["status"],
            "provenance_or_caveat": route["limits"],
        })
        upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
            "test_id": route["test_id"],
            "test_date": DATE,
            "source_id": route["source_id"],
            "official_employer": route["employer"],
            "official_career_url": route["career_url"],
            "board_source_or_api_url": route["board_url"],
            "final_url": "",
            "vendor": "PowerSchool/CBATS platform reported; tenant not confirmed" if "cbats" in route["source_id"] else "Unconfirmed ESC2 employment route",
            "tenant": "CBATS; current tenant URL and 2026-2027 member list unknown" if "cbats" in route["source_id"] else "Education Service Center Region 2",
            "fetch_method": "Reviewed official TEA source lead and indexed ESC2 employment pages; fetched only ESC2 robots.txt. Did not request the job-vacancies page, board destination, or job listings/details.",
            "fetch_result": "ESC2 robots HTTP 200 disallows /apps/email/* and specifies five-second crawl delay. Possible historical jobbank.esc2.net robots request timed out; current target remains unknown.",
            "parse_result": route["status"],
            "job_payload_evidence": "No job posting data requested or retained",
            "crawl_rules_and_terms_review": "No board page requested. ESC2 robots allows the route subject to five-second delay; no automated reuse authorization established.",
            "schedule_viability": "Hold automated listing collection pending applicable terms and reuse authorization.",
            "board_verification_status": route["status"],
            "limits_or_next_action": route["limits"] + " Confirm the exact current board target and participant cohort before integration.",
        })

    print("esc2_cbats_latest_published_cohort=17_for_2025_2026; current=unknown")
    print("esc2_region_scope=41_isds_7_charters; not_cbats_denominator")
    print("esc2_job_vacancies_page_requested=false job_payloads_retained=0")


if __name__ == "__main__":
    main()
