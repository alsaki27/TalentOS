"""Record ESC20's current career links and unresolved job-board service mapping."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
TEA_INDEX = "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites"
ESC_EMPLOYMENT = "https://www.esc20.net/apps/pages/esc-employment-home"
HCS_COOP = "https://www.esc20.net/apps/pages/human-capital-services-cooperative"
DISTRICT_CAREER_SITE = "https://jobs.redroverk12.com/org/esc20CareerSite"
ESC_CAREER_SITE = "https://secure4.saashr.com/ta/6174528.careers?CareersSearch"
ROUTES = [
    {
        "source_id": "texas_esc20_redrover_district_charter_careers",
        "test_id": "PSJ-0216",
        "scope": "texas_region_20_district_charter_careers",
        "source_type": "regional_public_school_district_charter_career_site_lead",
        "name": "ESC20 School District and Charter School Employment Opportunities",
        "career_url": DISTRICT_CAREER_SITE,
        "board_url": DISTRICT_CAREER_SITE,
        "vendor": "Red Rover K12 career site",
        "employer": "Region 20 school districts and charter schools; current participating roster unknown",
        "coverage": "ESC20's official external-applicant page links a Red Rover career site for school district and charter-school positions. The site may overlap with the ESC20 Job Posting Board service, but no distinct tenant/identity evidence was established.",
        "status": "Official outbound link confirmed. jobs.redroverk12.com robots returned HTTP 404; destination page not requested and no access permission inferred.",
        "limits": "The external career site is a route lead, not a verified employer denominator. HCS cooperative participants are not enumerated.",
    },
    {
        "source_id": "texas_esc20_esc_ukg_career_site",
        "test_id": "PSJ-0217",
        "scope": "texas_region_20_esc_employment",
        "source_type": "official_education_service_center_career_route",
        "name": "ESC20 External Applicants career search via UKG",
        "career_url": ESC_EMPLOYMENT,
        "board_url": ESC_CAREER_SITE,
        "vendor": "UKG SaaSHR tenant secure4.saashr.com, tenant number 6174528 per official link",
        "employer": "Education Service Center Region 20",
        "coverage": "ESC20's official employment page links its own external applicant career search as a separate route from district and charter positions.",
        "status": "Official outbound link confirmed. UKG robots explicitly disallows all paths to User-agent: *; no portal page requested.",
        "limits": "One ESC employer career route. Wildcard robots disallow applies to the discovered portal path; do not access absent compatible authorization.",
    },
    {
        "source_id": "texas_esc20_hcs_job_posting_board_service",
        "test_id": "PSJ-0218",
        "scope": "texas_region_20_human_capital_services_cooperative_job_board",
        "source_type": "regional_education_job_board_service_lead",
        "name": "ESC20 Job Posting Board service in Human Capital Services Cooperative",
        "career_url": HCS_COOP,
        "board_url": "",
        "vendor": "Potential Red Rover relationship unconfirmed",
        "employer": "LEAs enrolled in ESC20 Human Capital Services Cooperative; member roster not publicly enumerated",
        "coverage": "ESC20's HCS 26-27 cooperative advertises unlimited access to an ESC20 Job Posting Board and customizable LEA career sites. Its current public school/charter careers link points to Red Rover, but no evidence proves these are the same service or a distinct second board.",
        "status": "Official cooperative service description confirmed via indexed ESC20 source. Exact job-board destination and participant roster unknown; no board page requested.",
        "limits": "Service offer, not an independently verified public board endpoint. Do not count it separately from Red Rover until route identity is resolved.",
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
        "tea_lead": {"lead_id": "TEA-JOBS-22", "region": "ESC20 Region 20 - San Antonio", "label": "Employment Page", "host": "www.applitrack.com"},
        "official_esc_employment_page_url": ESC_EMPLOYMENT,
        "esc_employment_page_http_status": 200,
        "esc_employment_page_sha256": "3DF63F235054CC0CEA481C837A643783A3F51EC71EEE501689D5D6756D71570B",
        "hcs_cooperative_page_url": HCS_COOP,
        "hcs_cooperative_page_sha256": "A914A4D45319C1A3C18631EA12229762144B35F5BC38F45ECEF3807BC44054C5",
        "official_outbound_routes": [
            {"label": "External Applicants", "url": ESC_CAREER_SITE, "scope": "ESC20 jobs"},
            {"label": "School District and Charter School Employment Opportunities", "url": DISTRICT_CAREER_SITE, "scope": "district/charter positions"},
        ],
        "job_posting_board_service": "HCS 26-27 cooperative offers unlimited access to an ESC-20 Job Posting Board and customizable LEA career sites. Exact board destination is not established from reviewed route links.",
        "board_service_to_redrover_relation": "Unresolved; the Red Rover route is explicitly labeled School District and Charter School Positions, while the HCS service page uses a separate Job Posting Board label.",
        "tea_applitrack_host_relation": "TEA shows www.applitrack.com; current ESC20 pages link Red Rover for district/charter positions and UKG for ESC positions. No AppliTrack tenant path or current relation was established.",
        "esc20_robots_url": "https://www.esc20.net/robots.txt",
        "esc20_robots_http_status": 200,
        "esc20_robots_review": "User-agent: * disallows /apps/email/* and specifies Crawl-delay: 5 seconds; reviewed overview pages are not disallowed.",
        "redrover_robots_url": "https://jobs.redroverk12.com/robots.txt",
        "redrover_robots_http_status": 404,
        "redrover_access_note": "No access permission inferred; destination page not requested.",
        "ukg_robots_url": "https://secure4.saashr.com/robots.txt",
        "ukg_robots_http_status": 200,
        "ukg_robots_review": "User-agent: GoogleOther allows /ta/fs. User-agent: * disallows /, covering the ESC20 career route for wildcard agents.",
        "applitrack_robots_url": "https://www.applitrack.com/robots.txt",
        "applitrack_robots_http_status": 200,
        "applitrack_robots_review": "User-agent: * disallows /*/onlineapp/admin; no official current tenant URL was identified.",
        "terms_review": "No applicable content reuse permission or feed authorization established for Red Rover. UKG wildcard robots disallows the discovered path. The HCS Job Posting Board endpoint remains unknown.",
        "routes": ROUTES,
        "current_hcs_participant_denominator": None,
        "job_board_pages_requested": False,
        "job_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "personal_registration_or_contact": False,
        "access_status": "No external career or job-board page requested. Do not access the UKG route under the wildcard disallow. Red Rover robots returned 404; no permission inferred. Resolve HCS service mapping and board permissions before integration.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc20_career_route_split_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    for route in ROUTES:
        upsert(DATA / "public_sector_source_registry.csv", "source_id", {
            "source_id": route["source_id"],
            "scope": route["scope"],
            "source_type": route["source_type"],
            "official_source_url": route["career_url"],
            "source_vintage": f"TEA and ESC20 official route/access review {DATE}",
            "source_key_or_identifier": route["name"],
            "coverage_and_use": route["coverage"],
            "official_employer": route["employer"],
            "official_career_url": route["career_url"],
            "final_url": route["board_url"],
            "vendor_or_tenant": route["vendor"],
            "fetch_status": route["status"],
            "parse_status": "Official overview/route evidence only; no external career or job-board content requested",
            "payload_evidence_status": "No job payload requested or retained",
            "crawl_rules_status": "ESC20 robots specifies five-second delay. Red Rover robots returned 404; UKG robots disallows all wildcard paths; AppliTrack tenant not identified.",
            "schedule_viability_status": "Held pending valid route permissions and applicable terms; UKG route disallowed for wildcard agents",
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
            "fetch_method": "Reviewed ESC20 employment and HCS cooperative overview pages under the five-second crawl delay; extracted only outbound links/service description. Fetched robots files for Red Rover, UKG, and AppliTrack; no external career or job-board page requested.",
            "fetch_result": "ESC20 pages HTTP 200. Red Rover robots HTTP 404; UKG robots HTTP 200 disallows wildcard paths; AppliTrack robots HTTP 200 disallows admin paths only, but no current tenant identified.",
            "parse_result": route["status"],
            "job_payload_evidence": "No job posting data requested or retained",
            "crawl_rules_and_terms_review": "No external posting page requested. UKG wildcard robots disallows the discovered ESC20 route; Red Rover robots returned 404; HCS board endpoint unknown. No reuse authorization established.",
            "schedule_viability": "Do not schedule collection until the board endpoint, terms, and compatible permission are established.",
            "board_verification_status": route["status"],
            "limits_or_next_action": route["limits"],
        })

    print("esc20_current_routes=RedRover_district_charter_and_UKG_ESC")
    print("esc20_hcs_job_board_service_mapping=unresolved; participants=unknown")
    print("esc20_external_pages_requested=false job_payloads_retained=0")


if __name__ == "__main__":
    main()
