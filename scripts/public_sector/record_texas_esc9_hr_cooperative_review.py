"""Record ESC9's district HR cooperative, Skyward exception, and ESC jobs path."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
EMPLOYMENT_PAGE = "https://www.esc9.net/employment-2"
DISTRICT_PAGE = "https://www.esc9.net/districtemployment"
COOPERATIVE_PAGE = "https://www.esc9.net/human-resources-services-cooperativ"
ESC_PAGE = "https://www.esc9.net/escemployment"
APPLITRACK_DISTRICT = "https://www.applitrack.com/Region9/onlineapp/jobpostings/view.asp?internaltransferform.Url="
APPLITRACK_ESC = "https://www.applitrack.com/esc9/onlineapp/jobpostings/view.asp?internaltransferform.Url="
BURKBURNETT_SKYWARD = "https://skyward.iscorp.com/scripts/wsisa.dll/WService=wsfinburkburnetttx/rapplmnu03.w"

SOURCES = [
    {
        "test_id": "PSJ-0188",
        "source_id": "texas_esc9_regional_district_applitrack_board",
        "scope": "texas_region_9_district_hr_cooperative_jobs",
        "source_type": "regional_public_school_district_job_board_lead",
        "name": "ESC Region 9 HR Services Cooperative district application system",
        "career_url": DISTRICT_PAGE,
        "board_url": APPLITRACK_DISTRICT,
        "vendor": "PowerSchool Applicant Tracking / AppliTrack (tenant identity inferred from official link host; contract not reviewed)",
        "tenant": "Region9",
        "robots_url": "https://www.applitrack.com/robots.txt",
        "robots_result": "HTTP 200; User-agent: * disallows /onlineapp/admin only; public posting path is not listed as disallowed",
        "terms_result": "No public content-reuse terms or feed permission located for the AppliTrack public posting tenant or ESC9 career page. No listing request made.",
        "employer": "Region 9 public school districts served through ESC9's HR Services Cooperative; named exception Burkburnett ISD uses a separate Skyward route",
        "coverage": "ESC9 states its HR Services Cooperative connects applicants with 37 school districts and that Burkburnett ISD uses its own online application. The district employment page says all other available district openings are listed on the ESC9 system. The remaining 36 are a derived potential cohort, not an independently enumerated active participant or posting denominator.",
        "status": "Official district route and AppliTrack tenant link confirmed; provider robots does not disallow the public route, but no content-reuse authorization or feed terms located. No job search or posting detail requested.",
        "limits": "Do not represent the derived 36-district remainder as verified active participation. The official page names Burkburnett as a separate route, but the full 37-district roster and each system's current coverage were not captured.",
    },
    {
        "test_id": "PSJ-0189",
        "source_id": "texas_esc9_burkburnett_skyward_career_route",
        "scope": "texas_burkburnett_isd_employment",
        "source_type": "public_school_district_individual_career_route",
        "name": "Burkburnett ISD separate Skyward application route",
        "career_url": BURKBURNETT_SKYWARD,
        "board_url": BURKBURNETT_SKYWARD,
        "vendor": "Skyward Qmlativ applicant portal (vendor/product attribution not independently verified from page)",
        "tenant": "Burkburnett ISD",
        "robots_url": "https://skyward.iscorp.com/robots.txt",
        "robots_result": "HTTP 404 Not Found; no access permission inferred",
        "terms_result": "No route-specific applicant-portal terms or content-reuse permission reviewed; portal not requested.",
        "employer": "Burkburnett Independent School District",
        "coverage": "ESC9's district employment page explicitly identifies Burkburnett ISD as using its own online application, separate from the regional district system.",
        "status": "Separate official district application route linked from the ESC9 employment page; Skyward robots endpoint returned 404. No portal page or job detail requested.",
        "limits": "One named employer path only. No vacancy, employer-site identity, terms, or application workflow was inspected.",
    },
    {
        "test_id": "PSJ-0190",
        "source_id": "texas_esc9_esc_applitrack_employment_system",
        "scope": "texas_region_9_esc_employment",
        "source_type": "official_education_service_center_career_route",
        "name": "Education Service Center Region 9 Employment Opportunities",
        "career_url": ESC_PAGE,
        "board_url": APPLITRACK_ESC,
        "vendor": "PowerSchool Applicant Tracking / AppliTrack (tenant identity inferred from official link host; contract not reviewed)",
        "tenant": "esc9",
        "robots_url": "https://www.applitrack.com/robots.txt",
        "robots_result": "HTTP 200; User-agent: * disallows /onlineapp/admin only; public posting path is not listed as disallowed",
        "terms_result": "No public content-reuse terms or feed permission located for the AppliTrack public posting tenant or ESC9 career page. No listing request made.",
        "employer": "Education Service Center Region 9",
        "coverage": "ESC9's official employment page says the route is for internal Region 9 ESC positions and links a separate AppliTrack tenant from the district application system.",
        "status": "Official ESC-only route and separate AppliTrack tenant confirmed; no job search or posting detail requested. Content reuse permission remains unresolved.",
        "limits": "Single ESC employer path, distinct from the district-cooperative tenant. No vacancy or applicant route details retained.",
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
        "official_employment_overview_url": EMPLOYMENT_PAGE,
        "official_district_employment_url": DISTRICT_PAGE,
        "official_hr_services_cooperative_url": COOPERATIVE_PAGE,
        "official_esc_employment_url": ESC_PAGE,
        "reported_public_district_scope": 37,
        "district_scope_page_statement": "ESC9 reports 37 school districts in its regional employment scope. Its HR Services Cooperative page describes an online application system and district posting assistance.",
        "district_board_target_url": APPLITRACK_DISTRICT,
        "district_board_system": "PowerSchool Applicant Tracking / AppliTrack, based on official link hostname; agreement not reviewed",
        "district_board_target_source": "Anchor target from the official ESC9 district employment page; no target page requested",
        "burkburnett_exception_employer": "Burkburnett ISD",
        "burkburnett_exception_target_url": BURKBURNETT_SKYWARD,
        "burkburnett_exception_robots_url": "https://skyward.iscorp.com/robots.txt",
        "burkburnett_exception_robots_http_status": 404,
        "esc9_district_scope_exception_count": 1,
        "potential_district_cooperative_residual": 36,
        "potential_residual_basis": "Arithmetic residual 37 reported regional districts minus one officially named Burkburnett ISD separate-application exception. Not an enumerated or verified active board-participant count.",
        "applitrack_robots_url": "https://www.applitrack.com/robots.txt",
        "applitrack_robots_http_status": 200,
        "applitrack_robots_body": "User-agent: *\nDisallow: /*/onlineapp/admin\n",
        "applitrack_general_use_terms": "No public automated-access/content-reuse permission located in reviewed official pages or vendor search results. Robots allowance for public paths does not establish reuse permission.",
        "esc9_robots_url": "https://www.esc9.net/robots.txt",
        "esc9_robots_http_status": 200,
        "esc9_robots_review": "Default policy allows all crawlers except /admin, /*lesson_plan, and /userFiles; Crawl-delay: 5 seconds. Employment overview and district/ESC career routes are not listed as disallowed.",
        "esc9_website_terms_review": "No separate website content-reuse terms were located from the official career pages; no reuse permission inferred.",
        "source_routes": SOURCES,
        "district_job_detail_urls_requested": 0,
        "esc_job_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "personal_registration_or_contact": False,
        "source_frame_limit": "37 is ESC9-reported district service/employment scope, not a distinct legal-employer roster. One named district is an explicit separate-system exception. The residual of 36 is only a potential cooperative cohort, not verified board enrollment or active vacancy coverage.",
        "reuse_status": "No automated collection or redistribution until content-reuse authorization or another documented permission basis is established. No posting detail was requested or retained.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc9_hr_cooperative_review_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    for source in SOURCES:
        upsert(DATA / "public_sector_source_registry.csv", "source_id", {
            "source_id": source["source_id"],
            "scope": source["scope"],
            "source_type": source["source_type"],
            "official_source_url": DISTRICT_PAGE if "district" in source["source_id"] or "burkburnett" in source["source_id"] else ESC_PAGE,
            "source_vintage": f"ESC9 official employment and HR Cooperative review {DATE}",
            "source_key_or_identifier": source["name"],
            "coverage_and_use": source["coverage"],
            "official_employer": source["employer"],
            "official_career_url": source["career_url"],
            "final_url": source["career_url"],
            "vendor_or_tenant": f"{source['vendor']}; {source['tenant']}",
            "fetch_status": f"Official route confirmed; {source['robots_result']}; no job posting/detail route requested",
            "parse_status": "Official aggregate scope/route evidence only; no posting roster or payload retained",
            "payload_evidence_status": "No job payload requested or retained",
            "crawl_rules_status": f"{source['robots_url']}: {source['robots_result']}. ESC9 robots: HTTP 200; five-second crawl delay; relevant official route allowed. {source['terms_result']}",
            "schedule_viability_status": "No feed tested; automated reuse not cleared pending applicable permission",
            "board_verification_status": source["status"],
            "provenance_or_caveat": source["limits"],
        })
        upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
            "test_id": source["test_id"],
            "test_date": DATE,
            "source_id": source["source_id"],
            "official_employer": source["employer"],
            "official_career_url": source["career_url"],
            "board_source_or_api_url": source["board_url"],
            "final_url": source["career_url"],
            "vendor": source["vendor"],
            "tenant": source["tenant"],
            "fetch_method": "Reviewed official ESC9 employment, district-employment, and HR-cooperative route pages under the published five-second crawl delay; checked only vendor robots files. Did not request AppliTrack or Skyward job postings/details.",
            "fetch_result": f"Official route confirmed; {source['robots_result']}; no external posting page requested",
            "parse_result": "Aggregate official scope and route links only; no posting inventory or active participant list retained",
            "job_payload_evidence": "No job posting data requested or retained",
            "crawl_rules_and_terms_review": f"ESC9 robots HTTP 200; five-second delay; career paths allowed. {source['robots_url']}: {source['robots_result']}. {source['terms_result']}",
            "schedule_viability": "No feed tested; no content-reuse permission established",
            "board_verification_status": "Official career route confirmed; no job-board listing or application detail fetched",
            "limits_or_next_action": source["limits"],
        })

    print("official_esc9_routes=3")
    print("reported_public_district_scope=37; named_separate_system_exception=Burkburnett_ISD")
    print("potential_residual_cooperative_districts=36_not_verified_participants")
    print("applitrack_robots_http_200_public_path_not_disallowed=true")
    print("burkburnett_skyward_robots_http_404=true")
    print("job_details_requested=0 job_payloads_retained=0")


if __name__ == "__main__":
    main()
