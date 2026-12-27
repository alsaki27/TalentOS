"""Record ESC18's district consortium and ESC-only SchoolSpring routes."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
TEA_INDEX = "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites"
JOB_BOARD_PAGE = "https://www.esc18.net/job-board"
DISTRICT_BOARD = "https://region18.schoolspring.com/"
ESC_BOARD = "https://esc18.schoolspring.com/"
ROUTES = [
    {
        "source_id": "texas_esc18_region18_schoolspring_consortium",
        "test_id": "PSJ-0214",
        "scope": "texas_region_18_school_consortium_jobs",
        "source_type": "regional_public_school_consortium_job_board_lead",
        "name": "Region 18 Consortium Job Board",
        "board_url": DISTRICT_BOARD,
        "vendor": "SchoolSpring tenant region18.schoolspring.com",
        "employer": "Region 18 member districts plus some small nonmember districts; participants/count unknown",
        "coverage": "ESC18's official Job Board page links this SchoolSpring tenant and says it carries professional/certified and support opportunities from consortium member districts plus some small nonmember districts and administrative education positions across Texas.",
        "status": "Official outbound link confirmed; tenant robots HTTP 200 allows wildcard paths. Board page not requested; reuse authorization unresolved.",
        "limits": "Member and nonmember employer rosters, unique legal-employer denominator, and completeness are unknown. The service area alone is not a board denominator.",
    },
    {
        "source_id": "texas_esc18_esc_schoolspring_board",
        "test_id": "PSJ-0215",
        "scope": "texas_region_18_esc_employment",
        "source_type": "official_education_service_center_career_route",
        "name": "Region 18 Education Service Center Job Board",
        "board_url": ESC_BOARD,
        "vendor": "SchoolSpring tenant esc18.schoolspring.com",
        "employer": "Education Service Center Region 18",
        "coverage": "The official ESC18 Job Board page links a separate SchoolSpring tenant for Region 18 Education Service Center jobs.",
        "status": "Official outbound link confirmed; tenant robots HTTP 200 allows wildcard paths. Board page not requested; reuse authorization unresolved.",
        "limits": "One ESC employer route, separate from the member/nonmember district consortium board.",
    },
]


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
    snapshot = {
        "reviewed_at_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "official_tea_index_url": TEA_INDEX,
        "tea_lead": {"lead_id": "TEA-JOBS-20", "region": "ESC18 Region 18 - Midland", "label": "Employment Page", "host": "www.esc18.net"},
        "official_job_board_page_url": JOB_BOARD_PAGE,
        "job_board_page_http_status": 200,
        "job_board_page_sha256": "1D6391B60EA800CBAC7E46E796E1876E329E03C14AD77045BDFB176EB9967906",
        "job_board_page_bytes": 220714,
        "official_board_links": [
            {"label": "Region 18 Consortium Job Board", "url": DISTRICT_BOARD},
            {"label": "Region 18 Education Service Center Job Board", "url": ESC_BOARD},
        ],
        "consortium_scope_evidence": "ESC18 says the regional board includes professional/certified and support staff openings from member districts, some small nonmember districts, and administrative openings at various Texas education entities.",
        "esc18_robots_url": "https://www.esc18.net/robots.txt",
        "esc18_robots_http_status": 200,
        "esc18_robots_review": "User-agent: * disallows /admin, /*lesson_plan, and /userFiles; Crawl-delay: 5 seconds. /job-board is not disallowed.",
        "district_board_robots_url": "https://region18.schoolspring.com/robots.txt",
        "district_board_robots_http_status": 200,
        "district_board_robots_body": "User-agent: *\\nDisallow: (empty)",
        "esc_board_robots_url": "https://esc18.schoolspring.com/robots.txt",
        "esc_board_robots_http_status": 200,
        "esc_board_robots_body": "User-agent: *\\nDisallow: (empty)",
        "terms_review": "No route-specific content reuse or automated collection authorization established. Robots allowance does not grant reuse permission.",
        "routes": ROUTES,
        "participant_denominator": None,
        "job_board_pages_requested": False,
        "job_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "personal_registration_or_contact": False,
        "access_status": "No board page requested. Hold automated listing collection pending applicable terms or explicit authorization; honor ESC18's five-second first-party crawl delay for any later approved request.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc18_schoolspring_routes_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    for route in ROUTES:
        upsert(DATA / "public_sector_source_registry.csv", "source_id", {
            "source_id": route["source_id"],
            "scope": route["scope"],
            "source_type": route["source_type"],
            "official_source_url": JOB_BOARD_PAGE,
            "source_vintage": f"TEA and ESC18 official route/access review {DATE}",
            "source_key_or_identifier": route["name"],
            "coverage_and_use": route["coverage"],
            "official_employer": route["employer"],
            "official_career_url": JOB_BOARD_PAGE,
            "final_url": route["board_url"],
            "vendor_or_tenant": route["vendor"],
            "fetch_status": route["status"],
            "parse_status": "Official route anchor and scope statement only; no job-board or posting content requested",
            "payload_evidence_status": "No job payload requested or retained",
            "crawl_rules_status": "ESC18 robots specifies five-second crawl delay and disallows selected sensitive paths; both SchoolSpring tenant robots files allow wildcard paths. No reuse permission inferred.",
            "schedule_viability_status": "No feed tested; reuse authorization unresolved",
            "board_verification_status": route["status"],
            "provenance_or_caveat": route["limits"],
        })
        upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
            "test_id": route["test_id"],
            "test_date": DATE,
            "source_id": route["source_id"],
            "official_employer": route["employer"],
            "official_career_url": JOB_BOARD_PAGE,
            "board_source_or_api_url": route["board_url"],
            "final_url": "",
            "vendor": route["vendor"],
            "tenant": route["name"],
            "fetch_method": "Fetched only ESC18 robots.txt, Job Board overview after the five-second crawl delay, and the two exact SchoolSpring tenant robots.txt files. Extracted route links only; did not request either board or any posting/detail page.",
            "fetch_result": "Official ESC18 job page HTTP 200 links both tenants; both tenant robots endpoints HTTP 200 with empty Disallow.",
            "parse_result": route["status"],
            "job_payload_evidence": "No job posting data requested or retained",
            "crawl_rules_and_terms_review": "ESC18 robots specifies five-second crawl delay. SchoolSpring tenant robots files allow wildcard paths. No automated reuse authorization established.",
            "schedule_viability": "Hold automated collection pending applicable terms or explicit permission.",
            "board_verification_status": route["status"],
            "limits_or_next_action": route["limits"],
        })

    print("esc18_schoolspring_routes=2; district_and_ESC_tenants_separate")
    print("esc18_board_participant_denominator=unknown; nonmember inclusion noted")
    print("esc18_board_pages_requested=false job_payloads_retained=0")


if __name__ == "__main__":
    main()
