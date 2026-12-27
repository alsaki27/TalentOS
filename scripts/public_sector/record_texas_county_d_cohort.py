"""Record Texas D-cohort discovery evidence from official search results and robots only."""
from __future__ import annotations

import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
TERMS = "exact-domain search did not locate applicable content-reuse terms; collection authorization unestablished"

COUNTIES = {
    "175858": {
        "name": "COUNTY OF CALHOUN", "site": "https://www.calhouncotx.org/",
        "career": "https://www.calhouncotx.org/employment-opportunities/",
        "evidence": ["https://www.calhouncotx.org/", "https://www.calhouncotx.org/employment-opportunities/", "https://www.calhouncotx.org/human-resources/"],
        "authority": "Calhoun County Human Resources supports County hiring; Sheriff and EMS postings need attribution to their named units and confirmation of employer parentage.",
        "review": "Official County homepage and Employment Opportunities page are supported by search-index evidence. Search results also identify County HR and distinct Sheriff/EMS application leads; no page or vacancy payload was requested or retained.",
        "robots": "200", "snapshot": "data/public-sector/source-snapshots/tx_county_calhoun_county_robots_2026-11-05.txt",
        "crawl": "robots HTTP 200 parseable WordPress rules; administrative/system paths disallowed; employment path not disallowed; no general Crawl-delay observed; " + TERMS,
        "note": "Official Calhoun County search results identify its current homepage, Employment Opportunities page, and Human Resources function. Search results show distinct Sheriff and EMS hiring/application leads; attribute notices to the named unit and confirm the EMS employer's parentage before counting postings. robots.txt returned parseable HTTP 200 WordPress rules disallowing administrative/system paths; no general crawl delay was observed. Exact-domain searches did not locate content-reuse terms. No County, careers, job, or application page was requested, and no vacancy or personal contact details were retained.",
        "status": "career_route_search_only_mixed_units_parentage_review", "type": "official_county_career_page_mixed_units_search_only",
        "employer": "Calhoun County government; distinguish Human Resources, Sheriff's Office, and EMS hiring units and confirm EMS parentage",
        "vendor": "First-party County Employment Opportunities and HR routes; no job page, board vendor, or feed tested",
        "coverage": "Official search-indexed County Employment Opportunities and HR routes; Sheriff and EMS are separate hiring leads requiring parentage review. No vacancies or feed tested.",
    },
    "209532": {
        "name": "COUNTY OF CAMP", "site": "https://www.co.camp.tx.us/",
        "career": "https://www.co.camp.tx.us/page/camp.Jobs.Openings",
        "evidence": ["https://www.co.camp.tx.us/", "https://www.co.camp.tx.us/page/camp.Jobs.Openings"],
        "authority": "Camp County Treasurer accepts non-law-enforcement County applications; Sheriff's Office separately handles law-enforcement applications. Attribute postings by office.",
        "review": "Official County search results identify the Job Openings page and separate County/Sheriff application channels. Search-indexed older notices are route evidence only, not current vacancy proof.",
        "robots": "404", "snapshot": "data/public-sector/source-snapshots/tx_county_camp_county_robots_2026-11-05.txt",
        "crawl": "robots HTTP 404 returned HTML; no rules inferred; " + TERMS,
        "note": "Official Camp County search results identify the County homepage and Job Openings page. The indexed route distinguishes non-law-enforcement County applications handled by the Treasurer from law-enforcement applications handled by the Sheriff's Office. Older notices are route evidence only and do not establish current vacancies. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Exact-domain searches did not locate content-reuse terms. No County, careers, job, or application page was requested and no vacancy details were retained.",
        "status": "career_route_search_only_distinct_county_and_sheriff_channels", "type": "official_county_career_page_search_only",
        "employer": "Camp County government; split County non-law-enforcement and Sheriff's Office law-enforcement hiring channels",
        "vendor": "First-party County Job Openings route; no vendor or feed tested",
        "coverage": "Official search-indexed County Job Openings route with separate County and Sheriff's Office application channels; no page or feed tested.",
    },
    "175859": {
        "name": "COUNTY OF CARSON", "site": "https://www.co.carson.tx.us/",
        "career": "https://www.co.carson.tx.us/page/carson.Jobs.Openings",
        "evidence": ["https://www.co.carson.tx.us/", "https://www.co.carson.tx.us/page/carson.Jobs.Openings"],
        "authority": "Carson County government; confirm hiring office and parentage for each notice.",
        "review": "Official County search results identify the Job Openings page. No vacancy status or posting details were retained and no page was requested.",
        "robots": "404", "snapshot": "data/public-sector/source-snapshots/tx_county_carson_county_robots_2026-11-05.txt",
        "crawl": "robots HTTP 404 returned HTML; no rules inferred; " + TERMS,
        "note": "Official Carson County search results identify the County site and Job Openings page. A County personnel-policy document supports the employer identity but is not website reuse permission. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Exact-domain searches did not locate content-reuse terms. No County, careers, job, or application page was requested and no vacancy details were retained.",
        "status": "career_route_search_only_no_page_fetched", "type": "official_county_career_page_search_only",
        "employer": "Carson County government; attribute each posting to its named office",
        "vendor": "First-party County Job Openings route; no vendor or feed tested",
        "coverage": "Official search-indexed County Job Openings route; posting content and freshness not assessed.",
    },
    "187610": {
        "name": "COUNTY OF CAMERON", "site": "https://www.cameroncountytx.gov/", "career": "",
        "evidence": ["https://www.cameroncountytx.gov/"],
        "authority": "Cameron County Human Resources supports recruitment across County departments; assign any role to its named County office, precinct, court, or department.",
        "review": "Official County homepage search result exposes a Job Opportunities link, but its exact target was not resolved. An employer-branded ApplicantPool Cameron County listings page surfaced separately in search; first-party linkage and provider terms remain unverified. No careers page or provider page was requested.",
        "robots": "200", "snapshot": "data/public-sector/source-snapshots/tx_county_cameron_county_current_robots_2026-11-05.txt",
        "crawl": "robots HTTP 200 parseable rules with empty wildcard Disallow (no paths blocked by that group); no general Crawl-delay observed; " + TERMS + "; ApplicantPool terms and official linkage not established",
        "note": "Official Cameron County search results identify the current .gov homepage and a Job Opportunities link; the old .tx.us Census candidate is superseded. The exact first-party link target was not resolved. A Cameron County-branded ApplicantPool listings result surfaced separately, but its official linkage and provider terms were not established. robots.txt on the current County domain returned parseable HTTP 200 rules with an empty wildcard Disallow and sitemap directive; no general crawl delay was observed. No County careers page or ApplicantPool page was requested, and no posting details were retained.",
        "status": "official_career_link_unresolved_external_applicantpool_lead_held", "type": "official_county_career_link_target_unresolved_external_lead_held",
        "employer": "Cameron County government; attribute roles to their named County office, precinct, court, or department",
        "vendor": "County homepage employment-link target unresolved; separate Cameron County-branded ApplicantPool lead unverified and untested",
        "coverage": "Official homepage search result exposes Job Opportunities but target remains unresolved; ApplicantPool search lead has no verified first-party linkage or provider-terms review.",
    },
    "135034": {
        "name": "COUNTY OF CASTRO", "site": "https://www.co.castro.tx.us/", "career": "",
        "evidence": ["https://www.co.castro.tx.us/", "https://www.co.castro.tx.us/upload/page/1466/EMPLOYEE%20POLICY%20HANDBOOK%20APPROVED%20AUGUST%2011%202025%20kjhg.pdf"],
        "authority": "Castro County government; no career channel or hiring unit located.",
        "review": "Official County search results and a 2025 County employee-handbook result support County site identity; exact-domain searches did not locate a careers route. Handbook material is not website reuse authorization. No page was requested.",
        "robots": "404", "snapshot": "data/public-sector/source-snapshots/tx_county_castro_county_robots_2026-11-05.txt",
        "crawl": "robots HTTP 404 returned HTML; no rules inferred; " + TERMS,
        "note": "Official Castro County search results identify the County homepage; a County employee handbook is a government-identity clue only and is not website reuse permission. Exact-domain career searches did not locate an employment route. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Exact-domain searches did not locate content-reuse terms. No County, career, or job page was requested.",
        "status": "no_career_route_found_search_only", "type": "official_county_site_no_career_route_found",
        "employer": "Castro County government; no job source identified",
        "vendor": "First-party County website; no career board or feed identified",
        "coverage": "Official County site verified from search-index evidence; no careers route located. No job page or feed tested.",
    },
}

def read(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        return list(reader.fieldnames or []), list(reader)

def write(path, fields, rows):
    temp = path.with_suffix(path.suffix + ".tmp")
    with temp.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    temp.replace(path)

def main():
    queue_path = DATA / "public_employer_discovery_queue_2026.csv"
    fields, rows = read(queue_path)
    for census_id, c in COUNTIES.items():
        found = [r for r in rows if r["census_unit_id"].strip() == census_id]
        if len(found) != 1:
            raise ValueError(f"Expected one queue row for {c['name']}; found {len(found)}")
        found[0].update({
            "official_homepage_candidate": c["site"], "homepage_candidate_status": "first_party_county_government_site_confirmed",
            "employer_status": "county_government_identified", "hiring_authority_status": c["authority"],
            "official_careers_url": c["career"], "career_url_status": c["review"], "board_vendor": c["vendor"],
            "board_tenant": "", "board_status": c["status"], "crawl_rules_status": c["crawl"],
            "terms_status": "not_located_official_domain_search_authorization_unestablished",
            "fetch_status": "robots_endpoint_only_career_pages_not_requested", "payload_evidence_status": "no_job_payload_observed",
            "schedule_viability_status": "not_assessed_no_feed_test", "discovery_note": c["note"],
        })
    write(queue_path, fields, rows)

    ledger_path = DATA / "public_employer_site_verification_ledger.csv"
    fields, rows = read(ledger_path)
    by_id = {r["census_unit_id"].strip(): r for r in rows}
    for census_id, c in COUNTIES.items():
        row = {key: "" for key in fields}
        row.update({
            "verification_id": f"TX-COUNTY-DCOHORT-{census_id}", "census_unit_id": census_id, "state": "TX",
            "entity_name_as_listed": c["name"], "homepage_url": c["site"], "homepage_evidence_urls": "; ".join(c["evidence"]),
            "homepage_verification_status": "first_party_county_government_site_confirmed", "employer_status": "county_government_identified",
            "hiring_authority_status": c["authority"], "official_careers_url": c["career"], "career_reviewed_page_urls": c["career"],
            "career_verification_status": c["review"], "board_vendor": c["vendor"], "board_tenant": "", "board_status": c["status"],
            "robots_url": c["site"].rstrip("/") + "/robots.txt", "robots_http_status": c["robots"],
            "robots_snapshot": c["snapshot"], "crawl_rules_status": c["crawl"], "terms_url": "",
            "terms_status": "not_located_official_domain_search_authorization_unestablished",
            "fetch_status": "robots_endpoint_only_career_pages_not_requested", "payload_evidence_status": "no_job_payload_observed",
            "schedule_viability_status": "not_assessed_no_feed_test", "verified_on_utc_date": DATE, "evidence_note": c["note"],
        })
        by_id[census_id] = row
    write(ledger_path, fields, list(by_id.values()))

    source_path = DATA / "public_sector_source_registry.csv"
    source_fields, sources = read(source_path)
    source_by_id = {r["source_id"]: r for r in sources}
    test_path = DATA / "public_sector_board_test_ledger.csv"
    test_fields, tests = read(test_path)
    test_by_id = {r["test_id"]: r for r in tests}
    for offset, (census_id, c) in enumerate(COUNTIES.items()):
        test_id = f"PSJ-{244 + offset:04d}"
        source_id = f"tx_{c['name'][10:].lower()}_county_career_discovery"
        src = {key: "" for key in source_fields}
        src.update({
            "source_id": source_id, "scope": "texas_county_government_jobs", "source_type": c["type"],
            "official_source_url": c["career"] or c["site"],
            "source_vintage": "Official search-index evidence reviewed 2026-11-05; destination not fetched",
            "source_key_or_identifier": f"census-gul-2026:general_purpose_government:{census_id}",
            "coverage_and_use": c["coverage"], "official_employer": c["employer"], "official_career_url": c["career"],
            "vendor_or_tenant": c["vendor"], "fetch_status": "not_fetched_career_pages_not_requested",
            "parse_status": "search_index_only_no_page_or_feed_parse", "payload_evidence_status": "no_job_payload_requested_or_retained",
            "crawl_rules_status": c["crawl"], "schedule_viability_status": "not_assessed_no_feed_test",
            "board_verification_status": c["status"], "provenance_or_caveat": c["note"],
        })
        source_by_id[source_id] = src
        test = {key: "" for key in test_fields}
        test.update({
            "test_id": test_id, "test_date": DATE, "source_id": source_id, "official_employer": c["employer"],
            "official_career_url": c["career"], "board_source_or_api_url": c["career"] or c["site"], "vendor": c["vendor"],
            "fetch_method": "official search-index review and robots.txt only; no destination page requested",
            "fetch_result": "robots_only_no_career_or_job_page_fetched", "parse_result": "not_fetched_no_parse",
            "job_payload_evidence": "no job payload requested or retained", "crawl_rules_and_terms_review": c["crawl"],
            "schedule_viability": "not_tested", "board_verification_status": c["status"],
            "limits_or_next_action": "Resolve terms and access authorization; verify route, provider relationship, and hiring parentage before any career-page or feed request.",
        })
        test_by_id[test_id] = test
    write(source_path, source_fields, list(source_by_id.values()))
    write(test_path, test_fields, list(test_by_id.values()))
    print("Recorded Texas D-cohort county routes: " + ", ".join(c["name"].replace("COUNTY OF ", "") for c in COUNTIES.values()))

if __name__ == "__main__":
    main()
