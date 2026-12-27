"""Record ESC13's current job-board lead and separate TEA/career routes."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
TEA_INDEX = "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites"
JOB_BOARD = "https://jobboard.esc13.net/"
ESC_CAREERS = "https://esc13.net/careers"
WHO_WE_SERVE = "https://esc13.net/who-we-serve"
ROUTES = [
    {
        "source_id": "texas_esc13_regional_job_board",
        "test_id": "PSJ-0210",
        "scope": "texas_region_13_regional_school_jobs",
        "source_type": "regional_public_school_district_and_charter_job_board_lead",
        "name": "Region 13 Job Board",
        "career_url": JOB_BOARD,
        "board_url": JOB_BOARD,
        "vendor": "Region 13 branded WordPress job-board host; underlying provider not confirmed",
        "employer": "Region 13 ESC plus district and charter employers shown by board; current participant cohort unknown",
        "coverage": "Officially indexed Region 13 Job Board describes employment opportunities across the region and an ESC Region 13 Human Resources Co-op. Current board participants, legal-employer coverage, and completeness are unknown.",
        "status": "Branded job-board route surfaced in official Region 13 search results; robots HTTP 200 disallows /wp-admin/ only. The posting board was not opened; no reuse authorization established.",
        "limits": "Do not treat live-search page totals or employer cards as a unique employer denominator. Current relationship to TEA's older www4.esc13.net leads is unverified.",
    },
    {
        "source_id": "texas_esc13_esc_careers",
        "test_id": "PSJ-0211",
        "scope": "texas_region_13_esc_employment",
        "source_type": "official_education_service_center_career_route",
        "name": "ESC Region 13 Careers",
        "career_url": ESC_CAREERS,
        "board_url": ESC_CAREERS,
        "vendor": "ESC13 first-party careers page; application provider not confirmed",
        "employer": "Education Service Center Region 13",
        "coverage": "Official ESC13 Careers page covers the ESC employer path and directs jobseekers for district/charter jobs to the separate Who We Serve page.",
        "status": "Official ESC careers route confirmed in search results; root robots file has no path disallow rule. No application or posting page requested.",
        "limits": "One ESC employer path only; separate from regional district/charter board participation.",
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
        "tea_leads": [
            {"lead_id": "TEA-JOBS-14", "label": "Opportunities at School Districts", "visible_host": "www4.esc13.net", "exact_target_url": None},
            {"lead_id": "TEA-JOBS-15", "label": "Opportunities at Charter Schools", "visible_host": "www4.esc13.net", "exact_target_url": None},
        ],
        "current_job_board_url": JOB_BOARD,
        "official_esc_careers_url": ESC_CAREERS,
        "official_who_we_serve_url": WHO_WE_SERVE,
        "current_job_board_found_by": "Officially indexed Region 13 Job Board page on jobboard.esc13.net; direct linking path from current ESC13 careers page not verified.",
        "reported_regional_service_scope": {"public_school_districts": 53, "charter_schools": 27, "institutions_of_higher_education": 8, "private_schools": 18, "source_url": WHO_WE_SERVE},
        "scope_frame_note": "Only the publisher-reported 53 public school districts and 27 charter schools are carried as separate public education scope frames. Higher-education institution public/private status is unresolved; private schools are out of public-employer scope.",
        "legacy_host_mapping_status": "The TEA index preserves www4.esc13.net as the visible host for separate district and charter opportunity labels. The current branded board is jobboard.esc13.net; no redirect, current official outbound link, or equivalence evidence was established.",
        "esc13_robots_url": "https://esc13.net/robots.txt",
        "esc13_robots_http_status": 200,
        "esc13_robots_review": "User-agent: * with no Disallow directives; no crawl delay specified.",
        "job_board_robots_url": "https://jobboard.esc13.net/robots.txt",
        "job_board_robots_http_status": 200,
        "job_board_robots_review": "User-agent: * disallows /wp-admin/ and allows /wp-admin/admin-ajax.php; public board routes are not disallowed.",
        "www4_robots_url": "https://www4.esc13.net/robots.txt",
        "www4_robots_http_status": 200,
        "www4_robots_review": "User-agent: * with no Disallow directives; exact legacy page path unknown.",
        "terms_review": "No route-specific automated access or content-reuse authorization established. Robots allowance does not grant listing reuse.",
        "routes": ROUTES,
        "participant_denominator": None,
        "job_board_pages_requested": False,
        "job_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "personal_registration_or_contact": False,
        "access_status": "No job board or application page requested. Hold automated listing collection pending applicable terms or explicit permission and resolve the older TEA host mapping.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc13_job_board_scopes_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    for route in ROUTES:
        upsert(DATA / "public_sector_source_registry.csv", "source_id", {
            "source_id": route["source_id"],
            "scope": route["scope"],
            "source_type": route["source_type"],
            "official_source_url": route["career_url"],
            "source_vintage": f"TEA and ESC13 official source/access review {DATE}",
            "source_key_or_identifier": route["name"],
            "coverage_and_use": route["coverage"],
            "official_employer": route["employer"],
            "official_career_url": route["career_url"],
            "final_url": route["board_url"],
            "vendor_or_tenant": route["vendor"],
            "fetch_status": route["status"],
            "parse_status": "Official route description and robots metadata only; no board/listing content requested",
            "payload_evidence_status": "No job payload requested or retained",
            "crawl_rules_status": "ESC13 and www4.esc13.net robots have no Disallow directives; jobboard.esc13.net disallows /wp-admin/ only. No reuse permission inferred.",
            "schedule_viability_status": "No feed tested; hold pending applicable terms or explicit authorization",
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
            "vendor": route["vendor"],
            "tenant": route["name"],
            "fetch_method": "Reviewed TEA and official ESC13 search-indexed source descriptions; fetched only robots.txt files for esc13.net, jobboard.esc13.net, and www4.esc13.net. Did not request the board or application pages.",
            "fetch_result": "Robots HTTP 200 on all three hosts; public paths are not disallowed, but reuse permission is not established.",
            "parse_result": route["status"],
            "job_payload_evidence": "No job posting data requested or retained",
            "crawl_rules_and_terms_review": "No terms authorizing collection or redistribution located; no board/application page requested.",
            "schedule_viability": "Hold listing collection pending permission and exact host relationship review.",
            "board_verification_status": route["status"],
            "limits_or_next_action": route["limits"],
        })

    print("esc13_routes=jobboard_and_ESC_careers_separate")
    print("esc13_service_scope=53_districts_27_charters; current_board_participants=unknown")
    print("esc13_board_pages_requested=false job_payloads_retained=0 legacy_host_mapping=unresolved")


if __name__ == "__main__":
    main()
