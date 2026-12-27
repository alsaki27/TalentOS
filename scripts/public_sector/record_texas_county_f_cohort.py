"""Record Texas F-cohort official county routes and held application leads."""
from __future__ import annotations

import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
COUNTIES = {
    "194113": {
        "name": "COUNTY OF COLEMAN", "site": "https://www.co.coleman.tx.us/", "career": "",
        "evidence": ["https://www.co.coleman.tx.us/upload/page/6089/docs/Treasurers%20Reports/Coleman%20County%202024%20Final%20Financial%20Statements.pdf", "https://www.co.coleman.tx.us/upload/page/6082/docs/Employment%20Application.pdf"],
        "authority": "Coleman County government identified from County-issued financial and employment documents; hiring-unit routing for the generic application is unresolved.",
        "review": "County-hosted documents identify County government and a generic employment application, but exact-domain searches did not locate a current countywide careers board. An older appointment notice is stale and not a vacancy source.",
        "robots": "200_html", "snapshot": "data/public-sector/source-snapshots/tx_county_coleman_county_robots_2026-11-05.txt",
        "crawl": "robots endpoint HTTP 200 returned HTML, not a robots rules file; no rules inferred; exact-domain terms search did not locate reuse terms; authorization unestablished",
        "note": "County-issued financial reporting and employment-application documents on co.coleman.tx.us identify Coleman County government and correct the Census candidate's comma typo. The application is a generic form, not a current job-opening route; older appointment notices are stale and not counted as vacancies. robots endpoint returned HTTP 200 HTML, not a robots rules file; no rules or permission are inferred. Exact-domain search did not locate content-reuse terms. No County or career page was requested.",
        "status": "site_verified_application_form_only_no_current_career_route", "type": "official_county_site_generic_application_no_career_board_found",
        "employer": "Coleman County government; hiring unit unresolved for generic application form",
        "vendor": "County-hosted generic employment application; no current vacancy board identified",
        "coverage": "County identity supported by County-issued documents; application form is not a current career board. No vacancies or feed tested.",
        "source_url": "https://www.co.coleman.tx.us/upload/page/6082/docs/Employment%20Application.pdf",
    },
    "135035": {
        "name": "COUNTY OF COLLIN", "site": "https://www.collincountytx.gov/",
        "career": "https://www.collincountytx.gov/Government/Human-Resources/careers",
        "evidence": ["https://www.collincountytx.gov/", "https://www.collincountytx.gov/government/human-resources", "https://www.collincountytx.gov/Government/Human-Resources/careers"],
        "authority": "Collin County Human Resources supports countywide recruiting; the Sheriff's Office and Juvenile Services have distinct hiring processes.",
        "review": "Official County HR Careers page identifies the countywide career path and separate hiring procedures for Sheriff and Juvenile Services. The Apply Now destination was not resolved or requested.",
        "robots": "404_text", "snapshot": "data/public-sector/source-snapshots/tx_county_collin_county_current_robots_2026-11-05.txt",
        "crawl": "robots endpoint HTTP 404 plain-text unavailable response; no rules inferred; exact-domain search found no general content-reuse terms; Sheriff social-media terms are out of scope; authorization unestablished",
        "note": "Official Collin County homepage and HR Careers page are supported by search-index evidence. County HR describes countywide recruiting and identifies distinct Sheriff and Juvenile Services processes; the external Apply Now destination and any vendor terms remain unresolved. A Sheriff social-media terms page is not a website content-reuse policy. robots endpoint returned HTTP 404 plain text; no rules or permission are inferred. Exact-domain searches found no general site reuse terms. No careers, application, job, or vendor page was requested and no posting details were retained.",
        "status": "official_first_party_careers_index_external_application_target_unresolved", "type": "official_county_careers_landing_page_vendor_unresolved",
        "employer": "Collin County government; distinguish County HR hiring from Sheriff and Juvenile Services processes",
        "vendor": "First-party HR Careers index; external Apply Now target and vendor unverified",
        "coverage": "Official County HR Careers landing page; application-board destination, provider terms, vacancy payload, and feed not tested.",
        "source_url": "https://www.collincountytx.gov/Government/Human-Resources/careers",
    },
    "175865": {
        "name": "COUNTY OF COLORADO", "site": "https://www.co.colorado.tx.us/",
        "career": "https://www.co.colorado.tx.us/page/colorado.Job.Openings",
        "evidence": ["https://www.co.colorado.tx.us/", "https://www.co.colorado.tx.us/page/colorado.Job.Openings"],
        "authority": "Colorado County government; Sheriff Office recruitment is a separate channel, and County EMS has its own County route. Attribute roles per hiring office.",
        "review": "Official County Employment Opportunities page is search-indexed. It distinguishes County hiring, County EMS, and a separate Sheriff's Office employment destination; no vacancy detail or destination page was requested.",
        "robots": "404", "snapshot": "data/public-sector/source-snapshots/tx_county_colorado_county_robots_2026-11-05.txt",
        "crawl": "robots HTTP 404 returned HTML; no rules inferred; exact-domain search did not locate reuse terms; authorization unestablished",
        "note": "Official Colorado County search results identify its Employment Opportunities page and separate County EMS and Sheriff's Office hiring destinations. Attribute postings by unit; the Sheriff destination is external and was not requested. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Exact-domain search did not locate reuse terms. No County, careers, job, application, or Sheriff page was requested and no vacancy details were retained.",
        "status": "career_route_search_only_mixed_county_ems_and_sheriff", "type": "official_county_career_page_mixed_hiring_units_search_only",
        "employer": "Colorado County government; distinguish County departments, County EMS, and Sheriff's Office hiring",
        "vendor": "First-party County Employment Opportunities route; Sheriff's Office uses separate external route; no feed tested",
        "coverage": "Official County career index with separate EMS and Sheriff's Office routes; terms, external destination, and posting freshness not assessed.",
        "source_url": "https://www.co.colorado.tx.us/page/colorado.Job.Openings",
    },
    "175866": {
        "name": "COUNTY OF COMAL", "site": "https://www.co.comal.tx.us/", "career": "",
        "evidence": ["https://www.co.comal.tx.us/", "https://www.co.comal.tx.us/HR/HUMAN-RESOURCES-FREQUENTLY-ASKED-QUESTIONS-2022.pdf"],
        "authority": "Comal County Human Resources states that elected officials and department heads control posted positions; role-level hiring parentage should be retained.",
        "review": "An official County HR FAQ identifies a separate Comal County application website, but the indexed FAQ is dated 2022 and current first-party linkage was not verified. Do not count it as a current career URL until reconfirmed.",
        "robots": "200_html", "snapshot": "data/public-sector/source-snapshots/tx_county_comal_county_robots_2026-11-05.txt",
        "crawl": "robots endpoint HTTP 200 returned HTML, not a robots rules file; no rules inferred; official-domain search did not locate site reuse terms; application portal terms not located; authorization unestablished",
        "note": "An official Comal County HR FAQ dated 2022 identifies an external County application website, but current first-party linkage has not been reconfirmed, so this historical portal lead is excluded from the current career-URL count. The portal's terms and robots rules were not located or checked. The current County robots endpoint returned HTTP 200 HTML, not a rules file. Official-domain searches did not locate a website content-reuse policy. No County HR, application, job, or external portal page was requested and no vacancy details were retained.",
        "status": "historical_official_external_portal_lead_current_linkage_and_terms_unverified", "type": "official_county_historical_external_career_portal_lead_held",
        "employer": "Comal County government; retain named elected-office or department hiring parentage when a current board source is confirmed",
        "vendor": "Official 2022 HR FAQ references an external County application site; current linkage and vendor identity unverified",
        "coverage": "Historical official HR FAQ portal lead only; not counted as a current career URL. Portal, terms, vacancy payload, and feed untested.",
        "source_url": "https://www.co.comal.tx.us/HR/HUMAN-RESOURCES-FREQUENTLY-ASKED-QUESTIONS-2022.pdf",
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
            "verification_id": f"TX-COUNTY-FCOHORT-{census_id}", "census_unit_id": census_id, "state": "TX",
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
        test_id = f"PSJ-{253 + offset:04d}"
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
            "official_career_url": c["career"], "board_source_or_api_url": c["career"] or c["source_url"], "vendor": c["vendor"],
            "fetch_method": "official search-index review and robots.txt only; no destination page requested",
            "fetch_result": "robots_only_no_career_or_job_page_fetched", "parse_result": "not_fetched_no_parse",
            "job_payload_evidence": "no job payload requested or retained", "crawl_rules_and_terms_review": c["crawl"],
            "schedule_viability": "not_tested", "board_verification_status": c["status"],
            "limits_or_next_action": "Resolve current route, terms, and access authorization before any external careers or job-page request; verify hiring parentage.",
        })
        test_by_id[test_id] = test
    write(source_path, source_fields, list(source_by_id.values()))
    write(test_path, test_fields, list(test_by_id.values()))
    print("Recorded Texas F-cohort county sites: " + ", ".join(c["name"].replace("COUNTY OF ", "") for c in COUNTIES.values()))

if __name__ == "__main__":
    main()
