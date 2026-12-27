"""Record Texas E-cohort county career routes from official search evidence only."""
from __future__ import annotations

import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
TERMS = "exact-domain search did not locate applicable content-reuse terms; collection authorization unestablished"

COUNTIES = {
    "175861": {
        "name": "COUNTY OF CHAMBERS", "site": "https://www.co.chambers.tx.us/",
        "career": "https://www.co.chambers.tx.us/jobs.aspx",
        "evidence": ["https://www.co.chambers.tx.us/", "https://www.co.chambers.tx.us/222/Employment", "https://www.co.chambers.tx.us/jobs.aspx"],
        "authority": "Chambers County Human Resources supports County hiring; distinguish Sheriff, EMS, Library System, department, and County roles by named employer and hiring unit.",
        "review": "Official County Employment and Job Opportunities search results identify the countywide jobs route. Multiple office and service categories appear; attribute roles per named unit and confirm whether separately governed entities are County employees.",
        "robots": "200", "snapshot": "data/public-sector/source-snapshots/tx_county_chambers_county_robots_2026-11-05.txt",
        "crawl": "robots HTTP 200 parseable CivicEngage rules; administrative/search/RSS/system paths disallowed; 10-second general Crawl-delay; named Siteimprove agents 20 seconds; " + TERMS,
        "note": "Official Chambers County search results identify the County Employment and Job Opportunities routes. The jobs index contains distinct office/service categories, including Sheriff, EMS, and Library System; attribute postings by named hiring unit and confirm parentage for separately governed services. robots.txt returned parseable HTTP 200 CivicEngage rules with a 10-second general Crawl-delay (20 seconds for named Siteimprove agents); listed administrative, search, RSS, and system paths are disallowed. Exact-domain search did not locate reuse terms. No County, careers, job, or application page was requested and no vacancy details were retained.",
        "status": "career_route_search_only_mixed_hiring_units_parentage_review", "type": "official_county_career_page_mixed_units_search_only",
        "employer": "Chambers County government; attribute roles per named office/service and verify parentage for Library System or other separate entities",
        "vendor": "First-party County Job Opportunities route (CivicEngage); feed and automated permission not tested",
        "coverage": "Official County job index by hiring category; current vacancy detail, entity parentage, feed, and use authorization not assessed.",
    },
    "175862": {
        "name": "COUNTY OF CHEROKEE", "site": "https://www.co.cherokee.tx.us/ips/cms/",
        "career": "https://www.co.cherokee.tx.us/ips/cms/jobs.html",
        "evidence": ["https://www.co.cherokee.tx.us/ips/cms/", "https://www.co.cherokee.tx.us/ips/cms/jobs.html"],
        "authority": "Cherokee County Human Resources supports County hiring; Sheriff's Office applicants use a distinct application channel. Attribute each role to its named County office.",
        "review": "Official County search results identify the Jobs page and distinct general County and Sheriff's Office application channels. Search-indexed posting details were not retained.",
        "robots": "404_html", "snapshot": "data/public-sector/source-snapshots/tx_county_cherokee_county_robots_2026-11-05.txt",
        "crawl": "robots HTTP 404 returned nginx HTML; no rules inferred; " + TERMS,
        "note": "Official Cherokee County search results identify the County website and Jobs page, with separate general County and Sheriff's Office application channels. Attribute every role to its named office. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Exact-domain search did not locate reuse terms. No County, careers, job, or application page was requested and no posting details were retained.",
        "status": "career_route_search_only_distinct_sheriff_application", "type": "official_county_career_page_search_only",
        "employer": "Cherokee County government; distinguish Sheriff's Office channel and attribute roles to the named County office",
        "vendor": "First-party County Jobs page; separate Sheriff's Office application packet; no feed tested",
        "coverage": "Official search-indexed County Jobs page with distinct general County and Sheriff's Office application channels; no vacancy payload or feed tested.",
    },
    "175863": {
        "name": "COUNTY OF COCHRAN", "site": "https://www.co.cochran.tx.us/",
        "career": "https://www.co.cochran.tx.us/page/cochran.Jobs.Openings",
        "evidence": ["https://www.co.cochran.tx.us/", "https://www.co.cochran.tx.us/page/cochran.Jobs.Openings"],
        "authority": "Cochran County government; Sheriff and Justice of the Peace roles are separate hiring offices and must be attributed per notice.",
        "review": "Official County search results identify a Job Openings route and older office-specific recruitment notices. The notices are stale clues, not evidence of current vacancies.",
        "robots": "404", "snapshot": "data/public-sector/source-snapshots/tx_county_cochran_county_robots_2026-11-05.txt",
        "crawl": "robots HTTP 404 returned HTML; no rules inferred; " + TERMS,
        "note": "Official Cochran County search results identify the County homepage and Job Openings route. Search-indexed Sheriff and Justice of the Peace recruitment notices are older route leads only and are not treated as current openings. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Exact-domain search did not locate reuse terms. No County, careers, job, application, or notice page was requested and no vacancy details were retained.",
        "status": "career_route_search_only_stale_notice_leads", "type": "official_county_career_page_search_only",
        "employer": "Cochran County government; attribute Sheriff and Justice of the Peace roles to their named offices",
        "vendor": "First-party County Job Openings route; no vendor or feed tested",
        "coverage": "Official County Job Openings route; older office notices establish no current vacancy status. No page or feed tested.",
    },
    "175864": {
        "name": "COUNTY OF COKE", "site": "https://www.co.coke.tx.us/",
        "career": "https://www.co.coke.tx.us/page/coke.Jobs.Openings",
        "evidence": ["https://www.co.coke.tx.us/", "https://www.co.coke.tx.us/page/coke.Jobs.Openings"],
        "authority": "Coke County government; postings should be attributed to the named office, including Tax Office roles.",
        "review": "Official County search results identify the Job Openings route; indexed vacancy freshness was not established. No posting details were retained.",
        "robots": "404", "snapshot": "data/public-sector/source-snapshots/tx_county_coke_county_robots_2026-11-05.txt",
        "crawl": "robots HTTP 404 returned HTML; no rules inferred; " + TERMS,
        "note": "Official Coke County search results identify the County homepage and Job Openings route. A search-indexed employment notice names a County office but does not establish current vacancy freshness; no posting details were retained. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Exact-domain search did not locate reuse terms. No County, career, job, or application page was requested.",
        "status": "career_route_search_only_vacancy_freshness_unconfirmed", "type": "official_county_career_page_search_only",
        "employer": "Coke County government; attribute openings to the named County office",
        "vendor": "First-party County Job Openings route; no vendor or feed tested",
        "coverage": "Official County Job Openings route; indexed posting freshness, page contents, and feed not assessed.",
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
            "verification_id": f"TX-COUNTY-ECOHORT-{census_id}", "census_unit_id": census_id, "state": "TX",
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
        test_id = f"PSJ-{249 + offset:04d}"
        source_id = f"tx_{c['name'][10:].lower()}_county_career_discovery"
        src = {key: "" for key in source_fields}
        src.update({
            "source_id": source_id, "scope": "texas_county_government_jobs", "source_type": c["type"],
            "official_source_url": c["career"], "source_vintage": "Official search-index evidence reviewed 2026-11-05; destination not fetched",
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
            "official_career_url": c["career"], "board_source_or_api_url": c["career"], "vendor": c["vendor"],
            "fetch_method": "official search-index review and robots.txt only; no destination page requested",
            "fetch_result": "robots_only_no_career_or_job_page_fetched", "parse_result": "not_fetched_no_parse",
            "job_payload_evidence": "no job payload requested or retained", "crawl_rules_and_terms_review": c["crawl"],
            "schedule_viability": "not_tested", "board_verification_status": c["status"],
            "limits_or_next_action": "Resolve reuse terms and access authorization; verify hiring parentage and posting freshness before any career-page or feed request.",
        })
        test_by_id[test_id] = test
    write(source_path, source_fields, list(source_by_id.values()))
    write(test_path, test_fields, list(test_by_id.values()))
    print("Recorded Texas E-cohort county routes: " + ", ".join(c["name"].replace("COUNTY OF ", "") for c in COUNTIES.values()))

if __name__ == "__main__":
    main()
