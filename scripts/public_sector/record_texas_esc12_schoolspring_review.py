"""Record ESC12's nationwide SchoolSpring board and separate ESC hiring path."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
CAREERS_PAGE = "https://www.esc12.net/about/careers"
HR_PAGE = "https://www.esc12.net/administrators/human-resources"
TENANT = "https://escregion12.schoolspring.com/"
ESC_HIRE = "https://esc12.tedk12.com/hire/index.aspx"
SOURCES = [
    {
        "test_id": "PSJ-0183",
        "source_id": "texas_esc12_nationwide_school_spring_job_board",
        "scope": "texas_region_12_and_nationwide_school_employer_jobs",
        "source_type": "regional_school_job_board_lead",
        "name": "ESC Region 12 SchoolSpring Nationwide Job Posting Board",
        "career_url": TENANT,
        "official_page": CAREERS_PAGE,
        "vendor": "PowerSchool SchoolSpring",
        "tenant_name": "escregion12.schoolspring.com",
        "robots_url": TENANT + "robots.txt",
        "robots_status": "HTTP 200; User-agent: *; Disallow: (blank)",
        "terms_url": TENANT + "about/termsofuse.cfm",
        "terms_status": "HTTP 200 JavaScript application shell; no substantive tenant terms text in direct response",
        "employer": "School districts using the board; ESC12 describes it as nationwide and says prospective employers may post regardless of ATS/vendor. No participating employers were enumerated.",
        "coverage": "Official ESC12 Careers and Human Resources pages describe a nationwide regional job board. Prospective employees search district openings and apply through each district's own applicant-tracking system. ESC12 says Personnel Plus members may post at no additional charge; non-members may purchase the service. The page does not establish active participation, completeness, or public-sector-only scope.",
        "status": "Official board route confirmed; robots permits all paths; tenant terms are a JavaScript shell and general SchoolSpring terms restrict reproduction and redistribution without written approval. No search or job detail requested; collection held.",
        "limits": "One board route is not an employer denominator. ESC12's reported service area (77 districts and 9 charters) is not a participant count; the board is described as nationwide and may include employers outside the region. Application destinations vary by district.",
    },
    {
        "test_id": "PSJ-0184",
        "source_id": "texas_esc12_esc_employment_system",
        "scope": "texas_region_12_esc_employment",
        "source_type": "official_education_service_center_career_route",
        "name": "Education Service Center Region 12 Employment System",
        "career_url": ESC_HIRE,
        "official_page": CAREERS_PAGE,
        "vendor": "PowerSchool Hire; external applicant route not opened",
        "tenant_name": "ESC Region 12",
        "robots_url": "https://esc12.tedk12.com/robots.txt",
        "robots_status": "HTTP 200 response served generic PowerSchool HTML Page Not Found content, not robots directives; access permission not inferred",
        "terms_url": "https://www.esc12.net/about/careers",
        "terms_status": "Official route page only; PowerSchool Hire terms/access conditions not reviewed.",
        "employer": "Education Service Center Region 12",
        "coverage": "ESC12's official Careers page says all ESC Region 12 job postings are under PowerSchool Hire and links the exact browse-jobs route. The external applicant portal and its job content were not opened.",
        "status": "First-party ESC12 career route confirmed. The destination's /robots.txt request returned HTTP 200 with generic HTML error content rather than robots directives; no access permission inferred and no portal, search, or job detail requested.",
        "limits": "ESC12 employment is a single named employer path and is separate from the SchoolSpring board for school districts. Destination crawl rules and terms remain unresolved; no vacancies were inspected.",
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
        "official_tea_index_url": "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites",
        "official_careers_page": CAREERS_PAGE,
        "official_human_resources_page": HR_PAGE,
        "official_career_page_http_status": 200,
        "official_career_page_sha256": "cd4b3622137b0473bedf0d16b32be0b3a877bda9950f5a5225bc17dc8c2d9e03",
        "esc12_robots_url": "https://www.esc12.net/robots.txt",
        "esc12_robots_http_status": 200,
        "esc12_robots_response_bytes": 13516,
        "esc12_robots_sha256": "021a0366a6aa81d99c0a2a1fef5a0cf468612d3909a2298f0230c86ca66621c0",
        "esc12_robots_crawl_delay_seconds": 5,
        "esc12_careers_page_robots_allowed": True,
        "esc_career_portal_url": ESC_HIRE,
        "esc_career_portal_robots_url": "https://esc12.tedk12.com/robots.txt",
        "esc_career_portal_robots_http_status": 200,
        "esc_career_portal_robots_content_type": "text/html; generic PowerSchool Page Not Found response, not robots directives",
        "esc_career_portal_access_note": "No permission inferred; destination page not requested.",
        "reported_service_scope": {"school_districts": 77, "charter_schools": 9, "counties": 12},
        "official_page_scope": "ESC Region 12 describes its SchoolSpring board as nationwide, with district openings and district-specific applicant-tracking destinations. It says prospective employers may post regardless of ATS/vendor; Region 12 Personnel Plus members may post at no additional charge and non-members may purchase this service. ESC12 separately uses PowerSchool Hire for its own employment.",
        "tenant_robots_url": TENANT + "robots.txt",
        "tenant_robots_http_status": 200,
        "tenant_robots_body": "# https://www.robotstxt.org/robotstxt.html\nUser-agent: *\nDisallow:\n",
        "tenant_terms_url": TENANT + "about/termsofuse.cfm",
        "tenant_terms_http_status": 200,
        "tenant_terms_response": "JavaScript application shell only; no substantive tenant terms text available in direct response.",
        "general_vendor_terms_url": "https://www.schoolspring.com/termsofuse",
        "general_vendor_terms_review": "SchoolSpring's published terms limit use to personal, non-commercial use and prohibit reproduction, redistribution, or publication without written consent. No automated-feed permission inferred.",
        "source_routes": SOURCES,
        "board_participant_count": None,
        "district_or_charter_search_or_detail_urls_requested": 0,
        "esc12_job_search_or_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "personal_registration_or_contact": False,
        "reuse_status": "Hold SchoolSpring job-listing collection and redistribution pending written authorization or another documented applicable permission. ESC12's PowerSchool Hire route remains unopened because its robots endpoint served HTML rather than directives and its terms were not reviewed.",
        "source_frame_limit": "The reported 77-district/9-charter Region 12 service scope is not a verified board-participant denominator. The board describes nationwide employer reach and does not publish participant names or count.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc12_schoolspring_review_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    for source in SOURCES:
        upsert(DATA / "public_sector_source_registry.csv", "source_id", {
            "source_id": source["source_id"],
            "scope": source["scope"],
            "source_type": source["source_type"],
            "official_source_url": source["official_page"],
            "source_vintage": f"ESC12 official career pages and access review {DATE}",
            "source_key_or_identifier": source["name"],
            "coverage_and_use": source["coverage"],
            "official_employer": source["employer"],
            "official_career_url": source["career_url"],
            "final_url": "" if source["source_id"] == "texas_esc12_esc_employment_system" else source["career_url"],
            "vendor_or_tenant": f"{source['vendor']}; {source['tenant_name']}",
            "fetch_status": f"Official route confirmed; {source['robots_status']}; no job search or posting detail requested",
            "parse_status": "No participating-employer roster or job payload requested; board denominator not established",
            "payload_evidence_status": "No job payload requested or retained",
            "crawl_rules_status": f"{source['robots_url']}: {source['robots_status']}. {source['terms_url']}: {source['terms_status']}",
            "schedule_viability_status": "held pending applicable written reuse authorization or other documented permission; route-specific terms reviewed where available",
            "board_verification_status": source["status"],
            "provenance_or_caveat": source["limits"],
        })
        upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
            "test_id": source["test_id"],
            "test_date": DATE,
            "source_id": source["source_id"],
            "official_employer": source["employer"],
            "official_career_url": source["career_url"],
            "board_source_or_api_url": source["career_url"],
            "final_url": "" if source["source_id"] == "texas_esc12_esc_employment_system" else source["career_url"],
            "vendor": source["vendor"],
            "tenant": source["tenant_name"],
            "fetch_method": "Reviewed ESC12 official Careers, Human Resources, and service-scope pages; checked ESC12 site robots, SchoolSpring tenant robots/terms, and the external ESC career-portal robots endpoint. No job search or posting-detail route requested.",
            "fetch_result": source["status"],
            "parse_result": "No posting or participant data requested; verified board-participant denominator not published",
            "job_payload_evidence": "No job posting data requested or retained",
            "crawl_rules_and_terms_review": f"{source['robots_url']}: {source['robots_status']}. {source['terms_url']}: {source['terms_status']}",
            "schedule_viability": "Hold collection and reuse pending applicable permission and route-specific access review",
            "board_verification_status": "Official career route confirmed; postings, applications, board participation, and feed not tested",
            "limits_or_next_action": source["limits"],
        })

    print("official_esc12_routes=2")
    print("reported_service_scope=77_districts_9_charters_12_counties")
    print("schoolspring_robots_http_200_blank_disallow=true")
    print("tenant_terms_http_200_js_shell=true")
    print("job_search_or_detail_requests=0")
    print("job_payloads_retained=0")


if __name__ == "__main__":
    main()
