"""Record ESC8's non-consortium job-page lead and directory-count limits."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
TEA_INDEX = "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites"
ESC8_JOB_PAGE = "https://www.reg8.net/copy-of-employment"
ESC8_DISTRICTS = "https://www.reg8.net/districts-we-serve"
ESC8_ROBOTS = "https://www.reg8.net/robots.txt"
TEST_ID = "PSJ-0191"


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
        "tea_lead": "ESC08 Region 8 - Mount Pleasant; Employment Page; www.reg8.net",
        "official_job_page_url": ESC8_JOB_PAGE,
        "official_job_page_label": "Non-Consortium Job Postings",
        "official_job_page_description": "The official page describes itself as an embedded page without navigation and instructs users to use the browser back button when drilling down to a posting to return to the list of all districts.",
        "district_directory_url": ESC8_DISTRICTS,
        "district_directory_http_status": 200,
        "district_directory_html_sha256": "2A356EFB07D8FAB268F35E04C1AD5B6EC641045F33C6DF7DABC3A42FC80BB7E9",
        "district_directory_page_bytes": 1146036,
        "district_directory_label_count": 46,
        "district_directory_count_method": "Count of unique heading labels containing ISD, CISD, or School District in the official Districts We Serve page HTML. HTML was not saved; only aggregate count and SHA-256 were retained.",
        "robots_url": ESC8_ROBOTS,
        "robots_http_status": 200,
        "robots_review": "User-agent: * allows / and disallows query paths matching *?lightbox=. Separate AdsBot rules disallow vendor paths. PetalBot is blocked. Dotbot and AhrefsBot have 10-second crawl-delay directives; no crawl-delay is specified for the wildcard group.",
        "terms_review": "No public content-reuse terms or feed permission located. The official footer links purchase-order terms and a privacy/accessibility information page; neither was treated as a reuse grant. The job page and embedded destinations were not requested.",
        "route_status": "Official TEA lead and Region 8 non-consortium job-page label confirmed. Participating employers, current vacancy presence, job-family scope, completeness, and embedded board/provider identity remain unknown.",
        "source_frame_limit": "The 46 labels are an extraction count from the official Districts We Serve directory, not a Region 8-stated denominator, legal-employer count, or non-consortium-board participant count. No consortium participant roster or separate consortium board was confirmed.",
        "job_page_requested": False,
        "embedded_destination_requested": False,
        "job_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "personal_registration_or_contact": False,
        "access_status": "Do not open the embedded job page or collect listings until applicable content-reuse terms or explicit permission establish a compatible access basis. Robots allows the official route but does not grant reuse permission.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc8_nonconsortium_jobs_review_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    upsert(DATA / "public_sector_source_registry.csv", "source_id", {
        "source_id": "texas_esc8_nonconsortium_job_postings",
        "scope": "texas_region_8_nonconsortium_school_jobs",
        "source_type": "regional_public_school_nonconsortium_job_board_lead",
        "official_source_url": ESC8_JOB_PAGE,
        "source_vintage": f"TEA and ESC8 career-route/access review {DATE}",
        "source_key_or_identifier": "TEA-JOBS-09; Region 8 official page label: Non-Consortium Job Postings",
        "coverage_and_use": snapshot["route_status"],
        "official_employer": "Education Service Center Region 8; participating non-consortium hiring employers not identified",
        "official_career_url": ESC8_JOB_PAGE,
        "final_url": "",
        "vendor_or_tenant": "Embedded board/provider identity unresolved; embedded destination not requested",
        "fetch_status": "Official route and page description confirmed through indexed official source; no job-page or embedded-destination request made",
        "parse_status": "No participant roster, vacancies, job families, or listing content reviewed",
        "payload_evidence_status": "No job payload requested or retained",
        "crawl_rules_status": "Region 8 robots HTTP 200: wildcard user agents may crawl / except query paths matching *?lightbox=. Robots permission does not establish content-reuse permission. No embedded provider robots rules reviewed because the destination was not opened.",
        "schedule_viability_status": "held pending applicable reuse terms or explicit permission; no feed or listing request tested",
        "board_verification_status": "Official TEA Region 8 lead and Region 8 non-consortium job-page route confirmed; participant coverage and board identity unknown",
        "provenance_or_caveat": "Do not use the 46-label Region 8 Districts We Serve directory extraction as the non-consortium board participant denominator. The official page warns that postings are embedded; no embedded destination was requested.",
    })
    upsert(DATA / "public_sector_source_registry.csv", "source_id", {
        "source_id": "texas_esc8_districts_we_serve_directory",
        "scope": "texas_region_8_publisher_district_directory",
        "source_type": "regional_education_service_district_directory",
        "official_source_url": ESC8_DISTRICTS,
        "source_vintage": f"Region 8 official district-directory review {DATE}",
        "source_key_or_identifier": "46 unique district labels counted from page headings; page did not publish a stated total",
        "coverage_and_use": "Aggregate directory count only; not a legal-employer inventory or job-board participation frame.",
        "official_employer": "Education Service Center Region 8 district-service directory",
        "official_career_url": "",
        "final_url": ESC8_DISTRICTS,
        "vendor_or_tenant": "Region 8 ESC website",
        "fetch_status": "Official directory HTTP 200; only aggregate count, page byte length, and SHA-256 retained",
        "parse_status": "46 unique heading labels matched district suffix rule; no directory rows retained",
        "payload_evidence_status": "No job payload requested or retained",
        "crawl_rules_status": "Region 8 robots HTTP 200 allows the page for wildcard user agents. No website content-reuse terms located.",
        "schedule_viability_status": "Not a job source; no scheduled collection proposed",
        "board_verification_status": "Publisher directory route confirmed; exact legal-employer completeness and relation to board participation are unverified",
        "provenance_or_caveat": "Count is a locally computed unique-heading extraction from the reviewed HTML, not a publisher-stated count. It is non-additive and must not be used as a board participant denominator.",
    })
    upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
        "test_id": TEST_ID,
        "test_date": DATE,
        "source_id": "texas_esc8_nonconsortium_job_postings",
        "official_employer": "Education Service Center Region 8; participating non-consortium hiring employers not identified",
        "official_career_url": ESC8_JOB_PAGE,
        "board_source_or_api_url": ESC8_JOB_PAGE,
        "final_url": "",
        "vendor": "Unknown; embedded provider destination not requested",
        "tenant": "Region 8 non-consortium job page; participant roster unknown",
        "fetch_method": "Reviewed the TEA lead, indexed official Region 8 page label/description, official Region 8 robots file, and aggregate Districts We Serve directory. Did not request the job page or embedded destination.",
        "fetch_result": "Region 8 robots HTTP 200 allows wildcard access to the official page except lightbox query paths. Official district directory HTTP 200; 46 unique district heading labels extracted without retaining HTML or entries.",
        "parse_result": "Official page labels route Non-Consortium Job Postings and describes embedded posting navigation. Participating employers, provider identity, consortium route, jobs, and completeness remain unknown.",
        "job_payload_evidence": "No job posting data requested or retained",
        "crawl_rules_and_terms_review": "Region 8 robots allows the route for wildcard agents; no public reuse terms or feed grant located. The footer's purchase-order terms and privacy link were not treated as a reuse grant. Embedded provider rules cannot be assessed until its identity is authorized and known.",
        "schedule_viability": "Hold all embedded-page and listing access until applicable reuse terms or explicit permission establish a compatible basis.",
        "board_verification_status": "Official route confirmed as a source lead only; no participant coverage verified",
        "limits_or_next_action": "Obtain applicable reuse terms/permission before requesting the embedded page. Do not treat the 46-directory-label count as board coverage or a stated Region 8 denominator; no separate consortium route confirmed.",
    })

    print("esc8_official_nonconsortium_route_confirmed=true")
    print("esc8_directory_unique_district_labels=46")
    print("esc8_participant_denominator=unknown; no embedded job page requested")


if __name__ == "__main__":
    main()
