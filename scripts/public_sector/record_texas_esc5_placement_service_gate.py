"""Record ESC5's placement-service scope and signup-gated portal lead."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
TEA_INDEX = "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites"
ESC5_EMPLOYMENT = "https://www.esc5.net/page/employment-opportunities"
ESC5_CAREER_PORTAL_INFO = "https://www.esc5.net/page/career-portal"
ESC5_DISTRICTS = "https://www.esc5.net/page/districts"
ESC5_SCOPE_SOURCE = "https://www.esc5.net/page/executive-director-welcome"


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
        "tea_lead": {"lead_id": "TEA-JOBS-05", "region": "ESC05 Region 5 - Beaumont", "label": "Employment Page", "host": "www.esc5.net"},
        "official_employment_overview_url": ESC5_EMPLOYMENT,
        "employment_overview_http_status": 200,
        "employment_overview_sha256": "1AF8F7407A558316A638ABEBC2B0CED8FBE62D08A42573F4B0BA6DE9FB0AB6F5",
        "employment_overview_page_bytes": 1447989,
        "official_career_portal_info_url": ESC5_CAREER_PORTAL_INFO,
        "official_district_directory_url": ESC5_DISTRICTS,
        "official_service_scope_source_url": ESC5_SCOPE_SOURCE,
        "reported_region5_scope": {"school_districts": 39, "charter_schools": 5, "source_statement": "ESC5 executive director welcome states Region 5 consists of 39 school districts and 5 charter schools."},
        "placement_service_description": "ESC5 says its online application database is for school districts participating in the Region 5 Educators' Placement Service, searchable only by member districts. Registered users can search available positions; the public page directs applicants to create a profile and register.",
        "career_portal_target_status": "No direct external portal target or tenant identity was confirmed from the reviewed official overview link; no application page or registration route was followed.",
        "robots_url": "https://www.esc5.net/robots.txt",
        "robots_http_status": 200,
        "robots_review": "User-agent: * allows / and disallows /api/; no crawl delay specified.",
        "terms_review": "No applicable terms authorizing automated collection or redistribution identified. The official page describes candidate registration but no registration or candidate portal access was performed.",
        "member_employer_denominator": None,
        "coverage_limit": "Publisher-reported regional scope of 39 districts and 5 charter schools is not the member-employer denominator for the Educators' Placement Service. Member districts, active postings, job families, and completeness are unknown.",
        "employment_overview_requested": True,
        "career_portal_requested": False,
        "personal_registration_or_contact": False,
        "job_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "access_status": "Do not register or access the placement database without explicit user authorization and applicable terms review. No portal or job listing page was requested; no posting content retained.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc5_placement_service_gate_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    upsert(DATA / "public_sector_source_registry.csv", "source_id", {
        "source_id": "texas_esc5_educators_placement_service",
        "scope": "texas_region_5_educator_placement_service_jobs",
        "source_type": "regional_public_school_member_employment_database_lead",
        "official_source_url": ESC5_EMPLOYMENT,
        "source_vintage": f"TEA and Region 5 ESC official route/scope review {DATE}",
        "source_key_or_identifier": "TEA-JOBS-05; Region 5 Educators' Placement Service; exact portal tenant unresolved",
        "coverage_and_use": snapshot["placement_service_description"],
        "official_employer": "Education Service Center Region 5 placement service and participating school districts; member districts not enumerated",
        "official_career_url": ESC5_EMPLOYMENT,
        "final_url": "",
        "vendor_or_tenant": "Unresolved; direct portal target not confirmed",
        "fetch_status": "Official employment overview HTTP 200; robots allows path. No career portal or listing route requested.",
        "parse_status": "Placement-service access model and signup requirement recorded; participating district roster and job content not reviewed",
        "payload_evidence_status": "No job payload requested or retained",
        "crawl_rules_status": "ESC5 robots HTTP 200: User-agent: * allows / and disallows /api/. This does not establish automated access or reuse rights.",
        "schedule_viability_status": "Held; candidate registration required to search and no automated reuse authorization was established",
        "board_verification_status": "Official member-service database lead confirmed; active member employers and completeness unknown",
        "provenance_or_caveat": "ESC5 reports 39 districts and 5 charter schools in its region. These are regional service counts, not placement-service membership or board participant denominators. No registration performed.",
    })
    upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
        "test_id": "PSJ-0196",
        "test_date": DATE,
        "source_id": "texas_esc5_educators_placement_service",
        "official_employer": "Education Service Center Region 5 placement service and participating school districts; member districts not enumerated",
        "official_career_url": ESC5_EMPLOYMENT,
        "board_source_or_api_url": "",
        "final_url": "",
        "vendor": "Unresolved; exact portal target not confirmed",
        "tenant": "Region 5 Educators' Placement Service; members unknown",
        "fetch_method": "Fetched only ESC5 robots.txt and official public employment overview. Recorded public route and service-scope statements; did not open the candidate portal, register, or request job listings/details.",
        "fetch_result": "ESC5 robots HTTP 200 allows / except /api/. Employment overview HTTP 200 describes a member-only searchable database and candidate profile registration.",
        "parse_result": "Member-only access model confirmed; no employer roster, portal tenant, job content, or completeness evidence",
        "job_payload_evidence": "No job posting data requested or retained",
        "crawl_rules_and_terms_review": "ESC5 robots allows the public overview and disallows /api/. No applicable automated-use/reuse authorization established. Candidate signup requirement recorded; no registration performed.",
        "schedule_viability": "Do not register or access the candidate database absent explicit user authorization and applicable terms review.",
        "board_verification_status": "Official placement-service lead confirmed; member participants and board coverage unknown",
        "limits_or_next_action": "Do not use the 39-district/5-charter Region 5 service figures as placement-service membership. Resolve the exact portal target and obtain authorized access before any candidate registration or automated collection.",
    })

    print("esc5_placement_service_lead=confirmed")
    print("esc5_reported_scope=39_districts_5_charters; members=unknown")
    print("esc5_portal_registration=false job_payloads_retained=0")


if __name__ == "__main__":
    main()
