"""Record ESC1's login-gated employment lead and unverified test-host candidate."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
TEA_INDEX = "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites"
SCHOOLWORK = "https://apps.esc1.net/schoolwork/"
OMNIHIRE_TEST_CANDIDATE = "https://apps.esc1.net/testomnihire/jobs/"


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
    routes = [
        {
            "source_id": "texas_esc1_schoolwork_login_gated_employment",
            "test_id": "PSJ-0205",
            "scope": "texas_region_1_employment_website_candidate",
            "source_type": "official_regional_education_employment_portal_lead",
            "career_url": SCHOOLWORK,
            "board_url": "",
            "vendor": "Region One Employment Opportunities Website; provider/tenant not confirmed",
            "employer": "Region One ESC and South Texas school employers; current participating cohort unknown",
            "name": "Region One Employment Opportunities Website (schoolwork)",
            "coverage": "Officially indexed Region One schoolwork page says applicants must register and log in to view vacancy postings. No posting destination or employer cohort was confirmed.",
            "status": "Official page lead confirmed by indexed source; apps.esc1.net robots returned 404, so no access permission inferred. Page not requested and no registration performed.",
            "limits": "Registration/login gate prevents public roster verification; no current board coverage or participant denominator.",
        },
        {
            "source_id": "texas_esc1_omnihire_test_host_candidate",
            "test_id": "PSJ-0206",
            "scope": "texas_region_1_partner_jobs_host_candidate",
            "source_type": "unverified_job_board_test_environment_candidate",
            "career_url": TEA_INDEX,
            "board_url": OMNIHIRE_TEST_CANDIDATE,
            "vendor": "OmniHire-like portal on apps.esc1.net; vendor/production status unverified",
            "employer": "Region One ESC and partner districts appear in indexed test-path page labels; participant coverage not verified",
            "name": "OmniHire test-path candidate for Region One and partner districts",
            "coverage": "Search index surfaces a testomnihire path with the title Available Jobs for Region One and Partner Districts. The path label contains test; no official production route or link relationship was established.",
            "status": "Search-indexed host/path candidate only; apps.esc1.net robots returned 404. No page or posting requested; not accepted as a live source.",
            "limits": "Do not use cached job totals, listings, or employer names from the test path. Resolve an official production route and robots/terms basis first.",
        },
    ]
    snapshot = {
        "reviewed_at_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "official_tea_index_url": TEA_INDEX,
        "tea_lead": {"lead_id": "TEA-JOBS-01", "region": "ESC01 Region 1 - Edinburg", "label": "Employment Page", "host": "www.esc1.net"},
        "official_login_gated_page_url": SCHOOLWORK,
        "login_gate_evidence": "Register and login to view vacancy postings; page identifies the Region One Employment Opportunities Website.",
        "candidate_test_host_path": OMNIHIRE_TEST_CANDIDATE,
        "candidate_path_evidence": "Search-indexed OmniHire page title says Available Jobs For Region One and Partner Districts; path includes /testomnihire/ and is not treated as an official production endpoint.",
        "region1_site_robots_url": "https://www.esc1.net/robots.txt",
        "region1_site_robots_http_status": 200,
        "region1_site_robots_review": "User-agent: * specifies Crawl-delay: 5 seconds and disallows /page.cfm, /cf_calendar/printpdf.cfm, query patterns, and /fs/ with several explicit path allowances. No employment route match was evaluated for this site because the relevant page is hosted on apps.esc1.net.",
        "apps_host_robots_url": "https://apps.esc1.net/robots.txt",
        "apps_host_robots_http_status": 404,
        "apps_host_robots_review": "robots.txt returned HTTP 404; no access permission inferred for schoolwork or testomnihire paths.",
        "terms_review": "No applicable automated collection or content-reuse authorization located. The official schoolwork page requires candidate registration/login; no registration was made. Test-path content is not accepted as a live route.",
        "participant_denominator": None,
        "reported_service_scope": None,
        "current_active_job_count": None,
        "cached_test_path_counts_used": False,
        "routes": routes,
        "employment_page_requested": False,
        "candidate_test_page_requested": False,
        "personal_registration_or_contact": False,
        "job_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "access_status": "Do not register or access either candidate without explicit user authorization, a valid robots basis for the apps host, and applicable terms review. Resolve the production board route before any integration.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc1_employment_access_gate_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    for route in routes:
        upsert(DATA / "public_sector_source_registry.csv", "source_id", {
            "source_id": route["source_id"],
            "scope": route["scope"],
            "source_type": route["source_type"],
            "official_source_url": route["career_url"],
            "source_vintage": f"TEA and Region One ESC source/access review {DATE}",
            "source_key_or_identifier": route["name"],
            "coverage_and_use": route["coverage"],
            "official_employer": route["employer"],
            "official_career_url": route["career_url"],
            "final_url": route["board_url"],
            "vendor_or_tenant": route["vendor"],
            "fetch_status": route["status"],
            "parse_status": "No login-gated portal, test candidate, or posting content requested",
            "payload_evidence_status": "No job payload requested or retained",
            "crawl_rules_status": "www.esc1.net robots includes a five-second delay; the relevant apps.esc1.net host robots returned HTTP 404. No access permission inferred for apps host.",
            "schedule_viability_status": "Held pending valid robots, production route identity, applicable terms, and authorization",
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
            "fetch_method": "Reviewed official TEA/Region One indexed source results and fetched only robots.txt files for www.esc1.net and apps.esc1.net. Did not request the login-gated page, test portal, or posting/detail routes.",
            "fetch_result": "www.esc1.net robots HTTP 200; apps.esc1.net robots HTTP 404; no access permission inferred for the apps host.",
            "parse_result": route["status"],
            "job_payload_evidence": "No job posting data requested or retained",
            "crawl_rules_and_terms_review": "No applicable reuse authorization established. Official login gate requires registration; no registration performed. Test candidate is not accepted as production.",
            "schedule_viability": "Do not schedule collection absent a production route, valid robots basis, applicable terms, and authorization.",
            "board_verification_status": route["status"],
            "limits_or_next_action": route["limits"],
        })

    print("esc1_login_gated_lead=recorded; no_registration")
    print("esc1_testomnihire_candidate=not_accepted_as_production")
    print("esc1_portals_requested=false job_payloads_retained=0 employer_denominator=unknown")


if __name__ == "__main__":
    main()
