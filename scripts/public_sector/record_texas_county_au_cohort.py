"""Record Texas AU-cohort county discovery; only robots endpoints were requested."""
from __future__ import annotations

import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"

COUNTIES = {
    "175959": {
        "name": "COUNTY OF WHEELER",
        "site": "https://www.wheelercounty.texas.gov/",
        "career": "https://www.wheelercounty.texas.gov/page/Jobs.Openings",
        "evidence": "https://www.wheelercounty.texas.gov/page/homepage; https://www.wheelercounty.texas.gov/page/Jobs.Openings",
        "authority": "Wheeler County government; the official County Job Openings page distinguishes a general County application channel from a Law Enforcement Center application channel. Preserve Sheriff's hiring separately and verify department appointing authority.",
        "review": "Official County-hosted Job Openings page and general/Sheriff application channels identified in indexed results; current vacancy contents were not retained or assessed.",
        "status": "official_county_job_openings_page_general_and_sheriff_channels_robots_404",
        "vendor": "Official Wheeler County Job Openings page; County-hosted",
        "board": "https://www.wheelercounty.texas.gov/page/Jobs.Openings",
        "type": "official_county_job_openings_page_general_and_sheriff_channels",
        "robots": "404_html",
        "snapshot": "tx_county_wheeler_county_current_robots_2026-11-05.txt",
        "crawl": "Wheeler County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred. Terms and access authorization remain unresolved.",
        "terms": "terms_not_reviewed_access_authorization_and_office_parentage_unresolved",
        "coverage": "Official County Job Openings page identified with separate County and Law Enforcement Center application channels. Robots returned HTTP 404 HTML. Terms/access unresolved. No career or job page fetched and no vacancy details retained.",
        "note": "Indexed official Wheeler County results identify the County homepage and County-hosted Job Openings page. The indexed page distinguishes general County and Law Enforcement Center application channels; preserve Sheriff hiring separately and confirm role-level appointing authority. Exclude City of Wheeler, schools, appraisal district, and other special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.",
        "source_url": "https://www.wheelercounty.texas.gov/page/Jobs.Openings",
    },
    "113532": {
        "name": "COUNTY OF WISE",
        "site": "https://www.co.wise.tx.us/",
        "career": "https://www.co.wise.tx.us/Jobs.aspx",
        "evidence": "https://www.co.wise.tx.us/; https://www.co.wise.tx.us/Jobs.aspx; https://www.co.wise.tx.us/143/Apply-For",
        "authority": "Wise County government; the official County-hosted Jobs board includes County departments, Sheriff, County Attorney, District Attorney, and other office categories. Verify hiring authority per posting and keep the County Animal Shelter and EMS/indigent-health categories distinct where legally separate.",
        "review": "Official County homepage links Careers/Employment Opportunities and an indexed County-hosted Jobs board shows multiple department categories. Search evidence confirms a durable route but current posting details were not retained.",
        "status": "official_county_jobs_board_multiple_departments_robots_200_10s",
        "vendor": "Official Wise County Jobs board; County-hosted CivicEngage",
        "board": "https://www.co.wise.tx.us/Jobs.aspx",
        "type": "official_county_jobs_board_multiple_department_categories",
        "robots": "200_parseable_10s_selected_paths_disallowed",
        "snapshot": "tx_county_wise_county_current_robots_2026-11-05.txt",
        "crawl": "Wise County robots.txt returned HTTP 200 and is parseable; wildcard rules disallow selected administrative, search, map, event, and system paths and set Crawl-delay: 10. The Jobs.aspx path is not listed as disallowed. Robots does not grant page access or reuse permission; terms and authorization remain unresolved.",
        "terms": "terms_not_reviewed_access_authorization_and_posting_parentage_unresolved",
        "coverage": "Official County Jobs board with multiple department categories identified. Confirm legal hiring parentage for Sheriff, District Attorney, Animal Shelter, EMS, and other office roles. Robots is parseable with selected path disallows and a 10-second wildcard delay. Terms/access unresolved. No page or payload fetched.",
        "note": "Indexed official Wise County results identify the County homepage, Apply For / Employment Opportunities page, Careers page, and County-hosted Jobs board. The board shows multiple County office and department categories, including separate Sheriff and District Attorney channels; verify exact appointing authority and whether Animal Shelter or EMS/indigent-health listings belong to distinct legal employers. Exclude City of Decatur, Wise County Appraisal District, schools, and other special districts. robots.txt returned parseable HTTP 200 with selected administrative/search/map/event/system path disallows and a 10-second wildcard crawl delay; Jobs.aspx is not listed as disallowed. Robots does not grant access permission. Terms and authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.",
        "source_url": "https://www.co.wise.tx.us/Jobs.aspx",
    },
    "175963": {
        "name": "COUNTY OF WOOD",
        "site": "https://www.mywoodcounty.com/",
        "career": "https://www.mywoodcounty.com/page/jobs",
        "evidence": "https://www.mywoodcounty.com/page/article/155; https://www.mywoodcounty.com/page/jobs; https://www.mywoodcounty.com/page/county.directory",
        "authority": "Wood County government; official County Jobs page links a general employment application and a separate law-enforcement application. Juvenile probation and criminal district attorney listings require role-level employer/appointing-authority confirmation.",
        "review": "Official County homepage index and Jobs page identify an employment route with general and law-enforcement application channels; freshness and full office coverage remain unconfirmed.",
        "status": "official_county_jobs_page_general_and_law_enforcement_channels_robots_404",
        "vendor": "Official Wood County Jobs page; County-hosted",
        "board": "https://www.mywoodcounty.com/page/jobs",
        "type": "official_county_jobs_page_general_and_law_enforcement_channels",
        "robots": "404_html",
        "snapshot": "tx_county_wood_county_current_robots_2026-11-05.txt",
        "crawl": "Wood County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred. Terms and access authorization remain unresolved.",
        "terms": "terms_not_reviewed_access_authorization_and_posting_parentage_unresolved",
        "coverage": "Official County Jobs page identified with general and law-enforcement application channels. Confirm juvenile-probation and district-attorney employer parentage and vacancy freshness. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.",
        "note": "Indexed official Wood County results identify the current County homepage, County Jobs page, Human Resources office, and distinct general and law-enforcement application channels. Search results also reveal roles whose appointing authority may be separate; validate juvenile probation, district attorney, Sheriff, and office parentage before integrating. Exclude Wood County EDC, Tax Office as a separate public unit if appropriate, cities, schools, appraisal district, and other special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms, access authorization, and vacancy freshness remain unresolved. No career, application, or job page was requested and no vacancy details were retained.",
        "source_url": "https://www.mywoodcounty.com/page/jobs",
    },
    "175964": {
        "name": "COUNTY OF YOAKUM",
        "site": "https://www.yoakumcounty.gov/",
        "career": "https://www.yoakumcounty.gov/page/Jobs.Openings",
        "evidence": "https://www.yoakumcounty.gov/; https://www.yoakumcounty.gov/page/Jobs.Openings; https://www.yoakumcounty.gov/page/Sheriff",
        "authority": "Yoakum County government; County-hosted Job Openings page is a general County career route. Preserve Sheriff hiring as a separate channel and keep Yoakum County Hospital and South Plains Public Health District distinct unless common hiring authority is established.",
        "review": "Current official Yoakum County homepage links a Job Openings page; indexed official results identify the County route and a separate Sheriff's Office hiring page. Current vacancy payload and channel completeness were not assessed.",
        "status": "official_county_job_openings_page_sheriff_channel_robots_404",
        "vendor": "Official Yoakum County Job Openings page; County-hosted",
        "board": "https://www.yoakumcounty.gov/page/Jobs.Openings",
        "type": "official_county_job_openings_page_separate_sheriff_channel",
        "robots": "404_html",
        "snapshot": "tx_county_yoakum_county_current_robots_2026-11-05.txt",
        "crawl": "Yoakum County robots.txt returned HTTP 404 HTML; no rules were obtained or inferred. Terms and access authorization remain unresolved.",
        "terms": "terms_not_reviewed_access_authorization_and_office_parentage_unresolved",
        "coverage": "Official County Job Openings page identified; separate Sheriff channel and hospital/public-health legal parentage should be validated. Robots returned HTTP 404 HTML. Terms/access unresolved. No page or payload fetched.",
        "note": "Indexed official Yoakum County results identify yoakumcounty.gov as the current County site, superseding the older co.yoakum.tx.us candidate, and show a County-hosted Job Openings page plus a separate Sheriff page. Verify County/Sheriff hiring authority and keep Yoakum County Hospital and South Plains Public Health District separate. Exclude City of Plains, schools, appraisal district, and other special districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.",
        "source_url": "https://www.yoakumcounty.gov/page/Jobs.Openings",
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
            "verification_id": f"TX-COUNTY-AUCOHORT-{census_id}",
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
            "test_id": f"PSJ-{417 + index:04d}",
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
    print("Recorded Texas AU-cohort county discovery: Wheeler, Wise, Wood, and Yoakum")


if __name__ == "__main__":
    main()
