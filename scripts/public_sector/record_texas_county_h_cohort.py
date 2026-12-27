"""Record Texas H-cohort official county career routes and provider holds."""
from __future__ import annotations

import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"

COUNTIES = {
    "175874": {
        "name": "COUNTY OF DENTON", "site": "https://www.dentoncounty.gov/",
        "career": "https://www.dentoncounty.gov/391/Job-Opportunities",
        "evidence": ["https://www.dentoncounty.gov/", "https://www.dentoncounty.gov/391/Job-Opportunities", "https://www.dentoncounty.gov/384/Human-Resources-HR"],
        "authority": "Denton County Human Resources administers employment services across County departments; preserve named department and office attribution.",
        "review": "Current official County homepage and Job Opportunities page supersede the Census .com candidate. County pages route candidates to GovernmentJobs/NEOGOV for job applications and listings.",
        "robots": "200", "snapshot": "data/public-sector/source-snapshots/tx_county_denton_county_current_robots_2026-11-05.txt",
        "crawl": "robots HTTP 200 parseable CivicEngage rules; administrative/search/system paths disallowed; Job Opportunities path not disallowed; 10-second general Crawl-delay; exact-domain search did not locate County content-reuse terms. GovernmentJobs/NEOGOV Terms of Use prohibit page-scrape, robot, spider, or other automated access to Services and customer content on public career pages, regardless of public visibility; no written authorization established.",
        "note": "The official Denton County .gov site supersedes the older Census .com candidate. County search results identify the current Job Opportunities page and route candidates to GovernmentJobs/NEOGOV. County robots.txt returned parseable HTTP 200 CivicEngage rules with a 10-second general Crawl-delay; administrative/search/system paths are disallowed and the Job Opportunities path is not. Exact-domain search did not locate County website reuse terms. NEOGOV's August 22, 2025 Terms of Use explicitly prohibit scraping/automated access to public-facing GovernmentJobs career pages, regardless of public visibility. No NEOGOV page, County career/job page, application page, or feed was requested; no vacancy details were retained.",
        "status": "official_career_route_neogov_terms_hold_no_access", "type": "official_county_career_page_provider_terms_hold",
        "employer": "Denton County government; Human Resources administers recruiting across County departments",
        "vendor": "GovernmentJobs.com / NEOGOV; official County route verified, provider Terms of Use prohibit scraping/automated access absent authorization",
        "coverage": "Official County Job Opportunities route; GovernmentJobs destination identified and held under explicit NEOGOV terms. No job payload or feed tested.",
        "source_url": "https://www.dentoncounty.gov/391/Job-Opportunities",
        "board_url": "https://www.governmentjobs.com/careers/dentoncounty",
        "terms_url": "https://www.neogov.com/terms-of-use",
    },
    "135040": {
        "name": "COUNTY OF DICKENS", "site": "https://www.co.dickens.tx.us/",
        "career": "",
        "evidence": ["https://www.co.dickens.tx.us/", "https://www.co.dickens.tx.us/page/dickens.Personnel"],
        "authority": "Dickens County government; current countywide recruiting route not located.",
        "review": "Official County homepage and Personnel Policy page are search-indexed, but exact-domain searches did not locate a current employment or careers route. No career URL is counted.",
        "robots": "404", "snapshot": "data/public-sector/source-snapshots/tx_county_dickens_county_robots_2026-11-05.txt",
        "crawl": "robots HTTP 404 returned HTML; no rules inferred; exact-domain search did not locate website reuse terms; authorization unestablished",
        "note": "Official Dickens County search results identify the current County site and a Personnel Policy page, but exact-domain searches did not locate a current careers or employment route. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Exact-domain search did not locate website reuse terms. No County, career, personnel, job, or application page was requested.",
        "status": "first_party_site_verified_no_career_route_found_search_only", "type": "official_county_site_no_career_route_found",
        "employer": "Dickens County government; no current public career source identified",
        "vendor": "First-party County website; no careers board or feed identified",
        "coverage": "County site verified from official search evidence; no careers route found. No job page or feed tested.",
        "source_url": "https://www.co.dickens.tx.us/",
        "board_url": "",
        "terms_url": "",
    },
    "113481": {
        "name": "COUNTY OF EASTLAND", "site": "https://www.eastlandcountytexas.com/",
        "career": "",
        "evidence": ["https://www.eastlandcountytexas.com/", "https://www.eastlandcountytexas.com/upload/page/0683/2026/Specifications%20for%20Road%20Materials%202026.pdf", "https://www.eastlandcountytexas.com/upload/page/0719/2024/FINAL%20-%20Eastland%20County_%20Texas%20-%20September%2030_%202023%20Financial%20Statements.pdf"],
        "authority": "Eastland County government confirmed by County-issued records; hiring route not located beyond an employment-application form and older recruitment materials.",
        "review": "County-issued documents identify the current County domain; exact-domain searches did not locate a current careers index. Generic application material and older job-description leads do not establish a current job board.",
        "robots": "404_html", "snapshot": "data/public-sector/source-snapshots/tx_county_eastland_county_current_robots_2026-11-05.txt",
        "crawl": "robots HTTP 404 returned HTML; no rules inferred; exact-domain search did not locate website reuse terms; authorization unestablished",
        "note": "Eastland County-issued 2026 bid material and County financial statements identify the current County domain and legal government. Exact-domain searches did not locate a current career-board route; County-hosted application and older job-description materials are not current vacancy evidence. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Exact-domain search did not locate website reuse terms. No County, career, application, or job page was requested and no posting details were retained.",
        "status": "first_party_site_verified_application_material_only_no_career_route", "type": "official_county_site_application_lead_no_career_route_found",
        "employer": "Eastland County government; current hiring unit and public career route unresolved",
        "vendor": "First-party County documents and generic application material; no current job board or feed identified",
        "coverage": "County identity confirmed from official documents; generic application and older notices do not establish a current careers route.",
        "source_url": "https://www.eastlandcountytexas.com/",
        "board_url": "",
        "terms_url": "",
    },
    "194114": {
        "name": "COUNTY OF ECTOR", "site": "https://www.co.ector.tx.us/",
        "career": "https://www.co.ector.tx.us/page/ector.JobOpenings",
        "evidence": ["https://www.co.ector.tx.us/", "https://www.co.ector.tx.us/page/ector.JobOpenings", "https://www.co.ector.tx.us/upload/page/7926/docs/HR/ECTOR%20COUNTY%20EMPLOYEE%20HANDBOOK.pdf"],
        "authority": "Ector County Human Resources posts County positions; Sheriff's Office recruiting uses the County JobOpenings route. Attribute each notice to its hiring department or elected office.",
        "review": "Official County job notice and employee handbook search results identify the County JobOpenings path under Human Resources. Search snippets are route evidence only; vacancy titles/details and freshness were not retained.",
        "robots": "200", "snapshot": "data/public-sector/source-snapshots/tx_county_ector_county_robots_2026-11-05.txt",
        "crawl": "robots HTTP 200 parseable; wildcard allows /; Content-Signal: search=yes, ai-train=no, use=reference; named crawler groups disallow /; no Crawl-delay observed; content signal does not establish permission for structured job-feed integration or redistribution; exact-domain search did not locate reuse terms",
        "note": "Official Ector County search results identify the County JobOpenings path under HR and a distinct Sheriff's Office recruiting route that points to it. The older employee handbook describes HR posting practices but is not current vacancy evidence. robots.txt returned parseable HTTP 200; the wildcard group allows / and provides Content-Signal search=yes, ai-train=no, use=reference; named crawler groups are disallowed and no Crawl-delay was observed. The content signal does not establish permission for structured job-feed integration or redistribution. Exact-domain search did not locate a separate reuse policy. A SeamlessDocs application URL surfaced in an indexed County notice, but vendor terms and current linkage were not established. No County, job, application, or vendor page was requested and no posting details were retained.",
        "status": "official_career_route_search_only_content_signal_reference_vendor_unassessed", "type": "official_county_career_page_content_signal_reference_vendor_unassessed",
        "employer": "Ector County government; distinguish County HR and Sheriff's Office recruiting by hiring unit",
        "vendor": "First-party County JobOpenings route; indexed SeamlessDocs application lead, vendor terms and current relation unverified",
        "coverage": "Official County JobOpenings route verified; robots content signals permit search and reference use, while structured feed, reuse, and application-provider permission remain unassessed.",
        "source_url": "https://www.co.ector.tx.us/page/ector.JobOpenings",
        "board_url": "https://ectortx.seamlessdocs.com/f/EmploymentApplication",
        "terms_url": "",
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
            "terms_status": "provider_terms_prohibit_automated_access_without_permission" if census_id == "175874" else "not_located_official_domain_search_authorization_unestablished",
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
            "verification_id": f"TX-COUNTY-HCOHORT-{census_id}", "census_unit_id": census_id, "state": "TX",
            "entity_name_as_listed": c["name"], "homepage_url": c["site"], "homepage_evidence_urls": "; ".join(c["evidence"]),
            "homepage_verification_status": "first_party_county_government_site_confirmed", "employer_status": "county_government_identified",
            "hiring_authority_status": c["authority"], "official_careers_url": c["career"], "career_reviewed_page_urls": c["career"],
            "career_verification_status": c["review"], "board_vendor": c["vendor"], "board_tenant": "", "board_status": c["status"],
            "robots_url": c["site"].rstrip("/") + "/robots.txt", "robots_http_status": c["robots"],
            "robots_snapshot": c["snapshot"], "crawl_rules_status": c["crawl"],
            "terms_url": c["terms_url"],
            "terms_status": "provider_terms_prohibit_automated_access_without_express_written_permission" if census_id == "175874" else "not_located_official_domain_search_authorization_unestablished",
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
        test_id = f"PSJ-{261 + offset:04d}"
        source_id = f"tx_{c['name'][10:].lower()}_county_career_discovery"
        src = {key: "" for key in source_fields}
        src.update({
            "source_id": source_id, "scope": "texas_county_government_jobs", "source_type": c["type"],
            "official_source_url": c["source_url"], "source_vintage": "Official search-index evidence reviewed 2026-11-05; destination not fetched",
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
            "official_career_url": c["career"], "board_source_or_api_url": c["board_url"] or c["source_url"], "vendor": c["vendor"],
            "fetch_method": "official search-index review and robots.txt only; no destination page requested",
            "fetch_result": "robots_only_no_career_or_job_page_fetched", "parse_result": "not_fetched_no_parse",
            "job_payload_evidence": "no job payload requested or retained", "crawl_rules_and_terms_review": c["crawl"],
            "schedule_viability": "not_tested", "board_verification_status": c["status"],
            "limits_or_next_action": "Resolve provider terms and access authorization before any external careers or job-page request; verify posting scope and hiring parentage.",
        })
        test_by_id[test_id] = test
    write(source_path, source_fields, list(source_by_id.values()))
    write(test_path, test_fields, list(test_by_id.values()))
    print("Recorded Texas H-cohort county routes: " + ", ".join(c["name"].replace("COUNTY OF ", "") for c in COUNTIES.values()))

if __name__ == "__main__":
    main()
