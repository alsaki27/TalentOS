"""Record TASA's current educator-job platforms and their access gates."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
TASA_INDEX = "https://www.tasanet.org/job-search/"
TEA_INDEX = "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites"
CAREER_CENTER = "https://careercenter.tasanet.org/"
SUPER_SEARCH = "https://www.tasasupersearch.org/"
ROUTES = [
    {
        "source_id": "texas_tasa_career_center",
        "test_id": "PSJ-0219",
        "name": "TASA Career Center",
        "scope": "texas_tasa_non_superintendent_education_jobs",
        "source_type": "statewide_education_association_job_board",
        "url": CAREER_CENTER,
        "employer": "Texas public education employers posting through TASA; participant roster unknown",
        "vendor": "TASA Career Center, careercenter.tasanet.org",
        "access": "TASA's current Job Search page identifies this as its broad non-superintendent board for school districts, ESCs, TEA, charter and private schools, and other education organizations. The current posting workflow requires the appropriate superintendent/CEO membership and a legacy posting account; this is a publisher access condition, not a coverage count.",
        "robots": "Career Center robots.txt returned HTTP 200 with User-agent: * and an empty Disallow directive. No listing page was requested.",
        "limit": "The employer roster and distinct participating-employer denominator are unknown. No job listing, terms page, or feed was inspected; reuse permission is not established.",
    },
    {
        "source_id": "texas_tasa_superintendent_super_search",
        "test_id": "PSJ-0220",
        "name": "TASA Super Search",
        "scope": "texas_tasa_superintendent_search",
        "source_type": "statewide_education_association_job_board",
        "url": SUPER_SEARCH,
        "employer": "Texas district, search-firm, law-firm, and consultant superintendent postings; participants unknown",
        "vendor": "TASA Super Search, tasasupersearch.org",
        "access": "TASA's current Job Search page describes a separate superintendent-search platform and says districts and search firms can share current superintendent openings. TASA directs posting organizations to create an account; no account or board page was accessed.",
        "robots": "Robots requests for both www.tasasupersearch.org and tasasupersearch.org returned HTTP 404; no access permission inferred and no destination page requested.",
        "limit": "A new platform route lead only. Participating hiring organizations, current vacancies, terms, and reuse permission remain unknown.",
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
        "review_date": DATE,
        "official_tea_job_index_url": TEA_INDEX,
        "official_tasa_job_search_url": TASA_INDEX,
        "official_scope_statement": "TASA distinguishes its broad non-superintendent Career Center from the separate superintendent-search Super Search platform.",
        "career_center_posting_access": "TASA states that a district superintendent (or private/charter school superintendent/CEO) must be a TASA member for the organization to post; the workflow also requires a legacy account. This is a posting rule, not a participant denominator.",
        "career_center_robots_url": "https://careercenter.tasanet.org/robots.txt",
        "career_center_robots_http_status": 200,
        "career_center_robots_review": "User-agent: *; Disallow: (empty).",
        "tasa_site_robots_url": "https://tasanet.org/robots.txt",
        "tasa_site_robots_http_status": 200,
        "tasa_site_robots_review": "User-agent: * disallows /wp-admin/ and allows /wp-admin/admin-ajax.php; Crawl-delay: 10 seconds.",
        "super_search_robots_urls": ["https://www.tasasupersearch.org/robots.txt", "https://tasasupersearch.org/robots.txt"],
        "super_search_robots_http_statuses": [404, 404],
        "super_search_robots_review": "Both host variants returned HTTP 404; no access permission inferred.",
        "routes": ROUTES,
        "participating_employer_denominator": None,
        "career_board_pages_requested": False,
        "job_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "personal_registration_or_contact": False,
        "terms_or_reuse_authorization": "No job-board terms or reuse licence reviewed or established. Robots findings do not grant permission to reuse listings.",
        "access_status": "Official TASA Job Search overview confirms two distinct career platform routes. No destination board page or job listing was requested; retain only source and denominator metadata.",
    }
    (DATA / f"source-snapshots/texas_tasa_job_platforms_{DATE}.json").write_text(
        json.dumps(snapshot, indent=2) + "\n", encoding="utf-8"
    )

    for route in ROUTES:
        upsert(DATA / "public_sector_source_registry.csv", "source_id", {
            "source_id": route["source_id"],
            "scope": route["scope"],
            "source_type": route["source_type"],
            "official_source_url": TASA_INDEX,
            "source_vintage": f"TASA official Job Search and robots review {DATE}",
            "source_key_or_identifier": route["name"],
            "coverage_and_use": route["access"],
            "official_employer": route["employer"],
            "official_career_url": route["url"],
            "final_url": route["url"],
            "vendor_or_tenant": route["vendor"],
            "fetch_status": f"Official TASA overview verified; {route['robots']}",
            "parse_status": "Platform route and declared scope only; no career-board page or posting content requested",
            "payload_evidence_status": "No job posting payload requested or retained",
            "crawl_rules_status": route["robots"],
            "schedule_viability_status": "No automated collection or reuse authorization established; destination must receive its own terms and permission review",
            "board_verification_status": "Official TASA platform route confirmed; distinct employers and current board contents not verified",
            "provenance_or_caveat": route["limit"],
        })
        upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
            "test_id": route["test_id"],
            "test_date": DATE,
            "source_id": route["source_id"],
            "official_employer": route["employer"],
            "official_career_url": route["url"],
            "board_source_or_api_url": route["url"],
            "final_url": "",
            "vendor": route["vendor"],
            "tenant": route["name"],
            "fetch_method": "Reviewed the official TASA Job Search overview and robots.txt only; no external job-board page or posting detail requested.",
            "fetch_result": route["robots"],
            "parse_result": route["access"],
            "job_payload_evidence": "No job posting payload requested or retained",
            "crawl_rules_and_terms_review": "Robots reviewed as recorded; no job-board terms or content-reuse permission established.",
            "schedule_viability": "No automated collection or listing reuse scheduled or authorized.",
            "board_verification_status": "Official TASA route and scope statement confirmed; participating employers and feed availability unknown.",
            "limits_or_next_action": route["limit"],
        })
    print("tasa_platform_routes=2")
    print("tasa_board_pages_requested=false job_payloads_retained=0")


if __name__ == "__main__":
    main()
