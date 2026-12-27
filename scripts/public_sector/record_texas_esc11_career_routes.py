"""Record ESC11 consortium routes and aggregate nonparticipant directory counts."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
TEA_INDEX = "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites"
CAREERS = "https://www.esc11.net/what-we-do/departments/hr/careers-with-region-11"
SKYWARD = "https://skyward.iscorp.com/Esc11TXBus/ApplicantTracking/JobBoard/ViewJobPostings"
SCHOOLSPRING = "https://region11.schoolspring.com/"
NONPARTICIPANTS = "https://www.esc11.net/what-we-do/departments/hr/careers-with-region-11/non-participating-consortium-job-board"
ROUTES = [
    {
        "source_id": "texas_esc11_member_school_skyward_board",
        "test_id": "PSJ-0207",
        "scope": "texas_region_11_consortium_school_jobs",
        "source_type": "regional_public_school_consortium_job_board_lead",
        "name": "ESC Region 11 member district and charter consortium job board",
        "official_url": CAREERS,
        "board_url": SKYWARD,
        "vendor": "Skyward Applicant Tracking route; vendor/product not independently confirmed",
        "employer": "ESC Region 11 member school districts and charter schools; participants unknown",
        "coverage": "ESC11's official career page says applicants can apply to member districts and charter schools through its consortium board and links the Skyward job-board route.",
        "status": "Official link confirmed; Skyward robots returned HTTP 404. Board not requested; no access permission inferred.",
        "limits": "No participating district/charter list or count confirmed. Regional service scope of 76 districts and 17 public charter schools is separate.",
    },
    {
        "source_id": "texas_esc11_esc_schoolspring_board",
        "test_id": "PSJ-0208",
        "scope": "texas_region_11_esc_employment",
        "source_type": "official_education_service_center_career_route",
        "name": "Jobs at Education Service Center Region 11 via SchoolSpring",
        "official_url": CAREERS,
        "board_url": SCHOOLSPRING,
        "vendor": "SchoolSpring tenant region11.schoolspring.com",
        "employer": "Education Service Center Region 11",
        "coverage": "ESC11's official career page separately links jobs at Education Service Center Region 11 through the region11.schoolspring.com tenant.",
        "status": "Official link confirmed; tenant robots HTTP 200 has no disallow directives. Board not requested; reuse authorization unresolved.",
        "limits": "One ESC employer path, separate from member district/charter consortium route.",
    },
    {
        "source_id": "texas_esc11_nonparticipant_career_directory",
        "test_id": "PSJ-0209",
        "scope": "texas_region_11_nonconsortium_school_career_links",
        "source_type": "regional_nonparticipant_school_career_directory",
        "name": "ESC Region 11 nonparticipating consortium district and charter career directory",
        "official_url": NONPARTICIPANTS,
        "board_url": NONPARTICIPANTS,
        "vendor": "Mixed external employer sites",
        "employer": "Named public and private school career destinations; legal-employer cohort unresolved",
        "coverage": "Official page describes links to district and charter school websites that do not participate in the Region 11 consortium. A count-only extraction found 82 unique school-like anchor labels and 51 distinct external URLs; the list also includes private schools and some targets may be routes rather than unique employers.",
        "status": "Official directory page HTTP 200; only aggregate counts, byte length, and hash retained. No external destination or posting page requested.",
        "limits": "82 labels/51 URLs are directory link units, not public-employer or job-board participant denominators. The directory is mixed public/private and duplicate destinations may occur.",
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
        "tea_lead": {"lead_id": "TEA-JOBS-12", "region": "ESC11 Region 11 - Fort Worth", "label": "Employment Page", "host": "www.esc11.net"},
        "official_career_page_url": CAREERS,
        "career_page_http_status": 200,
        "career_page_sha256": "469AC5168122D143F2C85DE595FC5AA6C7ACA7FCBA6EFF61D73E8B53917D369B",
        "official_career_page_bytes": 76227,
        "official_routes": [
            {"label": "ESC Region 11 Job Board", "url": SKYWARD, "scope": "member districts and charter schools"},
            {"label": "Apply for Region 11 jobs", "url": SCHOOLSPRING, "scope": "ESC11 employment"},
            {"label": "Non-Participating Consortium Job Board", "url": NONPARTICIPANTS, "scope": "separate district/charter career links"},
        ],
        "nonparticipant_directory_url": NONPARTICIPANTS,
        "nonparticipant_directory_http_status": 200,
        "nonparticipant_directory_sha256": "7C643FC09ABD70A156CE764CB1E6C1B633120B840CDB33E93BA8D1FB325CCD04",
        "nonparticipant_directory_page_bytes": 81972,
        "school_like_unique_anchor_label_count": 82,
        "distinct_external_url_count_for_school_like_labels": 51,
        "directory_count_method": "Count-only extraction of unique anchor label/URL pairs whose labels contain ISD, CISD, School(s), Academy/Academies, Charter, or Education; count distinct external URLs for those labels. Individual labels and URLs are not retained.",
        "directory_frame_limit": "Link labels include public and private schools; destinations may represent multiple routes or non-employers. These are not unique legal employers, public-only entities, or verified board participants.",
        "reported_region_service_scope": {"public_school_districts": 76, "public_charter_schools": 17, "source_url": "https://www.esc11.net/who-we-are/about-esc-r11", "unit_note": "Publisher-reported regional service counts, separate from consortium membership."},
        "esc11_robots_url": "https://www.esc11.net/robots.txt",
        "esc11_robots_http_status": 200,
        "esc11_robots_review": "User-agent: * specifies Crawl-delay: 5 seconds; employment and nonparticipant directory paths are not disallowed.",
        "skyward_robots_url": "https://skyward.iscorp.com/robots.txt",
        "skyward_robots_http_status": 404,
        "skyward_access_note": "No access permission inferred; no Skyward board page requested.",
        "schoolspring_robots_url": "https://region11.schoolspring.com/robots.txt",
        "schoolspring_robots_http_status": 200,
        "schoolspring_robots_body": "User-agent: *\\nDisallow: (empty)",
        "terms_review": "No route-specific automated collection or redistribution authorization established. Robots allowance does not grant reuse permission.",
        "routes": ROUTES,
        "job_board_pages_requested": False,
        "external_school_career_destinations_requested": 0,
        "job_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "personal_registration_or_contact": False,
        "access_status": "No board or external school career destination requested. Skyward robots returned 404; SchoolSpring robots allows public paths but reuse terms remain unresolved. Honor ESC11's five-second first-party crawl delay for authorized future requests.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc11_career_routes_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    for route in ROUTES:
        upsert(DATA / "public_sector_source_registry.csv", "source_id", {
            "source_id": route["source_id"],
            "scope": route["scope"],
            "source_type": route["source_type"],
            "official_source_url": route["official_url"],
            "source_vintage": f"TEA and ESC11 official route/directory review {DATE}",
            "source_key_or_identifier": route["name"],
            "coverage_and_use": route["coverage"],
            "official_employer": route["employer"],
            "official_career_url": route["official_url"],
            "final_url": route["board_url"],
            "vendor_or_tenant": route["vendor"],
            "fetch_status": route["status"],
            "parse_status": "Official route evidence and aggregate directory counts only; no external posting content retained",
            "payload_evidence_status": "No job payload requested or retained",
            "crawl_rules_status": "ESC11 robots specifies five-second delay; Region11 SchoolSpring robots allows wildcard paths; Skyward robots returned HTTP 404. No reuse permission inferred.",
            "schedule_viability_status": "No feed tested; hold pending applicable terms or explicit authorization",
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
            "fetch_method": "Reviewed TEA and ESC11 official career pages under the published five-second crawl delay; extracted only route links. Fetched only Skyward and SchoolSpring robots files. Nonparticipant directory was reduced to aggregate count/hash; no external destination or job posting requested.",
            "fetch_result": "ESC11 official career page HTTP 200. Skyward robots HTTP 404. Region11 SchoolSpring robots HTTP 200 allows wildcard paths.",
            "parse_result": route["status"],
            "job_payload_evidence": "No job posting data requested or retained",
            "crawl_rules_and_terms_review": "ESC11 robots specifies five-second crawl delay. SchoolSpring robots allows public paths; Skyward robots returned 404. No reuse permission established.",
            "schedule_viability": "Hold automated collection pending permission; no external board page requested.",
            "board_verification_status": route["status"],
            "limits_or_next_action": route["limits"] + " Confirm member coverage and permissions before integrating listings.",
        })

    print("esc11_job_routes=2; nonparticipant_directory_links=82_labels_51_urls")
    print("esc11_region_scope=76_districts_17_charters; participants=unknown")
    print("esc11_board_pages_requested=false job_payloads_retained=0")


if __name__ == "__main__":
    main()
