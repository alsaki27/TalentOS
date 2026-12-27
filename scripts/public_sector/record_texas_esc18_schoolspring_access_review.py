"""Record ESC18's two officially linked SchoolSpring routes and access gate."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
SNAPSHOT_PATH = DATA / f"source-snapshots/texas_esc18_schoolspring_gate_{DATE}.json"

SOURCES = [
    {
        "source_id": "texas_esc18_consortium_school_district_jobs",
        "scope": "texas_region_18_consortium_district_jobs",
        "name": "Region 18 Consortium Job Board",
        "tenant": "region18.schoolspring.com",
        "url": "https://region18.schoolspring.com/",
        "robots": "https://region18.schoolspring.com/robots.txt",
        "terms": "https://region18.schoolspring.com/about/termsofuse.cfm",
        "robots_sha256": "90d24bc3bf698ac1e173739502298ccca72adf1f564fab05f484b8c48d1cadd2",
    },
    {
        "source_id": "texas_esc18_education_service_center_jobs",
        "scope": "texas_region_18_esc_employment",
        "name": "Region 18 Education Service Center Job Board",
        "tenant": "esc18.schoolspring.com",
        "url": "https://esc18.schoolspring.com/",
        "robots": "https://esc18.schoolspring.com/robots.txt",
        "terms": "https://esc18.schoolspring.com/about/termsofuse.cfm",
        "robots_sha256": "90d24bc3bf698ac1e173739502298ccca72adf1f564fab05f484b8c48d1cadd2",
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
        "official_esc18_job_board_page": "https://www.esc18.net/job-board",
        "official_page_scope": "Professional/certified and support staff positions posted by consortium-member districts; administrative positions at Texas education entities; and postings for small Region 18 districts outside the consortium.",
        "vendor_terms_url": "https://www.schoolspring.com/termsofuse",
        "vendor_terms_review": "General SchoolSpring terms allow only personal, non-commercial access and restrict reproduction, downloading, and distribution beyond that use without written approval. Current tenant-specific pages returned a JavaScript application shell and could not be substantively reviewed.",
        "source_routes": [],
        "job_search_or_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "personal_registration_or_contact": False,
        "reuse_status": "Hold job listing collection, redistribution, and recurring feed until written authorization or a documented applicable reuse licence and tenant-specific terms are established.",
    }
    for index, source in enumerate(SOURCES, start=177):
        snapshot["source_routes"].append({
            "source_id": source["source_id"],
            "official_label": source["name"],
            "tenant_url": source["url"],
            "tenant_robots_url": source["robots"],
            "tenant_robots_http_status": 200,
            "tenant_robots_body_sha256": source["robots_sha256"],
            "tenant_robots_body": "# https://www.robotstxt.org/robotstxt.html\nUser-agent: *\nDisallow:\n",
            "tenant_terms_url": source["terms"],
            "tenant_terms_http_status": 200,
            "tenant_terms_response": "JavaScript application shell only; no substantive tenant terms text available in direct response.",
            "board_test_id": f"PSJ-{index:04d}",
            "listings_requested": 0,
        })
    SNAPSHOT_PATH.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    for index, source in enumerate(SOURCES, start=177):
        upsert(DATA / "public_sector_source_registry.csv", "source_id", {
            "source_id": source["source_id"],
            "scope": source["scope"],
            "source_type": "regional_education_job_board_lead",
            "official_source_url": snapshot["official_esc18_job_board_page"],
            "source_vintage": f"ESC18 and SchoolSpring access-gate review {DATE}",
            "source_key_or_identifier": f"Officially linked SchoolSpring tenant: {source['tenant']}; employer identifiers not examined",
            "coverage_and_use": snapshot["official_page_scope"],
            "official_employer": "Education Service Center Region 18 (board sponsor); hiring employers vary",
            "official_career_url": source["url"],
            "final_url": source["url"],
            "vendor_or_tenant": f"PowerSchool SchoolSpring; {source['tenant']}",
            "fetch_status": "robots_HTTP_200_empty_Disallow; tenant_terms_HTTP_200_JS_shell; no search or posting route requested",
            "parse_status": "Official route confirmed; participating employer count and job payload not reviewed",
            "payload_evidence_status": "No job payload requested or retained",
            "crawl_rules_status": "Tenant robots returned HTTP 200 with User-agent: * and blank Disallow. Tenant terms route returned a JavaScript shell; general SchoolSpring terms restrict reproduction and redistribution without written approval.",
            "schedule_viability_status": "held pending written reuse authorization or documented applicable licence and substantive tenant-specific terms",
            "board_verification_status": "officially linked board route confirmed; employer roster, participation, feed, and applications not tested",
            "provenance_or_caveat": f"ESC18 official job-board page links this separate board as '{source['name']}'. The Region 18 Consortium board includes consortium and small non-consortium district postings; the ESC-only board is a distinct tenant. Full coverage and overlap are unknown. No listing data, registration, or outside contact.",
        })
        upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
            "test_id": f"PSJ-{index:04d}",
            "test_date": DATE,
            "source_id": source["source_id"],
            "official_employer": "Education Service Center Region 18 (board sponsor); hiring employers vary",
            "official_career_url": snapshot["official_esc18_job_board_page"],
            "board_source_or_api_url": source["url"],
            "final_url": source["url"],
            "vendor": "PowerSchool SchoolSpring",
            "tenant": source["tenant"],
            "fetch_method": "Reviewed ESC18 official job-board page; fetched tenant robots and terms endpoints only. No job search or detail route requested.",
            "fetch_result": "Official board link confirmed; tenant robots HTTP 200 blank Disallow; tenant terms HTTP 200 application shell without substantive terms text",
            "parse_result": "No employer roster or job payload requested; participating-employer denominator not established",
            "job_payload_evidence": "No job posting data requested or retained",
            "crawl_rules_and_terms_review": "Robots file has blank Disallow for wildcard user agents. Tenant-specific terms response is a JavaScript shell; general SchoolSpring terms restrict personal/non-commercial use and reproduction/distribution without written approval.",
            "schedule_viability": "Hold pending written reuse authorization or documented applicable licence and substantive tenant-specific terms",
            "board_verification_status": "Official board route confirmed; listings and applications not tested",
            "limits_or_next_action": "Keep the consortium district board and ESC-only tenant separate. Determine their employer coverage and overlap only after applicable reuse permission is established; do not merge tenant counts or infer coverage from ESC service region.",
        })
    print("official_school_spring_tenants=2")
    print("robots_http_200_blank_disallow=2")
    print("tenant_terms_js_shell=2")
    print("job_search_or_detail_requests=0")


if __name__ == "__main__":
    main()
