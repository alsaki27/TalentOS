"""Record selected Texas B-cohort county routes from official search evidence only."""
from __future__ import annotations

import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"

COUNTIES = {
    "175855": {
        "name": "COUNTY OF BOSQUE", "site": "https://www.bosquecounty.us/", "career": "",
        "evidence": ["https://www.bosquecounty.us/", "https://www.bosquecounty.us/bosquewebsite/wp-content/uploads/2024/06/2021-Audited-Financial-Statements.pdf", "https://www.bosquecounty.us/bosquewebsite/wp-content/uploads/2023/10/5-2023-18-Subdivision-Rules-Appl.pdf"],
        "career_review": "Official search-indexed County documents support Bosque County government identity on the candidate domain, but exact-domain searches found no countywide careers or vacancy route. No page was requested.",
        "authority": "Bosque County government identified in County-issued documents; no countywide careers board located.",
        "robots_url": "https://www.bosquecounty.us/robots.txt", "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/tx_county_bosque_county_robots_2026-11-05.txt",
        "crawl": "robots HTTP 200; CivicEngage general rules; 10-second Crawl-delay; exact-domain terms search did not locate reuse terms; no access authorization established",
        "terms": "not_located_official_domain_search_authorization_unestablished",
        "note": "First-party Bosque County documents on the County candidate domain identify County government, including adopted subdivision rules and County financial statements. Exact-domain career searches did not locate an employment route. robots.txt returned HTTP 200 with CivicEngage rules and a 10-second Crawl-delay; no page was requested. Exact-domain terms search did not locate a reuse policy and is not authorization.",
        "board_status": "no_career_route_found_search_only",
    },
    "135031": {
        "name": "COUNTY OF BOWIE", "site": "https://www.co.bowie.tx.us/", "career": "",
        "evidence": ["https://www.co.bowie.tx.us/", "https://www.co.bowie.tx.us/upload/page/2657/Application%20revised%2012-07-21.pdf", "https://www.co.bowie.tx.us/upload/page/2657/3-6-26%20Accounts%20Payable%20job.pdf"],
        "career_review": "Official County application and a March 2026 job-posting search result direct applicants to the website's Employment Opportunities tab, but the tab URL is unresolved. No current vacancy was verified and no County or careers destination page was requested.",
        "authority": "Bowie County government identified; application materials route to the County Employment Opportunities tab. Attribute CSCD, elected-office, and Tax Assessor-Collector roles to the named hiring unit.",
        "robots_url": "https://www.co.bowie.tx.us/robots.txt", "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/tx_county_bowie_county_robots_2026-11-05.txt",
        "crawl": "robots HTTP 200; CivicEngage general rules; 10-second Crawl-delay; exact-domain terms search did not locate reuse terms; no access authorization established",
        "terms": "not_located_official_domain_search_authorization_unestablished",
        "note": "First-party Bowie County application and employment notice identify the County site and direct applicants to its Employment Opportunities tab, but the tab URL was not resolved in official-domain search. The March 2026 notice is a route clue only, not evidence of a current vacancy. County robots.txt returned HTTP 200 with CivicEngage rules and a 10-second Crawl-delay. Exact-domain terms search did not locate a reuse policy; no access authorization is inferred. No County or careers page was requested.",
        "board_status": "career_tab_target_unresolved_search_only",
    },
    "113472": {
        "name": "COUNTY OF BRAZORIA", "site": "https://www.brazoriacountytx.gov/",
        "career": "https://www.brazoriacountytx.gov/departments/human-resources/jobs/job-opportunities",
        "evidence": ["https://www.brazoriacountytx.gov/", "https://www.brazoriacountytx.gov/departments/human-resources/jobs/job-opportunities", "https://www.brazoriacountytx.gov/home/showdocument?id=17274&t=638471345161339544"],
        "career_review": "Official search-indexed County HR Job Opportunities page identifies a separate Brazoria County Careers destination; do not request it or other County pages absent resolution of the explicit Terms of Service hold. No vacancy details retained.",
        "authority": "Brazoria County Human Resources job page identifies Brazoria County Careers; the external careers destination and posting-specific hiring parentage remain unresolved under the terms hold.",
        "robots_url": "https://www.brazoriacountytx.gov/robots.txt", "robots_status": "not_requested_terms_hold", "robots_snapshot": "",
        "crawl": "robots_not_requested_explicit_terms_hold; Terms of Service prohibit robots/spiders/scrapers/data mining and automated or manual monitoring, extraction, copying, or distribution of service data; no authorization established",
        "terms_url": "https://www.brazoriacountytx.gov/home/showdocument?id=17274&t=638471345161339544",
        "terms": "terms_prohibit_scraping_data_mining_and_manual_or_automated_data_extraction_copying; no_collection_authorization_established",
        "note": "Official search-indexed Brazoria County homepage and HR Job Opportunities route identify the County careers page. The official Terms of Service, updated 2022-08-31, expressly prohibit robot/spider/scraper/data-mining use and automated or manual processes to monitor, extract, copy, or distribute site data. Do not request robots.txt, homepage, HR page, external careers destination, job, or application pages unless the terms hold is resolved. No job details retained.",
        "board_status": "held_explicit_terms_prohibit_data_collection",
        "fetch_status": "no_page_or_robots_request_terms_hold",
        "board_vendor": "County HR career index; separate destination unidentified",
    },
    "209529": {
        "name": "COUNTY OF BRAZOS", "site": "https://brazoscountytx.gov/", "career": "https://brazoscountytx.gov/hr/",
        "evidence": ["https://brazoscountytx.gov/", "https://brazoscountytx.gov/hr/"],
        "career_review": "Official search-indexed Brazos County homepage and HR page identify County recruitment and an Apply for Jobs route. The exact application destination and any feed remain unresolved. No HR, career, job, or application page was requested.",
        "authority": "Brazos County Human Resources supports recruitment and hiring across County departments and elected offices; attribute each role to its named office or department.",
        "robots_url": "https://brazoscountytx.gov/robots.txt", "robots_status": "403",
        "robots_snapshot": "data/public-sector/source-snapshots/tx_county_brazos_county_current_robots_2026-11-05.txt",
        "crawl": "robots endpoint returned HTTP 403; no rules or permission inferred; exact-domain terms search did not locate reuse terms; access authorization unestablished",
        "terms": "not_located_official_domain_search_authorization_unestablished",
        "note": "The current Brazos County .gov homepage and HR page are official search-indexed routes. The HR page is a recruitment/hiring landing page with an Apply for Jobs action, but its destination was not resolved. The County robots URL returned HTTP 403; no rules or permission are inferred. Exact-domain terms search did not locate a content-reuse policy and is not authorization. No County or career page was requested.",
        "board_status": "discovery_only_application_destination_unresolved",
    },
}

SOURCES = [
    {"test_id": "PSJ-0235", "source_id": "tx_bosque_county_site_no_careers_route_found", "census_id": "175855", "url": "https://www.bosquecounty.us/", "source_type": "official_county_site_no_career_route_found", "employer": "Bosque County government; no career route identified", "vendor": "First-party county website; no board or feed identified", "coverage": "Official County documents on the candidate domain support the county site identity; exact-domain searches found no countywide job page. No vacancy source or feed tested.", "crawl": COUNTIES["175855"]["crawl"], "provenance": "First-party County documents support entity identity. No career page or content fetched; exact-domain search did not locate terms or a careers route."},
    {"test_id": "PSJ-0236", "source_id": "tx_bowie_county_employment_opportunities_tab_unresolved", "census_id": "135031", "url": "https://www.co.bowie.tx.us/", "source_type": "official_county_career_link_target_unresolved", "employer": "Bowie County government; attribute CSCD, elected-office, and Tax Assessor-Collector roles to the named hiring unit", "vendor": "First-party County site; Employment Opportunities tab target unresolved", "coverage": "Official County application and indexed job notice refer applicants to the Employment Opportunities tab; the target path is unresolved and posting freshness is not inferred.", "crawl": COUNTIES["135031"]["crawl"], "provenance": "Official County application and posting search results only. No County or careers page requested; exact-domain terms search did not locate applicable reuse terms or access authorization."},
    {"test_id": "PSJ-0237", "source_id": "tx_brazoria_county_hr_job_opportunities_terms_hold", "census_id": "113472", "url": "https://www.brazoriacountytx.gov/departments/human-resources/jobs/job-opportunities", "source_type": "official_county_career_page_terms_hold", "employer": "Brazoria County government; role-level hiring parentage is unreviewed", "vendor": "County HR page links to a County Careers destination; vendor and feed not assessed", "coverage": "Official search-indexed HR Job Opportunities page; terms prohibit automated/manual data extraction and copying. No page or robots request made.", "crawl": COUNTIES["113472"]["crawl"], "provenance": "Official County search-index evidence and official Terms of Service result. Explicit content-collection hold; do not request robots or any site content while unresolved.", "fetch_result": "no_page_or_robots_request_terms_hold", "board_verification_status": "held_explicit_terms_prohibit_data_collection"},
    {"test_id": "PSJ-0238", "source_id": "tx_brazos_county_hr_careers_route", "census_id": "209529", "url": "https://brazoscountytx.gov/hr/", "source_type": "official_county_hr_career_landing_page", "employer": "Brazos County government; attribute each role by named County department or elected office", "vendor": "First-party County HR/Careers landing page; application destination unresolved", "coverage": "Official search-indexed HR page supports recruitment/hiring and an Apply for Jobs action. Application target, feed, identifiers, and vacancy status were not assessed.", "crawl": COUNTIES["209529"]["crawl"], "provenance": "Official search-indexed homepage and HR page only. robots endpoint returned 403, so no rules are inferred; terms search is non-exhaustive and does not authorize access. No page requested."},
]

BORDEN = {
    "name": "COUNTY OF BORDEN", "site": "https://www.co.borden.tx.us/",
    "evidence": "https://www.co.borden.tx.us/; https://www.co.borden.tx.us/page/Agendas; https://www.co.borden.tx.us/page/Calendar.publicnotices",
    "career_review": "The first-party County homepage identifies Borden County and its Commissioners Court and exposes a Job Openings link, but its destination URL was not resolved from search-only review. Search-indexed County-hosted postings are separate Sheriff and Precinct 3 hiring leads; current vacancy status is unresolved.",
    "authority": "Borden County Sheriff and Precinct 3 Commissioner are separate hiring authorities; attribute roles per notice.",
    "crawl": "robots_http_404_html_response_no_rules_inferred; terms_unreviewed",
    "note": "Independent official search results and the .tx.us County site identify Borden County, its County Judge and four commissioners, courthouse address, 2026 agendas/notices, and Job Openings link. Search-indexed County PDFs include Sheriff Deputy and Precinct 3 job-description leads; status and current applicability remain unresolved. Exact Job Openings route was not resolved. robots.txt returned HTTP 404 HTML; no rules or permission inferred. Terms not reviewed; no page, notice, PDF, or feed was directly fetched.",
}


def read(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        return list(reader.fieldnames or []), list(reader)


def write(path, fields, rows):
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    tmp.replace(path)


def main():
    path = DATA / "public_employer_discovery_queue_2026.csv"
    fields, rows = read(path)
    for census_id, county in COUNTIES.items():
        matches = [r for r in rows if r["census_unit_id"].strip() == census_id]
        if len(matches) != 1:
            raise ValueError(f"Expected one Census row for {county['name']}; found {len(matches)}")
        matches[0].update({
            "official_homepage_candidate": county["site"], "homepage_candidate_status": "first_party_county_government_site_confirmed",
            "employer_status": "county_government_identified", "hiring_authority_status": county["authority"],
            "official_careers_url": county["career"], "career_url_status": county["career_review"],
            "board_vendor": county.get("board_vendor", "first_party_county_site_search_only"), "board_tenant": "",
            "board_status": county["board_status"], "crawl_rules_status": county["crawl"], "terms_status": county["terms"],
            "fetch_status": county.get("fetch_status", "no_county_or_career_page_requested"),
            "payload_evidence_status": "no_job_payload_observed", "schedule_viability_status": "not_assessed_no_feed_test",
            "discovery_note": county["note"],
        })
    borden = next(r for r in rows if r["census_unit_id"].strip() == "175854")
    borden.update({
        "official_homepage_candidate": BORDEN["site"], "homepage_candidate_status": "first_party_county_government_site_confirmed",
        "employer_status": "county_government_identified", "hiring_authority_status": BORDEN["authority"],
        "official_careers_url": "", "career_url_status": BORDEN["career_review"], "board_vendor": "",
        "board_tenant": "", "board_status": "discovery_only_no_county_job_feed_tested",
        "crawl_rules_status": BORDEN["crawl"], "terms_status": "not_reviewed",
        "fetch_status": "not_attempted_for_job_data", "payload_evidence_status": "no_job_feed_payload_observed",
        "schedule_viability_status": "not_assessed_no_feed_test", "discovery_note": BORDEN["note"],
    })
    write(path, fields, rows)

    path = DATA / "public_employer_site_verification_ledger.csv"
    fields, rows = read(path)
    by_id = {r["census_unit_id"].strip(): r for r in rows}
    for census_id, county in COUNTIES.items():
        row = {k: "" for k in fields}
        row.update({
            "verification_id": f"TX-COUNTY-BCOHORT-{census_id}", "census_unit_id": census_id, "state": "TX",
            "entity_name_as_listed": county["name"], "homepage_url": county["site"],
            "homepage_evidence_urls": "; ".join(county["evidence"]),
            "homepage_verification_status": "first_party_county_government_site_confirmed", "employer_status": "county_government_identified",
            "hiring_authority_status": county["authority"], "official_careers_url": county["career"],
            "career_reviewed_page_urls": county["career"], "career_verification_status": county["career_review"],
            "board_vendor": county.get("board_vendor", "first_party_county_site_search_only"), "board_status": county["board_status"],
            "robots_url": county["robots_url"], "robots_http_status": county["robots_status"],
            "robots_snapshot": county["robots_snapshot"], "crawl_rules_status": county["crawl"],
            "terms_url": county.get("terms_url", ""), "terms_status": county["terms"],
            "fetch_status": county.get("fetch_status", "no_county_or_career_page_requested"),
            "payload_evidence_status": "no_job_payload_observed", "schedule_viability_status": "not_assessed_no_feed_test",
            "verified_on_utc_date": DATE, "evidence_note": county["note"],
        })
        by_id[census_id] = row
    borden_row = {k: "" for k in fields}
    borden_row.update({
        "verification_id": "TX-COUNTY-REPAIRED-175854", "census_unit_id": "175854", "state": "TX",
        "entity_name_as_listed": BORDEN["name"], "homepage_url": BORDEN["site"],
        "homepage_evidence_urls": BORDEN["evidence"],
        "homepage_verification_status": "first_party_county_government_site_confirmed", "employer_status": "county_government_identified",
        "hiring_authority_status": BORDEN["authority"], "official_careers_url": "", "career_reviewed_page_urls": "",
        "career_verification_status": BORDEN["career_review"], "board_vendor": "", "board_tenant": "",
        "board_status": "discovery_only_no_county_job_feed_tested", "robots_url": "https://www.co.borden.tx.us/robots.txt",
        "robots_http_status": "404", "robots_snapshot": "data/public-sector/source-snapshots/tx_county_borden_robots_2026-11-05.txt",
        "crawl_rules_status": BORDEN["crawl"], "terms_url": "", "terms_status": "not_reviewed",
        "fetch_status": "not_attempted_for_job_data", "payload_evidence_status": "no_job_feed_payload_observed",
        "schedule_viability_status": "not_assessed_no_feed_test", "verified_on_utc_date": DATE, "evidence_note": BORDEN["note"],
    })
    by_id["175854"] = borden_row
    write(path, fields, list(by_id.values()))

    path = DATA / "public_sector_source_registry.csv"
    fields, rows = read(path)
    by_id = {r["source_id"]: r for r in rows}
    for entry in SOURCES:
        county = COUNTIES[entry["census_id"]]
        row = {k: "" for k in fields}
        row.update({
            "source_id": entry["source_id"], "scope": "texas_county_government_jobs",
            "source_type": entry["source_type"], "official_source_url": entry["url"],
            "source_vintage": "Official search-index evidence reviewed 2026-11-05; destination not fetched",
            "source_key_or_identifier": f"census-gul-2026:general_purpose_government:{entry['census_id']}",
            "coverage_and_use": entry["coverage"], "official_employer": entry["employer"],
            "official_career_url": county["career"], "vendor_or_tenant": entry["vendor"],
            "fetch_status": entry.get("fetch_result", "not_fetched"),
            "parse_status": "search_index_only_no_page_or_feed_parse", "payload_evidence_status": "no_job_payload_requested_or_retained",
            "crawl_rules_status": entry["crawl"], "schedule_viability_status": "not_assessed_no_feed_test",
            "board_verification_status": entry.get("board_verification_status", "discovery_only_not_tested"),
            "provenance_or_caveat": entry["provenance"],
        })
        by_id[entry["source_id"]] = row
    write(path, fields, list(by_id.values()))

    path = DATA / "public_sector_board_test_ledger.csv"
    fields, rows = read(path)
    by_id = {r["test_id"]: r for r in rows}
    for entry in SOURCES:
        county = COUNTIES[entry["census_id"]]
        row = {k: "" for k in fields}
        row.update({
            "test_id": entry["test_id"], "test_date": DATE, "source_id": entry["source_id"],
            "official_employer": entry["employer"], "official_career_url": county["career"],
            "board_source_or_api_url": entry["url"], "vendor": entry["vendor"],
            "fetch_method": "official search-index review and robots.txt only where not prohibited; no destination page requested",
            "fetch_result": entry.get("fetch_result", "not_fetched"), "parse_result": "not_fetched_no_parse",
            "job_payload_evidence": "no job payload requested or retained", "crawl_rules_and_terms_review": entry["crawl"],
            "schedule_viability": "not_tested", "board_verification_status": entry.get("board_verification_status", "discovery_only_not_tested"),
            "limits_or_next_action": "Resolve terms and any permission requirement before requesting a career or job page; resolve hiring parentage and vacancy freshness. No job content was fetched or retained.",
        })
        by_id[entry["test_id"]] = row
    write(path, fields, list(by_id.values()))
    print("Recorded Texas B-county cohort: " + ", ".join(v["name"].replace("COUNTY OF ", "") for v in COUNTIES.values()) + "; collection holds preserved.")


if __name__ == "__main__":
    main()
