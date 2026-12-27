"""Record Dimmit County's website lead as an unverified identity/integrity hold."""
from __future__ import annotations

import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
CENSUS_ID = "175875"
SOURCE_ID = "tx_dimmit_county_site_identity_hold"
TEST_ID = "PSJ-0424"
SITE = "https://www.dimmitcounty.org/"
SNAPSHOT = "data/public-sector/source-snapshots/tx_county_dimmit_domain_candidate_robots_2026-11-05.txt"
NOTE = (
    "Official Texas court-directory indexing and County-generated personnel-policy documents name dimmitcounty.org, "
    "but no current County homepage was verified. Search indexing also surfaces unrelated content on a mail subdomain, "
    "and robots.txt on both www and apex candidates returned HTTP 404 HTML. Keep the domain as an unverified homepage "
    "candidate only; do not treat the robots result or search snippets as access permission. No durable career route was "
    "identified. Resolve current site control and employer-page identity before counting a verified site or attempting "
    "career-page access. No career, application, or job page was requested and no vacancy details were retained."
)
ROBOTS = (
    "The www and apex dimmitcounty.org robots.txt endpoints each returned HTTP 404 HTML. The candidate site's identity "
    "is unresolved; no rules or permission are inferred. Snapshot: " + SNAPSHOT
)


def read(path: Path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        return list(reader.fieldnames or []), list(reader)


def write(path: Path, fields, rows):
    temp = path.with_suffix(path.suffix + ".tmp")
    with temp.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    temp.replace(path)


def main():
    path = DATA / "public_employer_discovery_queue_2026.csv"
    fields, rows = read(path)
    found = [row for row in rows if row["census_unit_id"].strip() == CENSUS_ID]
    if len(found) != 1:
        raise ValueError(f"Expected one Dimmit County queue row; got {len(found)}")
    found[0].update({
        "official_homepage_candidate": SITE,
        "homepage_candidate_status": "candidate_unverified_site_identity_and_integrity_hold",
        "employer_status": "county_government_identified_site_unverified",
        "hiring_authority_status": "County-generated personnel policy describes County employment and announcement authority by elected or appointed office; site identity and current career route unresolved.",
        "official_careers_url": "",
        "career_url_status": "No durable current careers route identified; no URL counted.",
        "board_vendor": "Unverified County domain candidate; no board confirmed",
        "board_tenant": SITE,
        "board_status": "site_identity_and_subdomain_integrity_hold_no_career_route",
        "crawl_rules_status": ROBOTS,
        "terms_status": "terms_not_reviewed_access_authorization_and_site_identity_unresolved",
        "fetch_status": "candidate_robots_endpoints_only_no_site_or_career_page_requested",
        "payload_evidence_status": "no_job_payload_observed",
        "schedule_viability_status": "not_assessed_no_feed_test",
        "discovery_note": NOTE,
    })
    write(path, fields, rows)

    source_path = DATA / "public_sector_source_registry.csv"
    source_fields, sources = read(source_path)
    sources_by_id = {row["source_id"]: row for row in sources}
    source = {key: "" for key in source_fields}
    source.update({
        "source_id": SOURCE_ID,
        "scope": "texas_county_government_jobs",
        "source_type": "county_homepage_candidate_site_identity_integrity_hold",
        "official_source_url": "https://www.txcourts.gov/media/1460591/2025-county-clerk-offices.pdf",
        "source_vintage": "Official state-court directory and County-generated policy search-index evidence; robots-only candidate review 2026-11-05",
        "source_key_or_identifier": f"census-gul-2026:general_purpose_government:{CENSUS_ID}",
        "coverage_and_use": "Website lead only. The apex/www candidate is not a first-party verified homepage; no career route or board confirmed.",
        "official_employer": "Dimmit County government is identified in County-generated personnel policy; elected/appointed offices control hiring announcements. Current official site host remains unresolved.",
        "official_career_url": "",
        "vendor_or_tenant": SITE,
        "fetch_status": "robots_endpoints_only_candidate_domain_not_verified",
        "parse_status": "official_search_index_only_no_site_or_career_page_requested",
        "payload_evidence_status": "no_job_payload_requested_or_retained",
        "crawl_rules_status": ROBOTS,
        "schedule_viability_status": "not_assessed_no_feed_test",
        "board_verification_status": "site_identity_and_subdomain_integrity_hold_no_career_route",
        "provenance_or_caveat": NOTE,
    })
    sources_by_id[SOURCE_ID] = source

    test_path = DATA / "public_sector_board_test_ledger.csv"
    test_fields, tests = read(test_path)
    tests_by_id = {row["test_id"]: row for row in tests}
    test = {key: "" for key in test_fields}
    test.update({
        "test_id": TEST_ID,
        "test_date": DATE,
        "source_id": SOURCE_ID,
        "official_employer": "Dimmit County government; current website host identity unresolved.",
        "official_career_url": "",
        "board_source_or_api_url": SITE,
        "vendor": "Unverified domain candidate; no board confirmed",
        "fetch_method": "official directory search-index review and candidate robots.txt requests only; no homepage, career, or job page requested",
        "fetch_result": "candidate_only_identity_hold_robots_404_html",
        "parse_result": "not_fetched_no_parse",
        "job_payload_evidence": "no job payload requested or retained",
        "crawl_rules_and_terms_review": ROBOTS + " Terms and access authorization remain unresolved.",
        "schedule_viability": "not_tested",
        "board_verification_status": "site_identity_and_subdomain_integrity_hold_no_career_route",
        "limits_or_next_action": "Resolve current County site ownership and the conflicting subdomain content through authoritative first-party evidence before career-route discovery or any page request.",
    })
    tests_by_id[TEST_ID] = test
    write(source_path, source_fields, list(sources_by_id.values()))
    write(test_path, test_fields, list(tests_by_id.values()))
    print("Recorded Dimmit County domain candidate as an identity/integrity hold; no site verification or careers URL added")


if __name__ == "__main__":
    main()
