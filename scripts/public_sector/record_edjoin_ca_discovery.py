"""Record CDE's EdJoin lead and the later robots/privacy access review."""

import csv
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
SOURCE_ID = "edjoin_california_public_education_jobs"
TEST_ID = "PSJ-0170"


def upsert(path: Path, key: str, record: dict[str, str]) -> None:
    with path.open(newline="", encoding="utf-8-sig") as stream:
        rows = list(csv.DictReader(stream))
        fields = list(rows[0])
    found = False
    for row in rows:
        if row[key] == record[key]:
            row.update(record)
            found = True
            break
    if not found:
        rows.append(record)
    with path.open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


upsert(DATA / "public_sector_source_registry.csv", "source_id", {
    "source_id": SOURCE_ID,
    "scope": "california_public_education_jobs",
    "source_type": "state_referenced_education_job_discovery_board",
    "official_source_url": "https://www.cde.ca.gov/ci/be/get-credential-job.asp",
    "source_vintage": "CDE discovery and EdJoin robots/privacy review 2026-11-05",
    "source_key_or_identifier": "No stable participating-employer identifier or denominator established",
    "coverage_and_use": "CDE says many local-school teaching opportunities are listed using EdJoin and directs users to the California School Directory for district contacts. Districts develop their own hiring policies. EdJoin participation is not a complete statewide school-district denominator; job payload and reuse permission were not reviewed.",
    "official_employer": "California Department of Education (discovery referrer); hiring employers vary",
    "official_career_url": "https://www.edjoin.org/Home/Jobs",
    "final_url": "",
    "vendor_or_tenant": "EdJoin education-job portal; participating employers and platform relationship not independently reconciled",
    "fetch_status": "official_CDE_page_reviewed_via_search; no EdJoin page or listing requested",
    "parse_status": "source_scope_reviewed; no employer or job records extracted",
    "payload_evidence_status": "no_job_payload_observed_or_retained",
    "crawl_rules_status": "www.edjoin.org/robots.txt HTTP 200; User-agent: * Allow: /. Privacy statement reviewed; no terms-of-use or content-reuse licence found. Likely Home/Terms paths returned HTTP 404.",
    "schedule_viability_status": "not_tested; no automated collection authorized",
    "board_verification_status": "state_recommended_discovery_path_confirmed; robots_allows; reuse_permission_unresolved; participation_and_coverage_unknown",
    "provenance_or_caveat": "CDE states that many local California school job opportunities are listed using EdJoin, while districts set their own hiring policies and CDE also points applicants to district contacts. EDJOIN identifies CCSESA as owner and SJCOE as host/maintainer. Robots allows all paths, but the privacy statement is not a reuse licence and no terms page was located. Do not treat EdJoin as complete coverage; no board search, listing, or job-detail page was requested.",
})

upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
    "test_id": TEST_ID,
    "test_date": "2026-11-05",
    "source_id": SOURCE_ID,
    "official_employer": "California Department of Education (official discovery referrer); listed hiring employers vary",
    "official_career_url": "https://www.edjoin.org/Home/Jobs",
    "board_source_or_api_url": "https://www.edjoin.org/Home/Jobs",
    "final_url": "",
    "vendor": "EdJoin education-job portal; platform relationship not independently reconciled",
    "tenant": "California local public education opportunities; participating-employer denominator unknown",
    "fetch_method": "Reviewed the official CDE guide, EDJOIN privacy statement, and robots.txt; probed only likely terms-page URLs after robots review. No board search, job listing, job-detail page, or API requested.",
    "fetch_result": "CDE says many local-school teaching opportunities are listed using EdJoin and directs users to the California School Directory for district contacts",
    "parse_result": "No employer or job records extracted",
    "job_payload_evidence": "No job payload observed or retained",
    "crawl_rules_and_terms_review": "https://www.edjoin.org/robots.txt returned HTTP 200 with User-agent: * Allow: /. EDJOIN Privacy Statement reviewed; it addresses personal-data practices, not content reuse. /Home/Terms, /Home/TermsOfUse, and /Home/TermsAndConditions returned HTTP 404. No reuse permission established.",
    "schedule_viability": "not tested",
    "board_verification_status": "official state-recommended discovery path; robots allows; provider participation/completeness and reuse permission unknown; feed not tested",
    "limits_or_next_action": "Use the 2026 Census GUL California school-district / education-service-agency subset as a distinct government-unit denominator; do not infer EdJoin coverage from it. Obtain a documented reuse basis before requesting or integrating job listings; do not use NCES identifying/linkage data under its current hold.",
})

snapshot = {
    "source_id": SOURCE_ID,
    "review_date": "2026-11-05",
    "official_referrer_url": "https://www.cde.ca.gov/ci/be/get-credential-job.asp",
    "recommended_job_discovery_url": "https://www.edjoin.org/Home/Jobs",
    "evidence": [
        "CDE says EdJoin provides information about career fairs and enables online application for teaching and other education-related jobs.",
        "CDE says many local-school job opportunities are listed using EdJoin and that districts develop their own hiring policies.",
        "CDE points users to its School Directory for contacts for over 1,000 school districts.",
    ],
    "scope_limit": "EdJoin participation is not established as universal or complete; no participating-employer denominator was exposed in the reviewed CDE evidence.",
    "robots_url": "https://www.edjoin.org/robots.txt",
    "robots_http_status": 200,
    "robots_response_bytes": 72,
    "robots_sha256": "920a57572f49769a0fd769fc30fad3b816a88eead05a4b64c6fb6c515ab04973",
    "robots_review": "User-agent: *; Allow: /. Both www and apex hosts returned the same 72-byte robots response.",
    "privacy_statement_url": "https://www.edjoin.org/Home/Privacy",
    "privacy_statement_http_status": 200,
    "privacy_statement_owner_and_host": "EDJOIN identifies California County Superintendents Educational Services Association (CCSESA) as owner and San Joaquin County Office of Education as host/maintainer.",
    "terms_page_probes": [
        {"url": "https://www.edjoin.org/Home/Terms", "http_status": 404},
        {"url": "https://www.edjoin.org/Home/TermsOfUse", "http_status": 404},
        {"url": "https://www.edjoin.org/Home/TermsAndConditions", "http_status": 404}
    ],
    "reuse_authorization": "No content-reuse terms or licence located; robots permission alone does not establish permission to collect or redistribute job content.",
    "board_search_or_job_pages_requested": False,
    "job_detail_urls_requested": 0,
    "access_status": "Robots allows all paths, but no reuse authorization was established. Privacy policy reviewed; likely terms endpoints returned 404. No board search or job page was requested; hold automated collection and listing integration pending a documented reuse basis.",
    "job_records_retained": 0,
}
(DATA / "source-snapshots/edjoin_ca_discovery_review_2026-11-05.json").write_text(
    json.dumps(snapshot, indent=2) + "\n", encoding="utf-8"
)
print(f"recorded_source={SOURCE_ID}")
print(f"recorded_test={TEST_ID}")
