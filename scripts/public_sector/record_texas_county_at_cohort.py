"""Record Texas AT-cohort county discovery; only robots endpoints were requested."""
from __future__ import annotations

import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"

COUNTIES = {
    "175958": {
        "name": "COUNTY OF WEBB",
        "site": "https://www.webbcountytx.gov/",
        "career": "https://www.webbcountytx.gov/630/Apply-For",
        "evidence": "https://www.webbcountytx.gov/; https://www.webbcountytx.gov/630/Apply-For; https://www.webbcountytx.gov/983/Join-the-Webb-County-Team",
        "authority": "Webb County government; official Apply For page identifies an online County employment application route. Preserve Sheriff, elected-office, and any separately appointing judicial/probation employers by posting.",
        "review": "Official indexed Apply For page says applicants can apply online for Webb County position vacancies. The destination portal, channel scope, and current vacancy freshness remain unconfirmed.",
        "status": "official_county_apply_for_employment_route_destination_unconfirmed_robots_200_10s",
        "vendor": "Official Webb County Apply For page; destination portal unresolved",
        "board": "https://www.webbcountytx.gov/630/Apply-For",
        "type": "official_county_apply_for_employment_route_destination_unconfirmed",
        "robots": "200_parseable_10s_selected_paths_disallowed",
        "snapshot": "tx_county_webb_county_current_robots_2026-11-05.txt",
        "crawl": "Webb County robots.txt returned HTTP 200 and is parseable; wildcard rules disallow selected administrative, search, map, and system paths and set Crawl-delay: 10. The County Apply For path is not listed as disallowed. Robots does not grant access or reuse permission; terms and authorization remain unresolved.",
        "terms": "terms_not_reviewed_destination_and_access_authorization_unresolved",
        "coverage": "Official Apply For page identifies online applications for County vacancies; destination portal and completeness/freshness are unconfirmed. Robots is parseable with selected path disallows and a 10-second wildcard delay. Terms/access unresolved. No page or payload fetched.",
        "note": "Indexed official Webb County results identify the current County homepage, an Apply For page that says applicants can apply online for County position vacancies, and a Join the Webb County Team benefits page. The exact external application destination and full hiring-channel scope remain unresolved. Preserve Sheriff, elected-office, and separately appointing judicial/probation employer parentage. robots.txt returned parseable HTTP 200 with selected administrative/search/map/system path disallows and a 10-second wildcard crawl delay; no restriction is listed for Apply For. Robots does not grant access permission. Terms and authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.",
        "source_url": "https://www.webbcountytx.gov/630/Apply-For",
    },
    "135076": {
        "name": "COUNTY OF WHARTON",
        "site": "https://www.co.wharton.tx.us/",
        "career": "",
        "evidence": "https://www.co.wharton.tx.us/; https://www.co.wharton.tx.us/page/wharton.HR",
        "authority": "Wharton County government; official HR/Personnel page identifies County personnel policy and references an Employment Opportunities page, but its destination was not independently surfaced in indexed evidence.",
        "review": "Official indexed HR page references an Employment Opportunities webpage, but the exact destination is unresolved; no career URL is counted.",
        "status": "official_hr_page_employment_link_target_unresolved_robots_404",
        "vendor": "Official Wharton County HR/Personnel page; Employment Opportunities destination unresolved",
        "board": "https://www.co.wharton.tx.us/page/wharton.HR",
        "type": "official_county_hr_page_career_link_target_unresolved",
        "robots": "404_html",
        "snapshot": "tx_county_wharton_county_current_robots_2026-11-05.txt",
        "crawl": "Wharton County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred. Terms and access authorization remain unresolved.",
        "terms": "terms_not_reviewed_access_authorization_and_career_target_unresolved",
        "coverage": "Official HR page references an Employment Opportunities webpage, but its destination is unresolved and no URL is counted. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.",
        "note": "Indexed results identify the official Wharton County site and HR/Personnel page, which references an Employment Opportunities webpage and County personnel policy; the exact job-route URL did not surface, so no career URL is counted. Do not confuse Wharton County government with Wharton County Junior College, the City of Wharton, school districts, or other local employers. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.",
        "source_url": "https://www.co.wharton.tx.us/page/wharton.HR",
    },
    "175960": {
        "name": "COUNTY OF WICHITA",
        "site": "https://wichitacountytx.com/",
        "career": "https://wichitacountytx.com/current-job-listings/",
        "evidence": "https://wichitacountytx.com/; https://wichitacountytx.com/current-job-listings/; https://wichitacountytx.com/locations/human-resources/",
        "authority": "Wichita County government; official Current Job Listings page separates Sheriff, general County departments, CSCD, and Juvenile Justice Center application channels. Confirm legal appointing authority for each listed department before integration.",
        "review": "Official County Current Job Listings page is identified and separates multiple hiring channels; indexed results establish page structure but current vacancy payload is not retained or assessed.",
        "status": "official_current_job_listings_multiple_channels_robots_403",
        "vendor": "Official Wichita County Current Job Listings page; County-hosted",
        "board": "https://wichitacountytx.com/current-job-listings/",
        "type": "official_county_current_job_listings_page_multiple_hiring_channels",
        "robots": "403_forbidden",
        "snapshot": "tx_county_wichita_county_current_robots_2026-11-05.txt",
        "crawl": "Wichita County robots.txt request returned HTTP 403 Forbidden; no rules were obtained or inferred. Terms and access authorization remain unresolved.",
        "terms": "terms_not_reviewed_access_authorization_and_office_parentage_unresolved",
        "coverage": "Official Current Job Listings page identified with Sheriff, County departments, CSCD, and Juvenile Justice Center channels. Verify appointing authority and scope. Robots returned HTTP 403. Terms/access unresolved. No page or payload fetched.",
        "note": "Indexed official Wichita County results identify the County homepage, Human Resources office, and Current Job Listings page. The indexed listing separates Sheriff, general County departments, CSCD, and Juvenile Justice Center channels; verify legal employer/appointing authority for each, and keep independently operated or appointed bodies distinct. Exclude Wichita Falls city, appraisal district, schools, and other special districts. robots.txt returned HTTP 403 Forbidden; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.",
        "source_url": "https://wichitacountytx.com/current-job-listings/",
    },
    "135077": {
        "name": "COUNTY OF WILBARGER",
        "site": "https://www.co.wilbarger.tx.us/",
        "career": "",
        "evidence": "https://www.co.wilbarger.tx.us/; https://www.co.wilbarger.tx.us/upload/page/4161/2024/job_application__fillable.pdf",
        "authority": "Wilbarger County government; the official homepage indexes County Job Openings and County-hosted material includes an employment application, but the job-opening link destination was not resolved.",
        "review": "Official indexed homepage identifies a County Job Openings link and County employment application lead; exact durable destination is unresolved, so no career URL is counted.",
        "status": "official_homepage_job_openings_link_target_unresolved_robots_404",
        "vendor": "Official Wilbarger County homepage; County Job Openings destination unresolved",
        "board": "https://www.co.wilbarger.tx.us/",
        "type": "official_county_homepage_job_openings_target_unresolved",
        "robots": "404_html",
        "snapshot": "tx_county_wilbarger_county_current_robots_2026-11-05.txt",
        "crawl": "Wilbarger County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred. Terms and access authorization remain unresolved.",
        "terms": "terms_not_reviewed_access_authorization_and_career_target_unresolved",
        "coverage": "Official homepage indexes County Job Openings and a County employment application is an indexed lead; exact durable route unresolved and no URL counted. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.",
        "note": "Indexed official Wilbarger County results identify the current County homepage and a County Job Openings link; an official County-hosted employment application is also indexed, but no exact durable career index URL surfaced, so none is counted. Preserve Sheriff's Office and elected-office hiring channels and verify any separate district/probation employer parentage. Exclude Vernon city, school districts, appraisal district, and other special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.",
        "source_url": "https://www.co.wilbarger.tx.us/",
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
            "verification_id": f"TX-COUNTY-ATCOHORT-{census_id}",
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

    path = DATA / "public_sector_source_registry.csv"
    source_fields, sources = read(path)
    sources_by_id = {row["source_id"]: row for row in sources}
    path = DATA / "public_sector_board_test_ledger.csv"
    test_fields, tests = read(path)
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
            "test_id": f"PSJ-{413 + index:04d}",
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
            "limits_or_next_action": "Resolve exact career destination where unresolved, terms, and access authorization before any career-page request or feed assessment; validate hiring parentage and channel scope.",
        })
        tests_by_id[test["test_id"]] = test
    write(DATA / "public_sector_source_registry.csv", source_fields, list(sources_by_id.values()))
    write(DATA / "public_sector_board_test_ledger.csv", test_fields, list(tests_by_id.values()))
    print("Recorded Texas AT-cohort county discovery: Webb, Wharton, Wichita, and Wilbarger")


if __name__ == "__main__":
    main()
