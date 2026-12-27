"""Record ESC20's linked district/charter board and ESC hiring route access gate."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
SNAPSHOT_PATH = DATA / f"source-snapshots/texas_esc20_career_routes_{DATE}.json"
OFFICIAL_PAGE = "https://www.esc20.net/apps/pages/esc-employment-home"
HCS_PAGE = "https://www.esc20.net/apps/pages/human-capital-services-cooperative"
ESC_TERMS = "https://www.esc20.net/apps/pages/terms-and-conditions-of-use"

SOURCES = [
    {
        "test_id": "PSJ-0181",
        "source_id": "texas_esc20_redrover_district_charter_career_site",
        "scope": "texas_region_20_district_and_charter_jobs",
        "source_type": "regional_education_career_board_lead",
        "name": "Region 20 School District and Charter School Career Site",
        "career_url": "https://jobs.redroverk12.com/org/esc20CareerSite",
        "board_url": "https://jobs.redroverk12.com/",
        "vendor": "Red Rover K12",
        "tenant": "ESC20 career site",
        "robots": "https://jobs.redroverk12.com/robots.txt",
        "robots_result": "HTTP 404 Not Found",
        "terms_result": "No vendor terms page established; tested common /terms and /terms-of-use paths returned HTTP 404. ESC20's linked-site Terms of Use apply and prohibit copying, reproduction, transfer, and distribution without prior ESC20 permission.",
        "career_path": "Official ESC20 page links this site as School District and Charter School Employment Opportunities. ESC20 HCS describes an ESC20 Job Posting Board and customizable LEA career sites, but participating employers and overlap are not enumerated.",
        "official_employer": "Participating Region 20 school districts and charter schools; participants not enumerated",
        "status": "Official linked route confirmed; no board content or job routes requested. Hold automated access and reuse pending applicable permission and crawl rules.",
        "limits": "One official shared-board route is a source lead, not an employer denominator. Do not infer all Region 20 districts or charters participate; ESC20 regional directory counts and Red Rover tenant coverage are not reconciled.",
    },
    {
        "test_id": "PSJ-0182",
        "source_id": "texas_esc20_esc_employment_system",
        "scope": "texas_region_20_esc_employment",
        "source_type": "official_education_service_center_career_route",
        "name": "Education Service Center Region 20 Employment System",
        "career_url": OFFICIAL_PAGE,
        "board_url": OFFICIAL_PAGE,
        "vendor": "Official page links to secure4.saashr.com; product/vendor not independently verified",
        "tenant": "Education Service Center Region 20",
        "robots": "https://www.esc20.net/robots.txt",
        "robots_result": "Not checked in this review",
        "terms_result": "ESC20 Terms of Use state linked services are in scope and prohibit copying, reproduction, transmission, distribution, or storage of site materials without prior permission.",
        "career_path": "Official ESC20 employment page provides an External Applicants route for ESC-20 vacancies and a separate current-employee route. Applicant-system destination was not opened.",
        "official_employer": "Education Service Center Region 20",
        "status": "First-party ESC20 career route confirmed; no applicant-system page, search, or job detail requested. Hold automated access and content reuse pending applicable permission and access-rule review.",
        "limits": "This route covers ESC20 hiring only and is separate from the regional district/charter career site. No vacancies, application paths, or feed were inspected.",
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
        "official_esc20_employment_page": OFFICIAL_PAGE,
        "official_esc20_human_capital_services_page": HCS_PAGE,
        "official_esc20_terms_url": ESC_TERMS,
        "official_scope": "ESC20's official pages link an ESC-only External Applicants career path and a separate School District and Charter School Employment Opportunities career site. ESC20 Human Capital Services advertises an ESC-20 Job Posting Board and customizable LEA career sites. Participating employer counts and overlap are not published in the reviewed material.",
        "esc20_terms_review": "Terms apply to use of services accessed via ESC20 links. Site materials may be used for informational purposes only; copying, reproduction, modification, publication, transmission, distribution, or storage requires prior permission.",
        "source_routes": SOURCES,
        "job_search_or_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "personal_registration_or_contact": False,
        "reuse_status": "Hold automated access and job-content reuse for both routes pending permission and route-specific crawl-rule review. The shared-board participant denominator is unknown.",
    }
    SNAPSHOT_PATH.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    for source in SOURCES:
        upsert(DATA / "public_sector_source_registry.csv", "source_id", {
            "source_id": source["source_id"],
            "scope": source["scope"],
            "source_type": source["source_type"],
            "official_source_url": OFFICIAL_PAGE,
            "source_vintage": f"ESC20 official career-route and terms review {DATE}",
            "source_key_or_identifier": source["name"],
            "coverage_and_use": source["career_path"],
            "official_employer": source["official_employer"],
            "official_career_url": source["career_url"],
            "final_url": source["career_url"],
            "vendor_or_tenant": f"{source['vendor']}; {source['tenant']}",
            "fetch_status": f"Official route confirmed; robots {source['robots_result']}; no job search or posting detail requested",
            "parse_status": "No employer roster, participation count, or job payload reviewed",
            "payload_evidence_status": "No job payload requested or retained",
            "crawl_rules_status": f"{source['robots']}: {source['robots_result']}. {source['terms_result']}",
            "schedule_viability_status": "held pending applicable access permission, route-specific crawl rules, and reuse authorization",
            "board_verification_status": source["status"],
            "provenance_or_caveat": source["limits"],
        })
        upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
            "test_id": source["test_id"],
            "test_date": DATE,
            "source_id": source["source_id"],
            "official_employer": source["official_employer"],
            "official_career_url": source["career_url"],
            "board_source_or_api_url": source["board_url"],
            "final_url": source["career_url"],
            "vendor": source["vendor"],
            "tenant": source["tenant"],
            "fetch_method": "Reviewed official ESC20 career and Human Capital Services pages and ESC20 Terms of Use; checked only public robots/terms endpoints for the Red Rover host. No career search or job-detail route requested.",
            "fetch_result": source["status"],
            "parse_result": "No employer roster, active directory, or job payload requested; shared-board participating-employer denominator not established",
            "job_payload_evidence": "No job posting data requested or retained",
            "crawl_rules_and_terms_review": f"{source['robots']}: {source['robots_result']}. {source['terms_result']}",
            "schedule_viability": "Hold automated access and content reuse pending applicable permission and route-specific access-rule review",
            "board_verification_status": "Official career route confirmed; employer participation, job listings, application destinations, and feed not tested",
            "limits_or_next_action": source["limits"],
        })

    print("official_esc20_career_routes=2")
    print("redrover_robots_http_404=true")
    print("job_search_or_detail_requests=0")
    print("job_payloads_retained=0")


if __name__ == "__main__":
    main()
