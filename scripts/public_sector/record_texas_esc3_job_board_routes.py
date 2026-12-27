"""Record ESC3's separate ESC and regional district job-board routes."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
TEA_INDEX = "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites"
ESC3_EMPLOYMENT = "https://www.esc3.net/221669_2"
ESC3_BOARD = "https://esc3.schoolspring.com/"
DISTRICT_BOARD = "https://jobs.esc3.net/"
PERSONNEL_SERVICES = "https://esc3.net/261209_2"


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
            "source_id": "texas_esc3_esc_schoolspring_board",
            "test_id": "PSJ-0201",
            "scope": "texas_region_3_esc_employment",
            "source_type": "official_education_service_center_career_route",
            "name": "ESC3 Employment Opportunities via SchoolSpring",
            "board_url": ESC3_BOARD,
            "vendor": "SchoolSpring tenant esc3.schoolspring.com",
            "employer": "Education Service Center Region 3",
            "coverage": "Official ESC3 Employment Home links this separate ESC employment route. No vacancy, participating-employer roster, or board completeness data was requested or retained.",
            "status": "Official employment-page anchor confirmed; tenant robots HTTP 200 has no disallow directives. No board page requested; reuse authorization remains unresolved.",
            "limits": "One ESC3 employer route, separate from the Region 3 District Employment board. No participant count implied.",
        },
        {
            "source_id": "texas_esc3_regional_district_job_board",
            "test_id": "PSJ-0202",
            "scope": "texas_region_3_school_district_jobs",
            "source_type": "regional_public_school_district_job_board_lead",
            "name": "Region 3 District Employment Opportunities job board",
            "board_url": DISTRICT_BOARD,
            "vendor": "jobs.esc3.net; underlying technology not confirmed",
            "employer": "School districts and education employers hiring through the Region 3 district board; participant roster/count unknown",
            "coverage": "Official ESC3 Employment Home links the Region 3 District Employment Opportunities board. ESC3's public Personnel Services page says participating districts may post vacancies; complete service details require ConTracks+ login.",
            "status": "Official board anchor confirmed; jobs.esc3.net robots HTTP 200 returned no disallow directives. No board or posting page requested; reuse authorization unresolved.",
            "limits": "No participating-district roster or count established. Do not treat search-indexed postings or locked ConTracks+ details as a completeness denominator.",
        },
    ]
    snapshot = {
        "reviewed_at_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "official_tea_index_url": TEA_INDEX,
        "tea_lead": {"lead_id": "TEA-JOBS-03", "region": "ESC03 Region 3 - Victoria", "label": "Employment Page", "host": "www.esc3.net"},
        "official_employment_page_url": ESC3_EMPLOYMENT,
        "employment_page_http_status": 200,
        "employment_page_sha256": "E959119CDA2FB9B7F3A30E14F23C48473DE865DF24DE5F445AF39FB12CD1EBEA",
        "employment_page_bytes": 169426,
        "employment_page_links": [
            {"label": "ESC3 Employment Opportunities", "url": ESC3_BOARD},
            {"label": "Region 3 District Employment Opportunities", "url": DISTRICT_BOARD},
            {"label": "SchoolSpring Job Search", "url": "https://www.schoolspring.com/"},
        ],
        "personnel_services_info_url": PERSONNEL_SERVICES,
        "personnel_service_scope_evidence": "Official ESC3 Personnel Services page describes a regional consortium job board with unlimited vacancy postings as a service to participating districts and points to ConTracks+ for full service details. Participant names/count not publicly established in this review.",
        "esc3_robots_url": "https://www.esc3.net/robots.txt",
        "esc3_robots_http_status": 200,
        "esc3_robots_review": "User-agent: * disallows /admin, /*lesson_plan, /userFiles and specifies Crawl-delay: 5 seconds. Employment home path is not disallowed.",
        "esc3_schoolspring_robots_url": "https://esc3.schoolspring.com/robots.txt",
        "esc3_schoolspring_robots_http_status": 200,
        "esc3_schoolspring_robots_body": "No user-agent or disallow directives.",
        "district_board_robots_url": "https://jobs.esc3.net/robots.txt",
        "district_board_robots_http_status": 200,
        "district_board_robots_body": "Robots documentation comment only; no user-agent or disallow directives.",
        "terms_review": "No route-specific terms or automated reuse authorization established. Robots rules do not provide content-reuse permission.",
        "routes": routes,
        "participant_denominator": None,
        "job_board_pages_requested": False,
        "job_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "personal_registration_or_contact": False,
        "access_status": "Hold automated collection pending applicable terms or explicit reuse permission; honor ESC3's five-second robots crawl delay for any later authorized first-party page request. No board listings or job details requested.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc3_job_board_routes_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    for route in routes:
        upsert(DATA / "public_sector_source_registry.csv", "source_id", {
            "source_id": route["source_id"],
            "scope": route["scope"],
            "source_type": route["source_type"],
            "official_source_url": ESC3_EMPLOYMENT,
            "source_vintage": f"TEA and ESC3 official route/access review {DATE}",
            "source_key_or_identifier": route["name"],
            "coverage_and_use": route["coverage"],
            "official_employer": route["employer"],
            "official_career_url": ESC3_EMPLOYMENT,
            "final_url": route["board_url"],
            "vendor_or_tenant": route["vendor"],
            "fetch_status": route["status"],
            "parse_status": "Official landing-page anchor and scope evidence only; no board roster or posting content reviewed",
            "payload_evidence_status": "No job payload requested or retained",
            "crawl_rules_status": "ESC3 robots HTTP 200 specifies five-second crawl delay and disallows selected sensitive paths. SchoolSpring tenant and jobs.esc3.net robots HTTP 200 show no disallow directives. No reuse permission inferred.",
            "schedule_viability_status": "No feed tested; hold pending applicable terms or explicit authorization",
            "board_verification_status": route["status"],
            "provenance_or_caveat": route["limits"],
        })
        upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
            "test_id": route["test_id"],
            "test_date": DATE,
            "source_id": route["source_id"],
            "official_employer": route["employer"],
            "official_career_url": ESC3_EMPLOYMENT,
            "board_source_or_api_url": route["board_url"],
            "final_url": "",
            "vendor": route["vendor"],
            "tenant": route["name"],
            "fetch_method": "Fetched only ESC3 robots.txt, linked SchoolSpring and job-host robots.txt files, and ESC3 Employment Home after honoring the five-second crawl delay. Parsed only employment-route anchors; did not request either board or any posting/detail page.",
            "fetch_result": "ESC3 employment page HTTP 200 links both routes. SchoolSpring and jobs.esc3.net robots HTTP 200 provide no disallow directives.",
            "parse_result": route["status"],
            "job_payload_evidence": "No job posting data requested or retained",
            "crawl_rules_and_terms_review": "ESC3 robots specifies five-second delay. Board hosts have no disallow directives. No applicable content-reuse authorization established.",
            "schedule_viability": "Hold automated collection pending terms or explicit permission.",
            "board_verification_status": route["status"],
            "limits_or_next_action": route["limits"] + " Confirm the participant roster/denominator and reuse rights before listing ingestion.",
        })

    print("esc3_employment_routes_confirmed=2")
    print("esc3_participating_employers=unknown")
    print("esc3_job_boards_requested=false job_payloads_retained=0")


if __name__ == "__main__":
    main()
