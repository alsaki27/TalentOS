"""Record Region 4 career-route leads without collecting posting data."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
TEA_INDEX = "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites"
ESC4_CAREERS = "https://esc4.net/careers/"
SCHOOLSPRING = "https://esc4.schoolspring.com/"
DISTRICT_JOBS = "https://esc4.net/districtjobs/"
SPED_RECRUIT = "https://esc4.net/sped-career/"
NTC_CAREER = "https://region4dev.ntc-us.com/career-page/"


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
            "source_id": "texas_esc4_region_schoolspring_board",
            "test_id": "PSJ-0197",
            "scope": "texas_region_4_esc_employment",
            "source_type": "official_education_service_center_career_route",
            "name": "Region 4 ESC employment opportunities via SchoolSpring",
            "official_url": ESC4_CAREERS,
            "board_url": SCHOOLSPRING,
            "vendor": "SchoolSpring tenant esc4.schoolspring.com",
            "employer": "Education Service Center Region 4",
            "coverage": "Official ESC4 career page links its SchoolSpring Career Opportunities route. No employer roster or board completeness count is published in reviewed evidence.",
            "status": "Official landing-page link confirmed; SchoolSpring robots HTTP 200 allows wildcard paths. No SchoolSpring job board or posting page requested; reuse authorization unresolved.",
            "limits": "One ESC4 career route, not a district participant denominator. Do not infer board coverage from listings indexed in search results.",
        },
        {
            "source_id": "texas_esc4_district_jobs_aggregation",
            "test_id": "PSJ-0198",
            "scope": "texas_region_4_district_job_aggregation",
            "source_type": "regional_public_school_district_job_aggregation_lead",
            "name": "ESC Region 4 District Jobs",
            "official_url": ESC4_CAREERS,
            "board_url": DISTRICT_JOBS,
            "vendor": "ESC4 first-party site; underlying employer posting systems vary or are unknown",
            "employer": "District and education employers linked through ESC4; participating cohort unknown",
            "coverage": "The official career page links a District Jobs route. The route is a candidate regional job aggregation page; no organization list or job content was requested or retained.",
            "status": "Official landing-page link confirmed; District Jobs page not requested. Reuse authorization and employer coverage unresolved.",
            "limits": "Do not count job categories, indexed pages, or advertised organizations as distinct participating employers without a reconciled roster.",
        },
        {
            "source_id": "texas_esc4_special_education_district_recruitment",
            "test_id": "PSJ-0199",
            "scope": "texas_region_4_special_education_district_recruitment",
            "source_type": "regional_public_school_specialized_recruitment_lead",
            "name": "Region 4 Special Education District Recruitment",
            "official_url": ESC4_CAREERS,
            "board_url": SPED_RECRUIT,
            "vendor": "ESC4 first-party recruitment route; provider not reviewed",
            "employer": "Participating school districts; count and roster unknown",
            "coverage": "The official ESC4 career page links Special Education District Recruitment. No participant names, position postings, or job detail were requested or retained.",
            "status": "Official landing-page link confirmed; specialized recruitment route not requested. Reuse authorization unresolved.",
            "limits": "Specialized recruitment is a separate candidate source lead, not confirmed coverage of all Region 4 districts or job families.",
        },
        {
            "source_id": "texas_esc4_ntc_career_page_candidate",
            "test_id": "PSJ-0200",
            "scope": "texas_region_4_career_page_host_candidate",
            "source_type": "officially_linked_third_party_career_host_candidate",
            "name": "Region 4 linked NTC career-page candidate",
            "official_url": ESC4_CAREERS,
            "board_url": NTC_CAREER,
            "vendor": "NTC US hostname; provider and source role not confirmed",
            "employer": "Unresolved; employer and coverage not identified",
            "coverage": "ESC4 career landing page contains a link labeled Career to region4dev.ntc-us.com/career-page. No destination page or employer identity was requested.",
            "status": "Official outbound candidate link confirmed; robots.txt request to the linked host timed out. Destination not requested; no access permission inferred.",
            "limits": "Candidate link only; no confirmed job board, employer, coverage, or relationship to SchoolSpring or District Jobs.",
        },
    ]
    snapshot = {
        "reviewed_at_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "official_tea_index_url": TEA_INDEX,
        "tea_lead": {"lead_id": "TEA-JOBS-04", "region": "ESC04 Region 4 - Houston", "label": "Employment Page", "host": "www.esc4.net"},
        "official_career_landing_url": ESC4_CAREERS,
        "career_landing_http_status": 200,
        "career_landing_sha256": "407BD2383B1C1C5AC3BC286C29D3A63C7BE0441AAC262D78000C7FFF6FEBF790",
        "career_landing_page_bytes": 396339,
        "landing_page_links": [
            {"label": "Explore Region 4 Career Opportunities", "url": SCHOOLSPRING},
            {"label": "View District Jobs", "url": DISTRICT_JOBS},
            {"label": "Special Education District Recruitment", "url": SPED_RECRUIT},
            {"label": "Career", "url": NTC_CAREER},
        ],
        "esc4_robots_url": "https://esc4.net/robots.txt",
        "esc4_robots_http_status": 200,
        "esc4_robots_review": "User-agent: * Disallow: is empty; no crawl delay specified.",
        "schoolspring_robots_url": "https://esc4.schoolspring.com/robots.txt",
        "schoolspring_robots_http_status": 200,
        "schoolspring_robots_body": "User-agent: *\\nDisallow: (empty)",
        "ntc_robots_url": "https://region4dev.ntc-us.com/robots.txt",
        "ntc_robots_result": "Request timed out after 8 seconds; no rules or permission inferred.",
        "terms_review": "No route-specific automated collection or redistribution authorization established. Published SchoolSpring terms are not treated as a reuse grant. Terms for ESC4's first-party job aggregation/recruitment pages and the NTC host remain unresolved.",
        "routes": routes,
        "denominator_limit": "No unique participating-employer roster or denominator established for any Region 4 route. The SchoolSpring tenant appears to be one ESC4 path; District Jobs and special-education recruitment are separate candidate sources. Search-indexed posting text was not used as an employer count or retained.",
        "career_landing_requested": True,
        "board_pages_requested": False,
        "district_jobs_page_requested": False,
        "special_education_recruitment_page_requested": False,
        "ntc_destination_requested": False,
        "job_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "personal_registration_or_contact": False,
        "access_status": "No job board or posting page requested. Hold automated collection until route-specific terms or explicit authorization establish a compatible basis. The NTC candidate also requires a successful robots review.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc4_career_routes_gate_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    for route in routes:
        upsert(DATA / "public_sector_source_registry.csv", "source_id", {
            "source_id": route["source_id"],
            "scope": route["scope"],
            "source_type": route["source_type"],
            "official_source_url": route["official_url"],
            "source_vintage": f"TEA and ESC4 official route/access review {DATE}",
            "source_key_or_identifier": route["name"],
            "coverage_and_use": route["coverage"],
            "official_employer": route["employer"],
            "official_career_url": route["official_url"],
            "final_url": route["board_url"],
            "vendor_or_tenant": route["vendor"],
            "fetch_status": route["status"],
            "parse_status": "Only official landing-page outbound link evidence retained; no destination job content requested",
            "payload_evidence_status": "No job payload requested or retained",
            "crawl_rules_status": "ESC4 robots HTTP 200 allows wildcard paths. SchoolSpring tenant robots HTTP 200 allows wildcard paths. The NTC robots request timed out; no permission inferred.",
            "schedule_viability_status": "No feed tested; reuse terms/authorization unresolved; NTC route held pending successful robots review",
            "board_verification_status": route["status"],
            "provenance_or_caveat": route["limits"],
        })
        upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
            "test_id": route["test_id"],
            "test_date": DATE,
            "source_id": route["source_id"],
            "official_employer": route["employer"],
            "official_career_url": route["official_url"],
            "board_source_or_api_url": route["board_url"],
            "final_url": "",
            "vendor": route["vendor"],
            "tenant": route["name"],
            "fetch_method": "Fetched only ESC4 robots.txt and official Career landing page; parsed the relevant anchor text and target only. Fetched SchoolSpring robots.txt and attempted only the NTC robots endpoint. Did not request any board, district jobs, recruitment, or posting/detail page.",
            "fetch_result": "ESC4 robots HTTP 200 allows public paths. SchoolSpring robots HTTP 200 allows wildcard paths. NTC robots request timed out; destination not requested.",
            "parse_result": route["status"],
            "job_payload_evidence": "No job posting data requested or retained",
            "crawl_rules_and_terms_review": "ESC4 robots allows wildcard paths. SchoolSpring robots allows wildcard paths; public terms exist but do not establish automated reuse rights. NTC robots timed out; no terms review possible. No automated permission established.",
            "schedule_viability": "Hold automated collection pending route-specific terms or explicit permission; NTC additionally pending successful robots review.",
            "board_verification_status": route["status"],
            "limits_or_next_action": route["limits"] + " Resolve applicable terms/permission before any job listing request.",
        })

    print("esc4_career_landing=confirmed")
    print("esc4_source_routes=4; participants=unknown")
    print("esc4_job_board_pages_requested=false job_payloads_retained=0")


if __name__ == "__main__":
    main()
