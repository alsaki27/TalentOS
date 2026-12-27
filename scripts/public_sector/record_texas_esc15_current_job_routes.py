"""Record ESC15's current district board and separate ESC employment route."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
TEA_INDEX = "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites"
EMPLOYMENT_PAGE = "https://www.esc15.net/about-us/employment-opportunities"
DISTRICT_BOARD = "https://esc15jobboard.goodbyetopaper.com/"
ESC_CAREERS = "https://portals15.ascendertx.com/CareerPortal/home?distid=226950"
ROUTES = [
    {
        "source_id": "texas_esc15_regional_goodbyetopaper_job_board",
        "test_id": "PSJ-0212",
        "scope": "texas_region_15_district_pooled_applicant_tracking",
        "source_type": "regional_public_school_district_job_board_lead",
        "name": "ESC Region 15 Regional District Job Board",
        "board_url": DISTRICT_BOARD,
        "vendor": "GoodbyeToPaper, per official ESC15 page",
        "employer": "Participating Region 15 school districts; names and count not published in reviewed evidence",
        "coverage": "ESC15's official employment page links the Regional District Job Board and describes one common application for districts participating in its pooled applicant tracking system.",
        "status": "Official link confirmed. Destination robots returned HTTP 404; no board page requested and no access permission inferred.",
        "limits": "No participating district roster or denominator established. Official service area and pooled-system participation are distinct frames.",
    },
    {
        "source_id": "texas_esc15_esc_ascender_career_portal",
        "test_id": "PSJ-0213",
        "scope": "texas_region_15_esc_employment",
        "source_type": "official_education_service_center_career_route",
        "name": "ESC Region 15 Job Opportunities via Ascender CareerPortal",
        "board_url": ESC_CAREERS,
        "vendor": "Ascender CareerPortal; official ESC15 link and tenant query parameter",
        "employer": "Education Service Center Region 15",
        "coverage": "ESC15's official employment page links a separate ESC Region 15 Job Opportunities CareerPortal route.",
        "status": "Official link confirmed. Ascender host robots returned HTTP 404; portal not requested and no access permission inferred.",
        "limits": "One ESC employer path, separate from the participating-district GoodByeToPaper pool.",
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
        "tea_lead": {"lead_id": "TEA-JOBS-17", "region": "ESC15 Region 15 - San Angelo", "label": "Employment Page", "host": "www.esc15.net"},
        "official_employment_page_url": EMPLOYMENT_PAGE,
        "employment_page_http_status": 200,
        "employment_page_sha256": "A4F282DE0DB2DE6172BD36DC5AAD289744EB247251BD6488073105B5DE402526",
        "employment_page_bytes": 74567,
        "official_outbound_routes": [
            {"label": "Regional District Job Board", "url": DISTRICT_BOARD},
            {"label": "ESC Region 15 Job Opportunities", "url": ESC_CAREERS},
        ],
        "district_board_description": "One central location for districts to post open positions; pooled applicant tracking permits applicants to select participating districts. Participant names/count were not published in reviewed evidence.",
        "legacy_search_result_candidate": {"url": "https://jobs.esc15.net/", "status": "Older indexed result, crawled 1.2 years ago; not linked from current official employment page and not accepted as current route."},
        "esc15_robots_url": "https://www.esc15.net/robots.txt",
        "esc15_robots_http_status": 200,
        "esc15_robots_review": "User-agent: * specifies Crawl-delay: 5 seconds. Official employment path is not disallowed.",
        "district_board_robots_url": "https://esc15jobboard.goodbyetopaper.com/robots.txt",
        "district_board_robots_http_status": 404,
        "district_board_robots_review": "HTTP 404; no access permission inferred.",
        "ascender_robots_url": "https://portals15.ascendertx.com/robots.txt",
        "ascender_robots_http_status": 404,
        "ascender_robots_review": "HTTP 404; no access permission inferred.",
        "old_jobs_host_robots_url": "https://jobs.esc15.net/robots.txt",
        "old_jobs_host_robots_result": "HTTP 200 returned text/html document rather than a robots file; not treated as usable robots rules or current route evidence.",
        "terms_review": "No route-specific automated access or content-reuse authorization established.",
        "routes": ROUTES,
        "current_district_participant_denominator": None,
        "job_board_pages_requested": False,
        "job_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "personal_registration_or_contact": False,
        "access_status": "No board or career portal page requested. Both current destination robots endpoints returned HTTP 404; no access permission inferred. Hold automated listing collection pending valid robots, terms, and permission review.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc15_current_job_routes_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    for route in ROUTES:
        upsert(DATA / "public_sector_source_registry.csv", "source_id", {
            "source_id": route["source_id"],
            "scope": route["scope"],
            "source_type": route["source_type"],
            "official_source_url": EMPLOYMENT_PAGE,
            "source_vintage": f"TEA and ESC15 official employment-route review {DATE}",
            "source_key_or_identifier": route["name"],
            "coverage_and_use": route["coverage"],
            "official_employer": route["employer"],
            "official_career_url": EMPLOYMENT_PAGE,
            "final_url": route["board_url"],
            "vendor_or_tenant": route["vendor"],
            "fetch_status": route["status"],
            "parse_status": "Official outbound route and aggregate service description only; destination not opened",
            "payload_evidence_status": "No job payload requested or retained",
            "crawl_rules_status": "ESC15 first-party robots specifies five-second crawl delay; current GoodByeToPaper and Ascender destination robots returned HTTP 404. The old jobs.esc15.net robots path returned HTML, not robots rules.",
            "schedule_viability_status": "Held; destination robots and content-reuse permission unresolved",
            "board_verification_status": route["status"],
            "provenance_or_caveat": route["limits"],
        })
        upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
            "test_id": route["test_id"],
            "test_date": DATE,
            "source_id": route["source_id"],
            "official_employer": route["employer"],
            "official_career_url": EMPLOYMENT_PAGE,
            "board_source_or_api_url": route["board_url"],
            "final_url": "",
            "vendor": route["vendor"],
            "tenant": route["name"],
            "fetch_method": "Fetched ESC15 robots.txt and official employment overview under five-second crawl delay; extracted only the two outbound route links. Checked only destination robots files. Did not request board or CareerPortal pages.",
            "fetch_result": "Official employment page HTTP 200. Current GoodByeToPaper and Ascender robots endpoints returned HTTP 404. Older jobs.esc15.net robots returned HTML, not rules.",
            "parse_result": route["status"],
            "job_payload_evidence": "No job posting data requested or retained",
            "crawl_rules_and_terms_review": "ESC15 robots specifies five-second delay. Destination robots files returned 404; no access permission inferred. No reuse authorization established.",
            "schedule_viability": "No automated collection pending successful destination access/terms review.",
            "board_verification_status": route["status"],
            "limits_or_next_action": route["limits"],
        })

    print("esc15_current_routes=GoodbyeToPaper_district_pool_and_Ascender_ESC_portal")
    print("esc15_current_destination_robots=404_for_both; no_access_permission_inferred")
    print("esc15_pages_requested=false job_payloads_retained=0 participant_denominator=unknown")


if __name__ == "__main__":
    main()
