"""Record a search-led Texas county cohort; do not fetch career or job pages."""
from __future__ import annotations

import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
QUEUE = DATA / "public_employer_discovery_queue_2026.csv"
SITES = DATA / "public_employer_site_verification_ledger.csv"
SOURCES = DATA / "public_sector_source_registry.csv"
TESTS = DATA / "public_sector_board_test_ledger.csv"
DATE = "2026-11-05"

COUNTIES = {
    "175849": {
        "name": "COUNTY OF ARCHER",
        "site": "https://www.co.archer.tx.us/",
        "evidence": ["https://www.co.archer.tx.us/", "https://www.co.archer.tx.us/page/archer.Jobs.Openings"],
        "career": "https://www.co.archer.tx.us/page/archer.Jobs.Openings",
        "career_pages": ["https://www.co.archer.tx.us/page/archer.Jobs.Openings"],
        "career_review": "Official search-indexed county Jobs page exposes a Job Openings section and an employment application. Current vacancy status and any structured feed are not verified; no page was requested.",
        "authority": "Archer County government; specific office hiring authority per opening remains unreviewed.",
        "robots_url": "https://www.co.archer.tx.us/robots.txt", "robots_status": "404",
        "robots_snapshot": "data/public-sector/source-snapshots/tx_county_archer_county_robots_2026-11-05.txt",
        "crawl": "robots_http_404_html_response_no_rules_inferred; official-domain terms search located no applicable policy; authorization not established",
        "note": "Official search-indexed Archer County website and Job Openings page identify county government and an employment application. The Census candidate URL was HTTP and is normalized to the current HTTPS county site. robots.txt returned a short HTTP 404 HTML body; no rules or permission are inferred. Terms were not located in exact-domain search. No county, career, job, or application page was requested.",
        "terms_status": "not_located_official_domain_search_authorization_unestablished",
    },
    "175850": {
        "name": "COUNTY OF ARMSTRONG",
        "site": "https://www.co.armstrong.tx.us/",
        "evidence": ["https://www.co.armstrong.tx.us/", "https://www.co.armstrong.tx.us/upload/page/5355/docs/Armstrong%20County%20Job%20Application%20%20blank.pdf"],
        "career": "",
        "career_pages": [],
        "career_review": "Official search-indexed county site and Human Resources application form were found, but no countywide careers or vacancy route was established. A separate Elections Administrator job-description document is not treated as proof of an active vacancy. No page or job content was requested.",
        "authority": "Armstrong County government; HR application is a general form, not a board; posting-specific authority unresolved.",
        "robots_url": "https://www.co.armstrong.tx.us/robots.txt", "robots_status": "404",
        "robots_snapshot": "data/public-sector/source-snapshots/tx_county_armstrong_county_robots_2026-11-05.txt",
        "crawl": "robots_http_404_html_response_no_rules_inferred; official-domain terms search located no applicable policy; authorization not established",
        "note": "Official search-indexed site identifies Armstrong County, Texas, and surfaces a County Human Resources application form. No countywide careers route or active vacancy was confirmed; a job-description PDF is not treated as a live opening. robots.txt returned a short HTTP 404 HTML body; no rules or permission are inferred. Terms were not located in exact-domain search. No county or employment page was requested.",
        "terms_status": "not_located_official_domain_search_authorization_unestablished",
    },
    "183769": {
        "name": "COUNTY OF AUSTIN",
        "site": "https://www.austincounty.com/",
        "evidence": ["https://www.austincounty.com/", "https://www.austincounty.com/page/austin.Jobs.Openings"],
        "career": "https://www.austincounty.com/page/austin.Jobs.Openings",
        "career_pages": ["https://www.austincounty.com/page/austin.Jobs.Openings", "https://austincountyso.org/employment-opportunities/"],
        "career_review": "Official search-indexed County Jobs page and Sheriff's Office employment route were found. Countywide and Sheriff's Office roles are distinct hiring units; current vacancy freshness and feed availability are unverified. No page or job data was requested.",
        "authority": "Austin County government; Sheriff’s Office hiring is a distinct unit; attribute each role to its named office.",
        "robots_url": "https://www.austincounty.com/robots.txt", "robots_status": "404",
        "robots_snapshot": "data/public-sector/source-snapshots/tx_county_austin_county_robots_2026-11-05.txt",
        "crawl": "robots_http_404_html_response_no_rules_inferred; privacy/link policies surfaced but no reuse authorization; access not established",
        "note": "Official search-indexed Austin County site and Employment Opportunities page identify county roles, County Library and JP Court openings, and separate Sheriff’s Office opportunities. County and Sheriff hiring processes should remain separate. robots.txt returned a short HTTP 404 HTML body; no rules or permission are inferred. Official search surfaced privacy/link policies but no reuse grant. No county, employment, job, or application page was requested.",
        "terms_status": "privacy_and_link_policy_not_reuse_authorization; access_permission_unestablished",
    },
    "194941": {
        "name": "COUNTY OF BASTROP",
        "site": "https://www.bastropcounty.gov/",
        "evidence": ["https://www.bastropcounty.gov/", "https://www.bastropcounty.gov/page/hr.jobs", "https://www.bastropcounty.gov/page/co.privacy_policy"],
        "career": "https://www.bastropcounty.gov/page/hr.jobs",
        "career_pages": ["https://www.bastropcounty.gov/page/hr.jobs"],
        "career_review": "Official search-indexed County Job Opportunities page includes county postings and a separate External Job Opportunities section explicitly identified as non-county employment. Keep those employers separate; vacancy freshness is not verified. No page or posting data was requested.",
        "authority": "Bastrop County HR for county postings; the page explicitly distinguishes external/non-county employers, which must not be attributed to the County.",
        "robots_url": "https://www.bastropcounty.gov/robots.txt", "robots_status": "404",
        "robots_snapshot": "data/public-sector/source-snapshots/tx_county_bastrop_county_current_robots_2026-11-05.txt",
        "crawl": "robots_http_404_html_response_no_rules_inferred; 2017 terms/usage privacy policy is not reuse permission; access permission unestablished",
        "note": "Official search-indexed Bastrop County HR/Job Opportunities route distinguishes postings for county employment from a separate External Job Opportunities section described as not being Bastrop County employment. Do not merge those employers. The official terms/usage privacy policy is dated 2017 and addresses personal information but grants no content-reuse permission. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. No County or career page was requested.",
        "terms_url": "https://www.bastropcounty.gov/page/co.privacy_policy",
        "terms_status": "privacy_policy_not_reuse_authorization; access_permission_unestablished",
    },
    "194112": {
        "name": "COUNTY OF ANDERSON",
        "site": "https://www.andersoncountytx.gov/",
        "evidence": ["https://www.andersoncountytx.gov/"],
        "career": "",
        "career_pages": [],
        "career_review": "Official search-indexed Anderson County homepage labels a Job Openings link, but the link target is unresolved. No career destination or job content was requested.",
        "authority": "Anderson County government; specific hiring authority and route remain unresolved.",
        "robots_url": "https://www.andersoncountytx.gov/robots.txt",
        "robots_status": "404",
        "robots_snapshot": "data/public-sector/source-snapshots/tx_county_anderson_county_robots_2026-11-05.txt",
        "crawl": "robots_http_404_html_response_no_rules_inferred; official-domain terms search located no applicable policy; access authorization not established",
        "note": "Official search-indexed county homepage identifies Anderson County, Texas, provides the Palestine courthouse address, and exposes a Job Openings link. The Census candidate domain was stale; this current .gov domain is retained. robots.txt returned HTTP 404 with an HTML body, so no rules or permission are inferred. Exact Job Openings target, terms, and hiring route remain unresolved. No county page, career page, job listing, application, or feed was requested.",
        "terms_status": "not_located_official_domain_search_authorization_unestablished",
    },
    "113467": {
        "name": "COUNTY OF ANDREWS",
        "site": "https://www.co.andrews.tx.us/",
        "evidence": ["https://www.co.andrews.tx.us/", "https://www.co.andrews.tx.us/Jobs.aspx"],
        "career": "https://www.co.andrews.tx.us/Jobs.aspx",
        "career_pages": ["https://www.co.andrews.tx.us/Jobs.aspx"],
        "career_review": "Official search-indexed county Jobs page identifies a Government Jobs tab and a Sheriff's Office and Jail Openings section. Individual hiring authority, current vacancy status, and feed availability are unverified; no page was requested.",
        "authority": "Andrews County government; elected officials and department heads determine individual hiring, including Sheriff/Jail roles.",
        "robots_url": "https://www.co.andrews.tx.us/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/tx_county_andrews_county_robots_2026-11-05.txt",
        "crawl": "robots_http_200_jobs_path_not_disallowed_crawl_delay_10_seconds; terms_not_located_in_official_domain_search; automated authorization not established",
        "note": "Official search-indexed county site identifies Andrews County, Texas, and its Jobs page. The indexed route describes a Government Jobs tab and a distinct Sheriff's Office and Jail Openings section. robots.txt is parseable; the Jobs path is not disallowed and the wildcard group specifies a 10-second crawl delay. The rules do not establish reuse permission. No county page, job listing, application, or feed was requested.",
        "terms_status": "not_located_official_domain_search_authorization_unestablished",
    },
    "205430": {
        "name": "COUNTY OF ANGELINA",
        "site": "https://www.angelinacounty.gov/",
        "evidence": ["https://www.angelinacounty.gov/", "https://www.angelinacounty.gov/hr/", "https://www.angelinacounty.gov/employment/"],
        "career": "https://www.angelinacounty.gov/employment/",
        "career_pages": ["https://www.angelinacounty.gov/hr/", "https://www.angelinacounty.gov/employment/"],
        "career_review": "Official search-indexed County HR and Employment Opportunities routes are identified. The indexed employment page includes mixed county-office/department leads with inconsistent or expired deadlines; no individual vacancy is confirmed current. No page or job record was requested or retained.",
        "authority": "Angelina County Human Resources for countywide support; hiring authority varies by elected office/department, including juvenile services, Sheriff, and District Attorney roles.",
        "robots_url": "https://www.angelinacounty.gov/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/tx_county_angelina_county_robots_2026-11-05.txt",
        "crawl": "robots_http_200_employment_path_not_disallowed; wp-admin_and_wpforms_uploads_disallowed; no_general_crawl_delay; terms_not_located_official_domain_search; automated authorization not established",
        "note": "Official search-indexed pages identify Angelina County, its Human Resources department, and an Employment Opportunities route. Results show mixed hiring units and at least one expired deadline, so no posting is treated as a current vacancy. robots.txt is parseable; the employment path is not disallowed, while wp-admin and a wpforms upload path are disallowed. No general crawl delay is specified. No county, career, job, application, or feed page was requested.",
        "terms_status": "not_located_official_domain_search_authorization_unestablished",
    },
}

SOURCES_TO_RECORD = [
    {
        "test_id": "PSJ-0227", "source_id": "tx_archer_county_job_openings_route",
        "url": "https://www.co.archer.tx.us/page/archer.Jobs.Openings", "career": "https://www.co.archer.tx.us/page/archer.Jobs.Openings",
        "employer": "Archer County government; hiring unit per posting is unresolved",
        "vendor": "First-party county site; application route visible in search index; no feed assessed",
        "coverage": "Official search-indexed Job Openings page and employment application route. Current vacancy status and stable identifiers are unverified.",
        "crawl": COUNTIES["175849"]["crawl"],
        "provenance": "Exact official-domain search did not locate applicable content-reuse terms; this search was not exhaustive and is not access authorization.",
    },
    {
        "test_id": "PSJ-0228", "source_id": "tx_armstrong_county_hr_application_lead",
        "url": "https://www.co.armstrong.tx.us/upload/page/5355/docs/Armstrong%20County%20Job%20Application%20%20blank.pdf", "career": "",
        "employer": "Armstrong County government; no countywide vacancy board established",
        "vendor": "County-hosted blank application document; no feed assessed",
        "coverage": "General County HR application form is an employment lead, not a current vacancy or career board. A separate job-description document is not proof of an active opening.",
        "crawl": COUNTIES["175850"]["crawl"],
        "source_type": "official_employment_application_document_lead",
        "provenance": "Exact official-domain search did not locate applicable content-reuse terms; this search was not exhaustive and is not access authorization.",
    },
    {
        "test_id": "PSJ-0229", "source_id": "tx_austin_county_jobs_route",
        "url": "https://www.austincounty.com/page/austin.Jobs.Openings", "career": "https://www.austincounty.com/page/austin.Jobs.Openings",
        "employer": "Austin County government; Sheriff's Office is a distinct hiring unit",
        "vendor": "First-party county site; no feed assessed",
        "coverage": "Official search-indexed County Job Openings page; Sheriff's Office employment route is separate. Posting freshness and stable identifiers are unverified.",
        "crawl": COUNTIES["183769"]["crawl"],
        "provenance": "Search surfaced County privacy/link policies but no content-reuse grant; policies and available robots status do not establish access authorization.",
    },
    {
        "test_id": "PSJ-0230", "source_id": "tx_bastrop_county_job_opportunities",
        "url": "https://www.bastropcounty.gov/page/hr.jobs", "career": "https://www.bastropcounty.gov/page/hr.jobs",
        "employer": "Bastrop County government; separately labeled external employers are not County jobs",
        "vendor": "First-party county HR site; no feed assessed",
        "coverage": "Official search-indexed HR page separates County Job Opportunities from External Job Opportunities explicitly not for employment by Bastrop County. No external employer postings are attributed to the County.",
        "crawl": COUNTIES["194941"]["crawl"],
        "provenance": "The official 2017 terms/usage privacy page concerns personal-data collection and does not grant website-content reuse. Search is not exhaustive; authorization remains unestablished.",
    },
    {
        "test_id": "PSJ-0231", "source_id": "tx_austin_county_sheriff_employment_route",
        "url": "https://austincountyso.org/employment-opportunities/", "career": "https://austincountyso.org/employment-opportunities/",
        "employer": "Austin County Sheriff's Office; separate county law-enforcement hiring unit",
        "vendor": "Sheriff's Office domain; platform and feed not assessed",
        "coverage": "Official search-indexed Sheriff's Office Employment Opportunities path. Current vacancy status, terms, robots policy, and hiring application flow remain unverified; no page or job content requested.",
        "crawl": "robots_and_terms_not_reviewed_for_sheriff_domain; no page request made",
        "source_type": "official_sheriff_department_career_route_lead",
        "provenance": "The County's official search-indexed Jobs route refers applicants to the Sheriff's Office; the Sheriff's site search surfaced no terms or robots evidence. No page was requested, so automated access authorization is not established.",
    },
    {
        "test_id": "PSJ-0223", "source_id": "tx_anderson_county_homepage_job_openings_clue",
        "url": "https://www.andersoncountytx.gov/", "career": "",
        "employer": "Anderson County government; hiring unit unresolved",
        "vendor": "First-party county site; platform and feed not evaluated",
        "coverage": "Official search-indexed county homepage includes a Job Openings link, but its destination is unresolved. No job listings retained.",
        "crawl": COUNTIES["194112"]["crawl"],
    },
    {
        "test_id": "PSJ-0224", "source_id": "tx_andrews_county_jobs_route",
        "url": "https://www.co.andrews.tx.us/Jobs.aspx", "career": "https://www.co.andrews.tx.us/Jobs.aspx",
        "employer": "Andrews County government; Sheriff/Jail roles are separately identified hiring units",
        "vendor": "First-party county site; Government Jobs tab reported in search index; no feed assessed",
        "coverage": "Official search-indexed Jobs page exposes Government Jobs and Sheriff's Office and Jail Openings sections. Vacancy freshness and stable identifiers are unverified.",
        "crawl": COUNTIES["113467"]["crawl"],
    },
    {
        "test_id": "PSJ-0225", "source_id": "tx_angelina_county_employment_opportunities",
        "url": "https://www.angelinacounty.gov/employment/", "career": "https://www.angelinacounty.gov/employment/",
        "employer": "Angelina County government; office/department hiring authority varies by posting",
        "vendor": "First-party county site; platform and feed not evaluated",
        "coverage": "Official search-indexed Employment Opportunities and HR routes were observed. Mixed office postings include stale or inconsistent dates; no vacancy is confirmed current and no job content was retained.",
        "crawl": COUNTIES["205430"]["crawl"],
    },
]

ARANSAS_HOLD = {
    "census_id": "209527",
    "homepage": "https://www.aransascountytx.gov/main/",
    "terms_url": "https://www.aransascountytx.gov/main/tou.php",
    "note": "Aransas County's official Terms of Use page (last updated 2009-07-21) expressly covers aransascountytx.gov and aransascounty.org. It prohibits reproduction/data extraction/data mining/commercial exploitation and use of robots, spiders, automatic devices, or manual processes to monitor or copy pages/content without prior written permission from an authorized County officer. Do not request robots.txt, homepage, career, job, or application pages absent written permission. No job content retained.",
}


def read_csv(path: Path) -> tuple[list[str], list[dict[str, str]]]:
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        return list(reader.fieldnames or []), list(reader)


def write_csv(path: Path, fields: list[str], rows: list[dict[str, str]]) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    tmp.replace(path)


def main() -> None:
    # Update official-site verification ledger and active Census queue.
    fields, rows = read_csv(SITES)
    by_id = {row["census_unit_id"].strip(): row for row in rows}
    for index, (census_id, county) in enumerate(COUNTIES.items(), start=1):
        row = {key: "" for key in fields}
        row.update({
            "verification_id": f"TX-COUNTY-COHORT-{index:03d}", "census_unit_id": census_id,
            "state": "TX", "entity_name_as_listed": county["name"], "homepage_url": county["site"],
            "homepage_evidence_urls": "; ".join(county["evidence"]),
            "homepage_verification_status": "first_party_county_government_site_confirmed",
            "employer_status": "county_government_identified", "hiring_authority_status": county["authority"],
            "official_careers_url": county["career"], "career_reviewed_page_urls": "; ".join(county["career_pages"]),
            "career_verification_status": county["career_review"], "board_vendor": "", "board_tenant": "",
            "board_status": "search_index_discovery_only_no_feed_tested", "robots_url": county["robots_url"],
            "robots_http_status": county["robots_status"], "robots_snapshot": county["robots_snapshot"],
            "crawl_rules_status": county["crawl"], "terms_url": county.get("terms_url", ""), "terms_status": county["terms_status"],
            "fetch_status": "no_county_or_career_page_requested", "payload_evidence_status": "no_job_payload_observed",
            "schedule_viability_status": "not_assessed_no_feed_test", "verified_on_utc_date": DATE,
            "evidence_note": county["note"],
        })
        by_id[census_id] = row
    write_csv(SITES, fields, list(by_id.values()))

    fields, rows = read_csv(QUEUE)
    for census_id, county in COUNTIES.items():
        matches = [row for row in rows if row["census_unit_id"].strip() == census_id]
        if len(matches) != 1:
            raise ValueError(f"Expected one Census queue record for {county['name']}; found {len(matches)}")
        row = matches[0]
        row["official_homepage_candidate"] = county["site"]
        row["homepage_candidate_status"] = "first_party_county_government_site_confirmed"
        row["employer_status"] = "county_government_identified"
        row["hiring_authority_status"] = county["authority"]
        row["official_careers_url"] = county["career"]
        row["career_url_status"] = county["career_review"]
        row["board_vendor"] = ""
        row["board_tenant"] = ""
        row["board_status"] = "search_index_discovery_only_no_feed_tested"
        row["crawl_rules_status"] = county["crawl"]
        row["terms_status"] = county["terms_status"]
        row["fetch_status"] = "no_county_or_career_page_requested"
        row["payload_evidence_status"] = "no_job_payload_observed"
        row["schedule_viability_status"] = "not_assessed_no_feed_test"
        row["discovery_note"] = county["note"]
    write_csv(QUEUE, fields, rows)

    aransas_rows = [row for row in rows if row["census_unit_id"].strip() == ARANSAS_HOLD["census_id"]]
    if len(aransas_rows) != 1:
        raise ValueError(f"Expected one Aransas County Census queue record; found {len(aransas_rows)}")
    aransas = aransas_rows[0]
    aransas["official_homepage_candidate"] = ARANSAS_HOLD["homepage"]
    aransas["homepage_candidate_status"] = "official_terms_confirms_domain_candidate_homepage_not_fetched"
    aransas["employer_status"] = "county_government_identified_in_official_terms"
    aransas["hiring_authority_status"] = "not_reviewed_terms_hold_before_career_route_discovery"
    aransas["official_careers_url"] = ""
    aransas["career_url_status"] = "not_reviewed_explicit_automated_access_and_content_reuse_hold"
    aransas["board_status"] = "permission_required_before_any_automated_or_manual_content_collection"
    aransas["crawl_rules_status"] = "robots_not_requested_explicit_terms_hold"
    aransas["terms_status"] = "written_permission_required_for_data_extraction_data_mining_robots_or_page_monitoring"
    aransas["fetch_status"] = "no_homepage_career_or_job_request_terms_hold"
    aransas["payload_evidence_status"] = "no_job_payload_observed"
    aransas["schedule_viability_status"] = "not_assessed_permission_hold"
    aransas["discovery_note"] = ARANSAS_HOLD["note"]
    write_csv(QUEUE, fields, rows)

    fields, rows = read_csv(SITES)
    site_by_id = {row["census_unit_id"].strip(): row for row in rows}
    site_by_id[ARANSAS_HOLD["census_id"]] = {
        key: "" for key in fields
    } | {
        "verification_id": "TX-COUNTY-ARANSAS-HOLD-001", "census_unit_id": ARANSAS_HOLD["census_id"],
        "state": "TX", "entity_name_as_listed": "COUNTY OF ARANSAS", "homepage_url": ARANSAS_HOLD["homepage"],
        "homepage_evidence_urls": ARANSAS_HOLD["terms_url"],
        "homepage_verification_status": "permission_hold_official_site_policy_identity_only_homepage_not_fetched",
        "employer_status": "county_government_identified_in_official_terms",
        "hiring_authority_status": "not_reviewed_permission_hold",
        "official_careers_url": "", "career_reviewed_page_urls": "",
        "career_verification_status": "career_route_not_reviewed;_terms_prohibit_crawling_or_content_collection_without_written_permission",
        "board_vendor": "", "board_tenant": "", "board_status": "permission_required_before_any_content_collection",
        "robots_url": "", "robots_http_status": "not_requested_terms_hold", "robots_snapshot": "",
        "crawl_rules_status": "robots_not_requested_explicit_terms_hold",
        "terms_url": ARANSAS_HOLD["terms_url"],
        "terms_status": "written_permission_required_for_data_extraction_data_mining_robots_or_page_monitoring",
        "fetch_status": "no_homepage_career_or_job_request_terms_hold",
        "payload_evidence_status": "no_job_payload_observed", "schedule_viability_status": "not_assessed_permission_hold",
        "verified_on_utc_date": DATE, "evidence_note": ARANSAS_HOLD["note"],
    }
    write_csv(SITES, fields, list(site_by_id.values()))

    fields, rows = read_csv(SOURCES)
    source_by_id = {row["source_id"]: row for row in rows}
    for entry in SOURCES_TO_RECORD:
        row = {key: "" for key in fields}
        row.update({
            "source_id": entry["source_id"], "scope": "texas_county_jobs",
            "source_type": entry.get("source_type", "official_career_route_discovery_lead"), "official_source_url": entry["url"],
            "source_vintage": "Official search-index review 2026-11-05; robots reviewed; no destination page fetched",
            "source_key_or_identifier": "not observed; no board payload requested",
            "coverage_and_use": entry["coverage"], "official_employer": entry["employer"],
            "official_career_url": entry["career"], "final_url": "", "vendor_or_tenant": entry["vendor"],
            "fetch_status": "not_fetched", "parse_status": "search_index_only_no_page_or_feed_parse",
            "payload_evidence_status": "no_job_payload_requested_or_retained",
            "crawl_rules_status": entry["crawl"], "schedule_viability_status": "not_assessed_no_feed_test",
            "board_verification_status": "discovery_only_not_tested",
            "provenance_or_caveat": entry.get("provenance", "Official first-party search-index result only. Exact official-domain terms search did not locate applicable content-reuse terms; this is not authorization. No destination, career, job, or application page was requested. Confirm terms and access permission before any page request; confirm hiring parentage and current vacancy status per role."),
        })
        source_by_id[entry["source_id"]] = row
    source_by_id["tx_aransas_county_website_terms_permission_hold"] = {
        key: "" for key in fields
    } | {
        "source_id": "tx_aransas_county_website_terms_permission_hold", "scope": "texas_county_website_access",
        "source_type": "official_site_terms_permission_hold", "official_source_url": ARANSAS_HOLD["terms_url"],
        "source_vintage": "Official terms page indexed 2026-11-05; no site page or robots request made",
        "source_key_or_identifier": "not_applicable_access_policy_hold", "coverage_and_use": ARANSAS_HOLD["note"],
        "official_employer": "Aransas County, Texas, as identified by its official site terms",
        "official_career_url": "", "final_url": "", "vendor_or_tenant": "",
        "fetch_status": "no_robots_homepage_career_or_job_request_terms_hold",
        "parse_status": "official_terms_search_result_only", "payload_evidence_status": "no_job_payload_observed",
        "crawl_rules_status": "robots_not_requested_explicit_terms_hold",
        "schedule_viability_status": "not_assessed_permission_hold",
        "board_verification_status": "held_pending_written_permission",
        "provenance_or_caveat": "Do not request any County-hosted page or robots resource for content collection without written permission. The terms page itself is preserved as policy evidence; no postings or career URLs were retained.",
    }
    write_csv(SOURCES, fields, list(source_by_id.values()))

    fields, rows = read_csv(TESTS)
    test_by_id = {row["test_id"]: row for row in rows}
    for entry in SOURCES_TO_RECORD:
        row = {key: "" for key in fields}
        row.update({
            "test_id": entry["test_id"], "test_date": DATE, "source_id": entry["source_id"],
            "official_employer": entry["employer"], "official_career_url": entry["career"],
            "board_source_or_api_url": entry["url"], "final_url": "", "vendor": entry["vendor"], "tenant": "",
            "fetch_method": "official search-index review and robots.txt only; no destination page requested",
            "fetch_result": "not_fetched", "parse_result": "not_fetched_no_parse",
            "job_payload_evidence": "no job payload requested or retained",
            "crawl_rules_and_terms_review": entry["crawl"], "schedule_viability": "not_tested",
            "board_verification_status": "discovery_only_not_tested",
            "limits_or_next_action": "Resolve terms and any permission requirement before requesting a career or job page; verify hiring parentage and vacancy freshness. No job content was fetched or retained.",
        })
        test_by_id[entry["test_id"]] = row
    test_by_id["PSJ-0226"] = {
        key: "" for key in fields
    } | {
        "test_id": "PSJ-0226", "test_date": DATE,
        "source_id": "tx_aransas_county_website_terms_permission_hold",
        "official_employer": "Aransas County, Texas, as identified by its official site terms",
        "official_career_url": "", "board_source_or_api_url": ARANSAS_HOLD["terms_url"], "final_url": "",
        "vendor": "", "tenant": "", "fetch_method": "official terms search-result review only; no robots or site page request",
        "fetch_result": "no_robots_or_content_request_terms_hold", "parse_result": "not_applicable_policy_review_only",
        "job_payload_evidence": "no job payload observed",
        "crawl_rules_and_terms_review": ARANSAS_HOLD["note"],
        "schedule_viability": "not_assessed_permission_hold", "board_verification_status": "held_pending_written_permission",
        "limits_or_next_action": "Do not request robots.txt, homepage, career, job, or application pages absent prior written permission from an authorized County officer.",
    }
    write_csv(TESTS, fields, list(test_by_id.values()))
    print(
        "Texas verified county-site additions recorded: " + ", ".join(county["name"].replace("COUNTY OF ", "") for county in COUNTIES.values())
        + "; Aransas held under explicit terms. No county/career/job page requested."
    )


if __name__ == "__main__":
    main()
