"""Record ESC11's consortium board and robots-blocked nonparticipant directory."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
CAREERS_PAGE = "https://www.esc11.net/what-we-do/departments/hr/careers-with-region-11"
DISTRICT_SCOPE_PAGE = "https://www.esc11.net/who-we-serve/public-schools"
CHARTER_SCOPE_PAGE = "https://www.esc11.net/who-we-serve/charter-schools"
BLOCKED_ROUTE = "https://www.esc11.net/what-we-do/departments/hr/careers-with-region-11/regional-jobs-board"
TENANT = "https://region11.schoolspring.com/"

SOURCES = [
    {
        "test_id": "PSJ-0185",
        "source_id": "texas_esc11_consortium_school_job_board",
        "scope": "texas_region_11_consortium_district_charter_and_esc_jobs",
        "source_type": "regional_education_job_board_lead",
        "name": "ESC Region 11 Consortium Job Board",
        "career_url": TENANT,
        "board_url": TENANT,
        "vendor": "PowerSchool SchoolSpring",
        "tenant": "region11.schoolspring.com",
        "robots_url": TENANT + "robots.txt",
        "robots_result": "HTTP 200; User-agent: *; Disallow: (blank)",
        "terms_url": TENANT + "about/termsofuse.cfm",
        "terms_result": "HTTP 200 JavaScript application shell; no substantive tenant terms text in direct response. General SchoolSpring terms permit only personal, non-commercial use and require written consent for reproduction or redistribution.",
        "employer": "ESC Region 11 and participating member school districts and charter LEAs; participants not enumerated",
        "coverage": "ESC11 says applicants can apply to the ESC and participating member districts and charter schools through a consortium job board. It separately links districts and charters that do not participate. ESC11 reports service scope of 76 public school districts and 17 public charter LEAs, but publishes no board participant count.",
        "status": "Official consortium route confirmed; tenant robots permits all paths, but tenant terms are a JavaScript shell and general SchoolSpring terms restrict reuse without written consent. The official nonparticipant link-directory path is disallowed by ESC11 robots; no posting search or detail requested.",
        "limits": "The 76-district and 17-charter service-scope counts are not a participant denominator. The nonparticipant directory is disallowed by the publisher's robots file and was not opened. Do not infer consortium participation or route completeness from ESC11's service scope.",
    },
    {
        "test_id": "PSJ-0186",
        "source_id": "texas_esc11_nonparticipant_career_link_directory",
        "scope": "texas_region_11_nonparticipating_district_and_charter_career_routes",
        "source_type": "official_regional_career_link_directory_lead",
        "name": "ESC Region 11 Non-Participating Consortium District and Charter Career Links",
        "career_url": BLOCKED_ROUTE,
        "board_url": BLOCKED_ROUTE,
        "vendor": "ESC Region 11 official website; destination sites vary",
        "tenant": "careers-with-region-11/regional-jobs-board",
        "robots_url": "https://www.esc11.net/robots.txt",
        "robots_result": "HTTP 200; User-agent: *; Crawl-delay: 5; Disallow: /what-we-do/departments/hr/careers-with-region-11/regional-jobs-board$ and query/trailing variants",
        "terms_url": "https://www.esc11.net/privacy-policys",
        "terms_result": "The linked ESC11 Privacy Policy addresses personal data; no separate website content-reuse terms were located in the reviewed career-page links. The specific directory route is disallowed by robots.",
        "employer": "Non-participating Region 11 district and charter career sites; names and count not retained",
        "coverage": "ESC11's official careers page links a separate route for districts and charters that do not participate in its consortium board. It directs users to apply to those organizations separately.",
        "status": "Official directory route disclosed, but robots explicitly disallows the path for wildcard user agents. Directory page was not requested; no linked employer or board route was enumerated.",
        "limits": "A single disallowed directory URL is a source lead, not a count of nonparticipating employers. Do not fetch or infer its links absent a changed robots rule or explicit permission.",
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
        "official_public_school_scope_page": DISTRICT_SCOPE_PAGE,
        "official_charter_scope_page": CHARTER_SCOPE_PAGE,
        "reported_service_scope": {"public_school_districts": 76, "charter_leas": 17},
        "consortium_board_url": TENANT,
        "consortium_robots_url": TENANT + "robots.txt",
        "consortium_robots_http_status": 200,
        "consortium_robots_body": "# https://www.robotstxt.org/robotstxt.html\nUser-agent: *\nDisallow:\n",
        "tenant_terms_url": TENANT + "about/termsofuse.cfm",
        "tenant_terms_http_status": 200,
        "tenant_terms_response": "JavaScript application shell only; no substantive tenant terms text available in direct response.",
        "general_vendor_terms_url": "https://www.schoolspring.com/termsofuse",
        "general_vendor_terms_review": "SchoolSpring published terms limit use to personal, non-commercial use and prohibit reproduction, redistribution, or publication without written approval.",
        "official_nonparticipant_route": BLOCKED_ROUTE,
        "esc11_robots_url": "https://www.esc11.net/robots.txt",
        "esc11_robots_http_status": 200,
        "esc11_robots_crawl_delay_seconds": 5,
        "esc11_nonparticipant_path_disallowed": True,
        "esc11_terms_review": "Official careers page links a Privacy Policy; a separate content-reuse licence was not located in the reviewed page. The robots restriction applies to the nonparticipant directory route.",
        "source_routes": SOURCES,
        "board_participant_count": None,
        "nonparticipant_directory_requested": False,
        "job_search_or_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "personal_registration_or_contact": False,
        "reuse_status": "Hold SchoolSpring job-content collection and redistribution pending written authorization or documented permission. Do not request the nonparticipant directory while ESC11 robots disallows the path.",
        "source_frame_limit": "Publisher-reported school service scope is not a participating-employer denominator. Participating consortium employers and the blocked nonparticipant link roster are unknown.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc11_consortium_access_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    for source in SOURCES:
        upsert(DATA / "public_sector_source_registry.csv", "source_id", {
            "source_id": source["source_id"],
            "scope": source["scope"],
            "source_type": source["source_type"],
            "official_source_url": CAREERS_PAGE,
            "source_vintage": f"ESC11 official career and scope pages; robots/terms review {DATE}",
            "source_key_or_identifier": source["name"],
            "coverage_and_use": source["coverage"],
            "official_employer": source["employer"],
            "official_career_url": source["career_url"],
            "final_url": source["career_url"],
            "vendor_or_tenant": f"{source['vendor']}; {source['tenant']}",
            "fetch_status": f"Official route confirmed; {source['robots_result']}; no listing or directory page requested",
            "parse_status": "No board participants, nonparticipant organizations, or job payloads enumerated",
            "payload_evidence_status": "No job payload requested or retained",
            "crawl_rules_status": f"{source['robots_url']}: {source['robots_result']}. {source['terms_url']}: {source['terms_result']}",
            "schedule_viability_status": "held pending applicable reuse authorization; do not fetch robots-disallowed nonparticipant path",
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
            "fetch_method": "Reviewed official ESC11 careers and service-scope pages; checked SchoolSpring robots/terms and ESC11 robots only. Did not request the disallowed directory, any job search, or posting details.",
            "fetch_result": source["status"],
            "parse_result": "No participant roster or job payload requested; consortium and nonparticipant employer denominators remain unknown",
            "job_payload_evidence": "No job posting data requested or retained",
            "crawl_rules_and_terms_review": f"{source['robots_url']}: {source['robots_result']}. {source['terms_url']}: {source['terms_result']}",
            "schedule_viability": "Hold collection pending reuse authorization; robots-disallowed ESC11 route was not requested",
            "board_verification_status": "Official career route confirmed; employers, postings, and application destinations not enumerated",
            "limits_or_next_action": source["limits"],
        })

    print("official_esc11_routes_recorded=2")
    print("reported_service_scope=76_districts_17_charter_leas")
    print("schoolspring_robots_http_200_blank_disallow=true")
    print("schoolspring_tenant_terms_http_200_js_shell=true")
    print("esc11_nonparticipant_directory_robots_disallowed=true")
    print("nonparticipant_directory_requested=false job_payloads_retained=0")


if __name__ == "__main__":
    main()
