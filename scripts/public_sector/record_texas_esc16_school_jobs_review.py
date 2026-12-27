"""Record the current ESC Region 16 school-jobs path and permission gates."""

import csv
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
SOURCE_ID = "texas_esc16_school_district_jobs"
TEST_ID = "PSJ-0172"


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


upsert(DATA / "public_sector_source_registry.csv", "source_id", {
    "source_id": SOURCE_ID,
    "scope": "texas_region_16_school_district_and_esc_jobs",
    "source_type": "official_regional_education_job_source",
    "official_source_url": "https://www.esc16.net/employment",
    "source_vintage": "ESC Region 16 employment page and source policies reviewed 2026-11-05",
    "source_key_or_identifier": "ESC Region 16; publisher reports service to 60 public school districts and 3 charter schools",
    "coverage_and_use": "ESC Region 16's current employment landing page offers separate School District Job Openings and Region 16 Job Openings tiles, both linking to the same SchoolSpring tenant. It says it serves 60 school districts and three charter schools across 26 counties. This is service-region scope, not a confirmed SchoolSpring participant roster or board-completeness denominator.",
    "official_employer": "ESC Region 16 (Texas Education Service Center); district and charter employers vary",
    "official_career_url": "https://www.esc16.net/employment",
    "final_url": "",
    "vendor_or_tenant": "SchoolSpring/PowerSchool tenant linked as https://texasesc16.schoolspring.com/; current tenant terms applicability unresolved",
    "fetch_status": "ESC16_employment_landing_page_HTTP_200; linked_SchoolSpring_tenant_not_requested; legacy_district_list_path_HTTP_404",
    "parse_status": "Two current job-route tiles resolve to one SchoolSpring tenant; stale indexed district roster not imported",
    "payload_evidence_status": "no_job_postings_requested_or_retained",
    "crawl_rules_status": "www.esc16.net robots HTTP 200 allows the employment path; texasesc16.schoolspring.com robots HTTP 200 has no wildcard disallow; SchoolSpring terms limit use and redistribution, current tenant-specific terms unresolved",
    "schedule_viability_status": "held_pending_written_reuse_authorization_and_current_tenant_terms; no board query made",
    "board_verification_status": "first_party_career_routes_confirmed; SchoolSpring feed and participating-district coverage unverified",
    "provenance_or_caveat": "The current ESC16 employment page links the district-job route to texasesc16.schoolspring.com. TEA's regional index displays the different host esc16.schoolspring.com; no redirect or host equivalence was tested. The older indexed School District Employment path returned HTTP 404 on 2026-11-05; its 61 ISD-name and 5 charter/academy-link snapshot conflicts with the About page's reported 60 districts and 3 charters, so it is not used as a current employer roster. SchoolSpring terms reviewed for the service/legacy tenant allow only personal noncommercial use and prohibit redistribution without written approval; exact applicability to the current tenant requires confirmation. No job board, posting, API, or notification was accessed.",
})

upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
    "test_id": TEST_ID,
    "test_date": "2026-11-05",
    "source_id": SOURCE_ID,
    "official_employer": "ESC Region 16; district and charter hiring employers vary",
    "official_career_url": "https://www.esc16.net/employment",
    "board_source_or_api_url": "https://texasesc16.schoolspring.com/",
    "final_url": "",
    "vendor": "SchoolSpring / PowerSchool",
    "tenant": "Texas ESC Region 16 educator jobs; participating-employer denominator unknown",
    "fetch_method": "Single read-only request to ESC16 first-party employment page after robots review; no linked tenant request",
    "fetch_result": "HTTP 200; official page exposed School District Job Openings, Region 16 Job Openings, and Post a Job routes. Job listings target was not requested.",
    "parse_result": "Current School District Employment deep link returned HTTP 404 when checked directly; stale indexed roster was excluded from current counts",
    "job_payload_evidence": "No job posting payload observed or retained",
    "crawl_rules_and_terms_review": "ESC16 robots HTTP 200 allows employment paths; current SchoolSpring tenant robots HTTP 200 has blank wildcard Disallow. SchoolSpring terms on www.schoolspring.com and the legacy ESC16 tenant limit use to personal/non-commercial purposes and bar redistribution without written approval. Current tenant-specific terms could not be confirmed; no board page or listing was queried.",
    "schedule_viability": "not viable pending written authorization and current tenant-specific terms; no feed or API documented",
    "board_verification_status": "first-party career routes confirmed; SchoolSpring coverage/feed unverified; current reuse hold",
    "limits_or_next_action": "Resolve the TEA-listed esc16.schoolspring.com versus current ESC16 landing-page texasesc16.schoolspring.com host discrepancy and obtain written approval for any reuse of SchoolSpring postings. The official source reports 60 districts and 3 charters served, but does not establish which are on the board. Do not use the stale 61-name/5-link indexed roster as a current employer denominator; its live path returned HTTP 404.",
})

snapshot = {
    "source_id": SOURCE_ID,
    "review_date": "2026-11-05",
    "official_employment_page": "https://www.esc16.net/employment",
    "official_employment_page_http_status": 200,
    "official_employment_page_response_bytes": 104516,
    "official_robots_url": "https://www.esc16.net/robots.txt",
    "official_robots_http_status": 200,
    "official_robots_response_bytes": 131,
    "official_robots_summary": "User-agent * disallows only HubSpot preview and preference-management paths; /employment is not disallowed.",
    "current_page_job_links": [
        {"label": "School District Job Openings", "url": "https://texasesc16.schoolspring.com/", "requested": False},
        {"label": "Region 16 Job Openings", "url": "https://texasesc16.schoolspring.com/", "requested": False},
        {"label": "Post a Job", "url": "https://employer.schoolspring.com/services/emppost.cfm", "requested": False, "note": "Employer posting route; not a job-seeker source."},
    ],
    "reported_service_region": {"public_school_districts": 60, "charter_schools": 3, "total_reported_units": 63, "counties": 26, "board_participation_count": None},
    "school_spring_tenant": {
        "url": "https://texasesc16.schoolspring.com/",
        "robots_http_status": 200,
        "robots_response_bytes": 67,
        "robots_summary": "User-agent * with blank Disallow.",
        "terms_review": "Official SchoolSpring terms reviewed for www.schoolspring.com and legacy esc16.schoolspring.com state personal/non-commercial use and prohibit redistribution without written approval; tenant-specific terms for texasesc16 were not available at the expected path.",
        "written_reuse_authorization": False,
    },
    "tea_index_host": "https://esc16.schoolspring.com/",
    "current_employment_page_host": "https://texasesc16.schoolspring.com/",
    "host_equivalence_or_redirect_tested": False,
    "legacy_district_list_url": "https://www.esc16.net/apps/pages/index.jsp?uREC_ID=2759412&type=d&pREC_ID=2664408",
    "legacy_district_list_http_status": 404,
    "legacy_indexed_roster_not_adopted": {"district_name_entries": 61, "charter_or_academy_entries": 5, "reason": "Cached/indexed page conflicts with current service-region totals and live page is 404."},
    "job_search_or_listing_requested": False,
    "job_records_retained": 0,
    "next_gate": "Resolve tenant host and current terms; obtain written reuse authorization before any SchoolSpring board request or integration.",
}
(DATA / "source-snapshots/texas_esc16_school_jobs_access_review_2026-11-05.json").write_text(
    json.dumps(snapshot, indent=2) + "\n", encoding="utf-8"
)
print(f"recorded_source={SOURCE_ID}")
print(f"recorded_test={TEST_ID}")
