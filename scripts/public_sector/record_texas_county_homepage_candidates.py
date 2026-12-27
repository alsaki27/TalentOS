"""Record four county website candidates linked by Texas Comptroller pages.

Only the official Comptroller county-directory pages and their website-link
targets were inspected. The target homepage robots files returned HTTP 404, so
no county homepage or job page was requested and no permission was inferred.
"""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
SOURCE_ID = "texas_comptroller_county_website_links"
TEST_ID = "PSJ-0221"
DIRECTORY_ROOT = "https://comptroller.texas.gov/taxes/property-tax/county-directory/"
COUNTIES = [
    {
        "census_unit_id": "175915",
        "name": "Lipscomb County",
        "url": "http://www.co.lipscomb.tx.us",
        "directory_url": DIRECTORY_ROOT + "lipscomb.php",
        "directory_sha256": "ee7bdfba53a26b27b67ae676be4d48cc9781a555aad11a872293d0747fbf01c6",
    },
    {
        "census_unit_id": "191592",
        "name": "Roberts County",
        "url": "http://www.co.roberts.tx.us/",
        "directory_url": DIRECTORY_ROOT + "roberts.php",
        "directory_sha256": "4d6820b07d234795d48c26c526f5f72546e52c8d8cc765e71c8d5b586d50d545",
    },
    {
        "census_unit_id": "175945",
        "name": "Stonewall County",
        "url": "http://www.stonewallcounty.org",
        "directory_url": DIRECTORY_ROOT + "stonewall.php",
        "directory_sha256": "6e50a9597669c7ffc1c1fdaac508e60d4d975d79f67545dc7a75ffc224b7ad63",
    },
    {
        "census_unit_id": "135073",
        "name": "Throckmorton County",
        "url": "http://www.throckmortoncounty.org",
        "directory_url": DIRECTORY_ROOT + "throckmorton.php",
        "directory_sha256": "39726ccbb3dcfc378cb0bc25b387efa28eb1c6d143225d23274ee087c54a6b32",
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
        "source_id": SOURCE_ID,
        "official_publisher": "Texas Comptroller of Public Accounts",
        "official_directory_index_url": DIRECTORY_ROOT,
        "publisher_robots_url": "https://comptroller.texas.gov/robots.txt",
        "publisher_robots_http_status": 200,
        "publisher_robots_review": "User-agent: * disallows /*/ but explicitly allows /taxes/; reviewed county-directory pages are under the allowed /taxes/ prefix. No crawl delay specified.",
        "county_directory_pages": [
            {
                "url": county["directory_url"],
                "http_status": 200,
                "response_sha256": county["directory_sha256"],
                "retained_fields": ["county name", "county website link"],
                "personal_contact_fields_retained": False,
            }
            for county in COUNTIES
        ],
        "candidate_count": len(COUNTIES),
        "candidate_urls": [
            {
                "census_unit_id": county["census_unit_id"],
                "county": county["name"],
                "candidate_homepage_url": county["url"],
                "evidence_url": county["directory_url"],
                "candidate_robots_url": county["url"].rstrip("/") + "/robots.txt",
                "candidate_robots_https_status": 404,
                "candidate_robots_http_status": 404,
                "candidate_homepage_requested": False,
                "job_page_requested": False,
                "candidate_is_first_party_verified": False,
                "permission_inferred": False,
            }
            for county in COUNTIES
        ],
        "terms_review": "No Texas Comptroller directory terms or county-site reuse permission reviewed. County homepages were not requested; no job-source access was attempted.",
        "job_payloads_retained": 0,
        "contact_data_retained": False,
        "source_frame_limit": "Four selected website-link candidates for active Texas Census county records that lacked Census homepage candidates; this cohort is not a complete count of Texas county websites. Comptroller tax-directory links do not establish current site identity, employer status, hiring scope, or career-board coverage.",
        "access_status": "Candidate URLs are state-directory link evidence only. All four candidate robots endpoints returned HTTP 404; no county homepage or job page was requested and no robots permission was inferred.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_county_homepage_candidate_cohort_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    for index, county in enumerate(COUNTIES, 1):
        upsert(DATA / "public_employer_site_verification_ledger.csv", "census_unit_id", {
            "verification_id": f"TX-CANDIDATE-{index:03d}",
            "census_unit_id": county["census_unit_id"],
            "state": "TX",
            "entity_name_as_listed": f"COUNTY OF {county['name'].removesuffix(' County').upper()}",
            "homepage_url": county["url"],
            "homepage_evidence_urls": county["directory_url"],
            "homepage_verification_status": "state_official_directory_candidate_not_first_party_verified",
            "employer_status": "Census_county_record_candidate_only",
            "hiring_authority_status": "unresolved",
            "official_careers_url": "",
            "career_reviewed_page_urls": "",
            "career_verification_status": "not_discovered",
            "board_vendor": "",
            "board_tenant": "",
            "board_status": "not_reviewed",
            "robots_url": county["url"].rstrip("/") + "/robots.txt",
            "robots_http_status": "404 (HTTP and HTTPS; no rules inferred)",
            "robots_snapshot": snapshot_path.relative_to(ROOT).as_posix(),
            "crawl_rules_status": "robots.txt returned HTTP 404; no rules or permission inferred; homepage not requested",
            "terms_url": "",
            "terms_status": "not_reviewed",
            "fetch_status": "official_Texas_Comptroller_directory_link_confirmed; candidate_homepage_not_requested",
            "payload_evidence_status": "no_job_payload_observed_or_retained",
            "schedule_viability_status": "not_assessed; do not fetch absent a valid robots/access review and terms review",
            "verified_on_utc_date": DATE,
            "evidence_note": f"Texas Comptroller county tax directory links {county['url']} as the {county['name']} website (source page SHA-256 {county['directory_sha256']}). This adds only an unverified homepage candidate; the candidate robots endpoints returned 404, so the county homepage and job content were not requested. No personal contact fields were retained.",
        })

    upsert(DATA / "public_sector_source_registry.csv", "source_id", {
        "source_id": SOURCE_ID,
        "scope": "texas_county_homepage_candidates",
        "source_type": "official_state_county_tax_directory",
        "official_source_url": DIRECTORY_ROOT,
        "source_vintage": f"Texas Comptroller county-directory cohort review {DATE}",
        "source_key_or_identifier": "Four official county website links for Texas Census county units missing homepage candidates",
        "coverage_and_use": "The Comptroller's property-tax county directory linked candidate county websites for four selected counties. It is a tax-office directory, not a complete county government or career-site directory.",
        "official_employer": "Texas Comptroller of Public Accounts (publisher); candidate county governments vary",
        "official_career_url": "",
        "final_url": "",
        "vendor_or_tenant": "Official state directory cross-reference; no job board identified",
        "fetch_status": "Comptroller robots HTTP 200; /taxes/ allowed; four county directory pages HTTP 200; only county names and website URLs retained",
        "parse_status": "Four county website candidate links recorded; no homepage verification or job-source discovery performed",
        "payload_evidence_status": "no_job_payload_observed_or_retained; no personal contact fields retained",
        "crawl_rules_status": "Comptroller robots explicitly allows /taxes/; each county target robots URL returned 404; no target permission inferred",
        "schedule_viability_status": "not_applicable_to_tax-directory cohort; county homepage access remains held",
        "board_verification_status": "homepage_candidate_crosswalk_only; zero county homepages or job boards verified",
        "provenance_or_caveat": "Four-county selected cohort only, not a full Texas county website denominator. County site identity, hiring scope, career route, and terms remain unresolved.",
    })
    upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
        "test_id": TEST_ID,
        "test_date": DATE,
        "source_id": SOURCE_ID,
        "official_employer": "Texas Comptroller of Public Accounts; county website candidates vary",
        "official_career_url": DIRECTORY_ROOT,
        "board_source_or_api_url": DIRECTORY_ROOT,
        "final_url": "",
        "vendor": "Official Texas state county tax directory",
        "tenant": "Four-county homepage candidate cohort",
        "fetch_method": "After confirming the Comptroller robots rule explicitly allows /taxes/, reviewed four official county-directory pages and extracted only county names and website links; then checked HTTP and HTTPS robots endpoints for each candidate host.",
        "fetch_result": "Four Comptroller pages HTTP 200; all four county-host robots endpoints HTTP 404. County homepages and job pages not requested.",
        "parse_result": "Four state-directory website-link candidates mapped to active Texas Census county IDs; no county site identity or employer match accepted.",
        "job_payload_evidence": "No job payload observed or retained; no personal contact fields retained",
        "crawl_rules_and_terms_review": "Comptroller robots explicitly allows /taxes/. Candidate county robots endpoints returned 404; no access permission inferred. Comptroller and county terms not reviewed.",
        "schedule_viability": "No county homepage or board collection scheduled; all four candidates remain held.",
        "board_verification_status": "source-discovery crosswalk only; homepage and board verification pending",
        "limits_or_next_action": "Keep the four URLs as candidate homepages only. Resolve robots/access and terms before requesting the county sites; verify county identity and careers route before any job-source test.",
    })

    print(f"texas_county_homepage_candidates={len(COUNTIES)}")
    print("county_homepages_requested=0 job_pages_requested=0 contact_fields_retained=false")


if __name__ == "__main__":
    main()
