"""Record ESC19's official public career page and its source-frame limits."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
SOURCE_ID = "texas_esc19_official_career_and_district_routes"
TEST_ID = "PSJ-0179"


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
    page_url = "https://www.esc19.net/employment-opportunities"
    snapshot = {
        "source_id": SOURCE_ID,
        "reviewed_at_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "official_tea_index_url": "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites",
        "official_employment_page_url": page_url,
        "robots_url": "https://www.esc19.net/robots.txt",
        "robots_http_status": 200,
        "robots_response_bytes": 17444,
        "robots_crawl_delay_seconds": 5,
        "robots_employment_page_allowed": True,
        "official_page_scope": "ESC19 Job Openings, Regional Job Openings, District Job Openings, and Other Job Openings sections.",
        "visible_opening_counts_on_reviewed_page": {
            "ESC19_vacancy_titles": 20,
            "UTEP_regional_vacancy_titles": 1,
        },
        "visible_external_career_route_counts": {
            "District_Job_Openings_section": 19,
            "Other_Job_Openings_section": 1,
            "regional_UTEP_route": 1,
            "total_routes": 21,
        },
        "privacy_policy_url": "https://www.esc19.net/website-privacy-policy",
        "terms_or_content_reuse_license": "No separate website terms or content-reuse licence was linked from the reviewed employment page; the linked Privacy Policy addresses personal-data practices only. No reuse permission inferred.",
        "individual_employer_names_or_career_urls_retained": 0,
        "individual_vacancy_titles_or_descriptions_retained": 0,
        "individual_vacancy_detail_routes_requested": 0,
        "feed_or_api_tested": False,
        "source_frame_limit": "Current page link/card totals are route and vacancy observations, not unique legal-employer or complete Region 19 coverage denominators. The district section contains a mixed education-employer set; parentage and source completeness are unresolved.",
        "use_status": "Official career page confirmed and robots allows it with a five-second crawl delay. No feed permission or reuse licence established; no individual posting content was retained or integrated.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc19_career_page_review_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    upsert(DATA / "public_sector_source_registry.csv", "source_id", {
        "source_id": SOURCE_ID,
        "scope": "texas_region_19_esc_and_school_employer_career_routes",
        "source_type": "official_regional_career_route_page",
        "official_source_url": page_url,
        "source_vintage": f"ESC19 official employment page and robots review {DATE}",
        "source_key_or_identifier": "Official career page; source-specific vacancy and route observations only",
        "coverage_and_use": "ESC19 page presents ESC19, regional/UTEP, district, and other job routes. Observed counts are page-level snapshots, not a complete regional hiring-employer denominator.",
        "official_employer": "Education Service Center Region 19; linked district, charter, and higher-education hiring organizations vary",
        "official_career_url": page_url,
        "final_url": page_url,
        "vendor_or_tenant": "ESC19 page hosted on Finalsite; district application destinations vary",
        "fetch_status": "official page reviewed in browser; robots HTTP 200; employment path allowed with 5-second crawl delay; no local posting fetch",
        "parse_status": "20 ESC19 vacancy titles and 21 external career routes observed; entity-level roster not retained",
        "payload_evidence_status": "Vacancy cards were visible on the official page; no individual title, description, salary, or posting payload retained",
        "crawl_rules_status": "robots.txt HTTP 200; page path allowed; crawl delay 5 seconds. Linked Privacy Policy covers personal-data practices; no separate content-reuse licence found on the reviewed page.",
        "schedule_viability_status": "No feed/API tested; automated reuse not cleared without applicable permission or licence",
        "board_verification_status": "official career page and route directory verified; exact employer coverage, application destinations, and feed remain unresolved",
        "provenance_or_caveat": "Page displayed 20 ESC19 vacancy titles, one UTEP regional vacancy title, 19 links in District Job Openings, and one link in Other Job Openings. No entity names, route URLs, or individual vacancy content were retained. These values are page observations, not complete coverage counts.",
    })
    upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
        "test_id": TEST_ID,
        "test_date": DATE,
        "source_id": SOURCE_ID,
        "official_employer": "Education Service Center Region 19; linked public education employers vary",
        "official_career_url": page_url,
        "board_source_or_api_url": page_url,
        "final_url": page_url,
        "vendor": "Finalsite for ESC19 site; linked application vendors vary",
        "tenant": "ESC Region 19, districts, charter/private education entities, UTEP, and Windham School District routes",
        "fetch_method": "Reviewed official career page and linked privacy notice; checked robots rules with a descriptive user agent. No local request for posting details or external career portals.",
        "fetch_result": "Robots HTTP 200; /employment-opportunities allowed with crawl-delay 5. Page displayed 20 ESC19 vacancy titles, one UTEP regional vacancy, and 21 external career-route links across the listed sections.",
        "parse_result": "Aggregate page counts only; no route roster, legal-employer crosswalk, feed, or completeness denominator established",
        "job_payload_evidence": "Vacancy cards were visible on the official page; no individual title, description, salary, or posting payload retained",
        "crawl_rules_and_terms_review": "Privacy page addresses personal-data practices only. No separate website terms/content-reuse licence found on the reviewed page; robots allows the career path with a five-second crawl delay. No reuse permission inferred.",
        "schedule_viability": "No feed/API tested; automated reuse not cleared",
        "board_verification_status": "official first-party career route confirmed; external destinations and full source coverage not tested",
        "limits_or_next_action": "Treat vacancy and route counts as dated page observations only. Resolve unique employer identities, region coverage, and application ownership from authorized sources; do not collect or distribute individual postings until terms or an explicit reuse basis are established.",
    })
    print("esc19_vacancy_titles=20")
    print("external_career_routes=21")
    print("robots_http_status=200 crawl_delay_seconds=5 employment_page_allowed=true")
    print("individual_postings_retained=0 feed_tested=false")


if __name__ == "__main__":
    main()
