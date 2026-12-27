"""Record Texas AV-cohort county discovery; only robots endpoints were requested."""
from __future__ import annotations

import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"

COUNTIES = {
    "191590": {
        "name": "COUNTY OF LLANO",
        "site": "https://www.llanocounty.gov/",
        "career": "https://www.llanocounty.gov/page/HR.Department",
        "evidence": "https://www.llanocounty.gov/; https://www.llanocounty.gov/page/HR.Department",
        "authority": "Llano County government; the County HR page identifies County employment opportunities and distinct Law Enforcement openings. Preserve Sheriff's hiring separately and verify appointing authority for District Attorney, public defender, probation, and other shared judicial roles.",
        "review": "Official current County homepage and HR page identify employment opportunities and Law Enforcement channels. Current posting details and complete office coverage were not assessed.",
        "status": "official_county_hr_employment_opportunities_page_sheriff_channels_robots_404",
        "vendor": "Official Llano County Human Resources/Employment Opportunities page",
        "board": "https://www.llanocounty.gov/page/HR.Department",
        "type": "official_county_hr_employment_opportunities_and_law_enforcement_channels",
        "robots": "404_html",
        "snapshot": "tx_county_llano_county_current_robots_2026-11-05.txt",
        "crawl": "Llano County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred. Terms and access authorization remain unresolved.",
        "terms": "terms_not_reviewed_access_authorization_and_office_parentage_unresolved",
        "coverage": "Official County HR/Employment Opportunities page identified with separate Law Enforcement hiring materials. Verify posting-level hiring parentage and scope. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.",
        "note": "Indexed official Llano County results identify llanocounty.gov as the current County homepage and an HR page titled Employment Opportunities in Llano County with separate Law Enforcement openings. Preserve Sheriff hiring separately and verify appointing authority for District Attorney, public defender, probation, and other shared judicial roles. Exclude City of Llano, schools, appraisal district, and special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms, access authorization, and complete channel coverage remain unresolved. No career, application, or job page was requested and no vacancy details were retained.",
        "source_url": "https://www.llanocounty.gov/page/HR.Department",
    },
    "135079": {
        "name": "COUNTY OF ZAPATA",
        "site": "https://www.co.zapata.tx.us/",
        "career": "",
        "evidence": "https://www.co.zapata.tx.us/page/zapata.home; https://www.co.zapata.tx.us/",
        "authority": "Zapata County government; current indexed homepage identifies County government and a Job Openings link, but the exact destination did not surface. County personnel policy describes department-level hiring and public notices; no durable career URL is counted.",
        "review": "Current official County homepage is first-party indexed and displays a Job Openings link; exact route remains unresolved, so no career URL is counted.",
        "status": "official_county_homepage_job_openings_target_unresolved_robots_404",
        "vendor": "Official Zapata County homepage; Job Openings target unresolved",
        "board": "https://www.co.zapata.tx.us/",
        "type": "official_county_homepage_job_openings_target_unresolved",
        "robots": "404_html",
        "snapshot": "tx_county_zapata_county_current_robots_2026-11-05.txt",
        "crawl": "Zapata County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred. Terms and access authorization remain unresolved.",
        "terms": "terms_not_reviewed_access_authorization_and_career_route_unresolved",
        "coverage": "Official County homepage and Job Openings navigation label identified, but exact destination unresolved and no career URL counted. Personnel policy describes department-level hiring; announcements may also be made outside the site. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.",
        "note": "Indexed first-party results identify the Zapata County homepage, courthouse contact information, and Job Openings navigation label. The exact target did not surface, so no career URL is counted. County personnel policy describes department-level hiring and newspaper announcements, so an online link is not assumed complete. Some indexed URLs under the host appear to carry content for other counties; treat those routes as a possible tenant/index integrity issue and rely only on the County-specific homepage evidence until paths are independently reconciled. Exclude Zapata County ISD, the City of Zapata, appraisal district, and special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.",
        "source_url": "https://www.co.zapata.tx.us/",
    },
    "209538": {
        "name": "COUNTY OF ZAVALA",
        "site": "https://www.co.zavala.tx.us/",
        "career": "",
        "evidence": "https://www.co.zavala.tx.us/; https://www.co.zavala.tx.us/page/forms",
        "authority": "Zavala County government; current County homepage identifies departments and elected offices. An indexed County employment-application form is historical, and the Zavala County Corrections Center careers site has unresolved ownership/appointing authority; neither is counted as a current County-wide career board.",
        "review": "Current official County homepage verified; indexed application material is historical and no durable County-wide career index was identified.",
        "status": "official_county_site_no_current_durable_career_index_robots_200_html",
        "vendor": "Official Zavala County site; separate Zavala County Corrections Center hiring lead held for employer verification",
        "board": "https://www.co.zavala.tx.us/",
        "type": "official_county_site_no_durable_career_index_corrections_employer_unresolved",
        "robots": "200_html_unparseable",
        "snapshot": "tx_county_zavala_county_current_robots_2026-11-05.txt",
        "crawl": "Zavala County robots.txt returned HTTP 200 HTML, not a parseable robots file; no rules or permission are inferred. Terms and access authorization remain unresolved.",
        "terms": "terms_not_reviewed_access_authorization_and_corrections_center_parentage_unresolved",
        "coverage": "Current County homepage verified; no current durable County-wide career index surfaced. A historical County application and a Corrections Center careers lead need employer/freshness confirmation. Robots returned HTTP 200 HTML, not parseable rules. Terms/access unresolved. No page or payload fetched.",
        "note": "Indexed official results identify the current Zavala County homepage and department directory. An indexed County-hosted employment-application form is old; no durable current County-wide career index surfaced. A separate Zavala County Corrections Center careers domain is not counted because ownership and appointing authority are unverified. Preserve Sheriff's, elected-office, District Attorney, CSCD, juvenile probation, and hospital/public-health employer boundaries for later review. Exclude City of Crystal City, schools, appraisal district, and other special districts. robots.txt returned HTTP 200 HTML, not a parseable robots file; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.",
        "source_url": "https://www.co.zavala.tx.us/",
    },
}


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
    for census_id, county in COUNTIES.items():
        found = [row for row in rows if row["census_unit_id"].strip() == census_id]
        if len(found) != 1:
            raise ValueError(f"Expected one row for {county['name']}; got {len(found)}")
        found[0].update({
            "official_homepage_candidate": county["site"],
            "homepage_candidate_status": "first_party_county_government_site_confirmed",
            "employer_status": "county_government_identified",
            "hiring_authority_status": county["authority"],
            "official_careers_url": county["career"],
            "career_url_status": county["review"],
            "board_vendor": county["vendor"],
            "board_tenant": county["board"],
            "board_status": county["status"],
            "crawl_rules_status": county["crawl"],
            "terms_status": county["terms"],
            "fetch_status": "robots_endpoints_only_career_pages_not_requested",
            "payload_evidence_status": "no_job_payload_observed",
            "schedule_viability_status": "not_assessed_no_feed_test",
            "discovery_note": county["note"],
        })
    write(path, fields, rows)

    path = DATA / "public_employer_site_verification_ledger.csv"
    fields, rows = read(path)
    by_id = {row["census_unit_id"].strip(): row for row in rows}
    for census_id, county in COUNTIES.items():
        row = {key: "" for key in fields}
        row.update({
            "verification_id": f"TX-COUNTY-AVCOHORT-{census_id}",
            "census_unit_id": census_id,
            "state": "TX",
            "entity_name_as_listed": county["name"],
            "homepage_url": county["site"],
            "homepage_evidence_urls": county["evidence"],
            "homepage_verification_status": "first_party_county_government_site_confirmed",
            "employer_status": "county_government_identified",
            "hiring_authority_status": county["authority"],
            "official_careers_url": county["career"],
            "career_reviewed_page_urls": county["career"],
            "career_verification_status": county["review"],
            "board_vendor": county["vendor"],
            "board_tenant": county["board"],
            "board_status": county["status"],
            "robots_url": county["site"].rstrip("/") + "/robots.txt",
            "robots_http_status": county["robots"],
            "robots_snapshot": county["snapshot"],
            "crawl_rules_status": county["crawl"],
            "terms_status": county["terms"],
            "fetch_status": "robots_endpoints_only_career_pages_not_requested",
            "payload_evidence_status": "no_job_payload_observed",
            "schedule_viability_status": "not_assessed_no_feed_test",
            "verified_on_utc_date": DATE,
            "evidence_note": county["note"],
        })
        by_id[census_id] = row
    write(path, fields, list(by_id.values()))

    source_fields, sources = read(DATA / "public_sector_source_registry.csv")
    sources_by_id = {row["source_id"]: row for row in sources}
    test_fields, tests = read(DATA / "public_sector_board_test_ledger.csv")
    tests_by_id = {row["test_id"]: row for row in tests}
    for index, (census_id, county) in enumerate(COUNTIES.items()):
        source_id = "tx_" + county["name"][10:].lower().replace(" ", "_") + "_county_career_discovery"
        source = {key: "" for key in source_fields}
        source.update({
            "source_id": source_id,
            "scope": "texas_county_government_jobs",
            "source_type": county["type"],
            "official_source_url": county["source_url"],
            "source_vintage": "Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched",
            "source_key_or_identifier": f"census-gul-2026:general_purpose_government:{census_id}",
            "coverage_and_use": county["coverage"],
            "official_employer": county["authority"],
            "official_career_url": county["career"],
            "vendor_or_tenant": county["vendor"],
            "fetch_status": "robots_endpoints_only_career_pages_not_requested",
            "parse_status": "search_index_only_robots_reviewed_no_page_or_feed_parse",
            "payload_evidence_status": "no_job_payload_requested_or_retained",
            "crawl_rules_status": county["crawl"],
            "schedule_viability_status": "not_assessed_no_feed_test",
            "board_verification_status": county["status"],
            "provenance_or_caveat": county["note"],
        })
        sources_by_id[source_id] = source
        test = {key: "" for key in test_fields}
        test.update({
            "test_id": f"PSJ-{421 + index:04d}",
            "test_date": DATE,
            "source_id": source_id,
            "official_employer": county["authority"],
            "official_career_url": county["career"],
            "board_source_or_api_url": county["board"],
            "vendor": county["vendor"],
            "fetch_method": "official search-index review and robots.txt endpoints only; no career or job page requested",
            "fetch_result": "robots_only_no_career_or_job_page_fetched",
            "parse_result": "not_fetched_no_parse",
            "job_payload_evidence": "no job payload requested or retained",
            "crawl_rules_and_terms_review": county["crawl"] + " Terms and access authorization remain unresolved.",
            "schedule_viability": "not_tested",
            "board_verification_status": county["status"],
            "limits_or_next_action": "Resolve terms and access authorization before any career-page request or feed assessment; validate hiring parentage, channel scope, and vacancy freshness.",
        })
        tests_by_id[test["test_id"]] = test
    write(DATA / "public_sector_source_registry.csv", source_fields, list(sources_by_id.values()))
    write(DATA / "public_sector_board_test_ledger.csv", test_fields, list(tests_by_id.values()))
    print("Recorded Texas AV-cohort county discovery: Llano, Zapata, and Zavala")


if __name__ == "__main__":
    main()
