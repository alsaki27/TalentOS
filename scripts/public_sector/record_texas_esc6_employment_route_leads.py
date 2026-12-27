"""Record ESC6 employment route leads without capturing posting content."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
TEA_INDEX = "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites"
ESC6_EMPLOYMENT = "https://www.esc6.net/employment"
ESC6_ESC_EMPLOYMENT = "https://www.esc6.net/region-6-esc-employment"
ESC6_DISTRICT_EMPLOYMENT = "https://www.esc6.net/district-employment"
ESC6_CAREERPORTAL_OVERVIEW = "https://www.esc6.net/careerportal"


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
        "tea_region6_entry": {"lead_id": "TEA-JOBS-07", "label": "ESC Consortium", "visible_target_host": "www.esc6.net", "exact_target_url": None},
        "tea_region7_duplicate_entry": {"lead_id": "TEA-JOBS-06", "label": "ESC Consortium", "visible_target_host": "www.esc6.net", "duplicate_of": "ESC06-CONSORTIUM", "note": "The local TEA link register marks the Region 7 entry as a duplicate of this Region 6 host."},
        "official_employment_landing_url": ESC6_EMPLOYMENT,
        "official_esc_employment_url": ESC6_ESC_EMPLOYMENT,
        "official_district_employment_url": ESC6_DISTRICT_EMPLOYMENT,
        "careerportal_overview_url": ESC6_CAREERPORTAL_OVERVIEW,
        "official_search_evidence": {
            "esc_jobs_page": "ESC6's official indexed employment page is titled Region 6 ESC Employment and labels a Region 6 ESC Online Employment Application System with Current Openings. No posting details were captured.",
            "district_route": "ESC6's official indexed District Employment page groups district employment links and opening summaries. No district or vacancy entries were retained.",
            "careerportal": "ESC6's official CareerPortal overview describes a configurable online employment application product; it is not itself a verified public job-board destination or participant list.",
        },
        "esc6_robots_url": "https://www.esc6.net/robots.txt",
        "esc6_robots_http_status": 200,
        "esc6_robots_review": "User-agent: * disallows /admin, /*lesson_plan, and /userFiles; Crawl-delay: 5 seconds. Employment paths are not identified among those disallows.",
        "careerportal_host_robots_result": "careerportal.esc6.net/robots.txt DNS lookup failed; this hostname was only a product-route guess and the site was not requested.",
        "terms_review": "No applicable content-reuse terms or feed authorization established for the ESC6 employment routes. No page request made during this review.",
        "source_frame_limit": "Two official employment routes are source leads only: one ESC6 employer path and one district-employment aggregation route. Neither reports an enumerated employer cohort, board participation denominator, or completeness measure. The CareerPortal product overview does not establish a public destination or client list.",
        "job_page_requested": False,
        "district_employment_page_requested": False,
        "careerportal_host_requested": False,
        "job_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "personal_registration_or_contact": False,
        "route_identity_status": "The TEA Region 6 host is esc6.net without a retained exact click path. Official ESC6 employment pages exist, but no evidence yet maps the TEA link to one specific page. Region 7's duplicate TEA host row is not treated as a Region 7 route.",
        "access_status": "Keep collection on hold pending an applicable reuse authorization or feed permission review. If visiting ESC6 employment pages, honor the published five-second crawl delay. Do not retain job posting content without a reuse basis.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc6_employment_route_leads_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    routes = [
        {
            "source_id": "texas_esc6_region_employment_system",
            "scope": "texas_region_6_esc_employment",
            "source_type": "official_education_service_center_career_route",
            "source_url": ESC6_ESC_EMPLOYMENT,
            "key": "Region 6 ESC Online Employment Application System; current openings",
            "employer": "Education Service Center Region 6",
            "coverage": "The official indexed ESC employment page identifies an online employment application system and a current-openings section for ESC6. This is one named public employer route; no job data or participant roster was reviewed.",
            "status": "Official source lead confirmed through indexed ESC6 page. Route not requested; reuse terms and feed authorization unresolved.",
            "limits": "Single ESC employer only; do not count as the separate Region 6 district-employment aggregation frame.",
            "test_id": "PSJ-0194",
        },
        {
            "source_id": "texas_esc6_district_employment_aggregation",
            "scope": "texas_region_6_district_employment_routes",
            "source_type": "regional_public_school_district_employment_aggregation_lead",
            "source_url": ESC6_DISTRICT_EMPLOYMENT,
            "key": "ESC6 District Employment page and employer/job-link groupings",
            "employer": "Public school districts linked through Education Service Center Region 6; employer cohort/count unknown",
            "coverage": "Official ESC6 index describes district employment routes and groupings. No complete district list, distinct-employer denominator, source completeness, or posting payload was retained.",
            "status": "Official aggregation route lead confirmed through indexed ESC6 page. Page itself not requested; reuse terms and feed authorization unresolved.",
            "limits": "Do not infer a district participant count from indexed job summaries or link groupings. Aggregation may include employer-hosted pages.",
            "test_id": "PSJ-0195",
        },
    ]
    snapshot["source_routes"] = routes
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")
    for route in routes:
        upsert(DATA / "public_sector_source_registry.csv", "source_id", {
            "source_id": route["source_id"],
            "scope": route["scope"],
            "source_type": route["source_type"],
            "official_source_url": route["source_url"],
            "source_vintage": f"TEA and ESC6 official indexed route/access review {DATE}",
            "source_key_or_identifier": route["key"],
            "coverage_and_use": route["coverage"],
            "official_employer": route["employer"],
            "official_career_url": route["source_url"],
            "final_url": "",
            "vendor_or_tenant": "ESC6 online employment system; provider/tenant identity not confirmed",
            "fetch_status": "Official indexed ESC6 route found; employment page itself not requested; ESC6 robots permits employment path subject to five-second crawl delay",
            "parse_status": "No employer roster or job content reviewed",
            "payload_evidence_status": "No job payload requested or retained",
            "crawl_rules_status": "ESC6 robots HTTP 200: wildcard policy disallows /admin, /*lesson_plan, /userFiles and specifies Crawl-delay: 5 seconds. No route-specific reuse permission reviewed.",
            "schedule_viability_status": "No feed tested; hold pending applicable reuse terms or explicit authorization",
            "board_verification_status": route["status"],
            "provenance_or_caveat": route["limits"] + " TEA's ESC Consortium entry shows the esc6.net host but exact click path and route identity remain unresolved.",
        })
        upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
            "test_id": route["test_id"],
            "test_date": DATE,
            "source_id": route["source_id"],
            "official_employer": route["employer"],
            "official_career_url": route["source_url"],
            "board_source_or_api_url": route["source_url"],
            "final_url": "",
            "vendor": "Unconfirmed ESC6 employment system",
            "tenant": "Education Service Center Region 6 or district-link aggregation; see source scope",
            "fetch_method": "Reviewed TEA source register and official ESC6 indexed search results; fetched only ESC6 robots.txt. Did not request employment pages, CareerPortal host, or job listings/details.",
            "fetch_result": "ESC6 robots HTTP 200 allows employment paths subject to five-second crawl delay; official search index identifies the route but no page was fetched.",
            "parse_result": route["status"],
            "job_payload_evidence": "No job posting data requested or retained",
            "crawl_rules_and_terms_review": "ESC6 robots wildcard rules disallow /admin, /*lesson_plan, /userFiles and specify Crawl-delay: 5 seconds. No content-reuse terms or feed authorization established.",
            "schedule_viability": "Hold automated collection pending applicable terms/permission; honor five-second crawl delay for any later authorized request.",
            "board_verification_status": route["status"],
            "limits_or_next_action": route["limits"] + " Resolve the TEA esc6.net host's exact route before attributing the indexed page to the TEA entry.",
        })

    print("esc6_esc_employment_route_lead=confirmed_in_official_index")
    print("esc6_district_aggregation_route_lead=confirmed_in_official_index")
    print("esc6_routes_requested=false job_payloads_retained=0 employer_denominators=unknown")


if __name__ == "__main__":
    main()
