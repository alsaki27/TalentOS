"""Record Texas C-cohort county routes from official search evidence only."""
from __future__ import annotations

import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"

BASE = "exact-domain terms search did not locate reuse terms; no access authorization established"
COUNTIES = {
    "175856": {
        "name": "COUNTY OF BREWSTER", "site": "https://www.brewstercounty.gov/",
        "career": "https://www.brewstercounty.gov/page/employment",
        "evidence": ["https://www.brewstercounty.gov/", "https://www.brewstercounty.gov/page/employment"],
        "authority": "Brewster County government; specific hiring unit and parentage must be captured per posting.",
        "review": "Official search-index evidence identifies the current .gov County site and its Employment page. No page was requested and no vacancy details were retained.",
        "robots_status": "404", "robots_snapshot": "data/public-sector/source-snapshots/tx_county_brewster_county_current_robots_2026-11-05.txt",
        "crawl": "robots HTTP 404 returned HTML; no rules inferred; " + BASE,
        "note": "Official search-index results identify Brewster County's current .gov homepage and Employment page; the older Census .com candidate is superseded. The robots endpoint returned HTTP 404 HTML, so no rules or permission are inferred. Exact-domain searches did not locate reuse terms. No County, careers, or job page was requested and no vacancy details were retained.",
        "status": "career_route_search_only_no_page_fetched", "type": "official_county_career_page_search_only",
        "employer": "Brewster County government; assign postings to the named County office or department",
        "vendor": "First-party County Employment route; board, vendor, and feed unassessed",
        "coverage": "Official search-indexed County Employment route; page, postings, application destination, and feed were not tested.",
    },
    "205431": {
        "name": "COUNTY OF BRISCOE", "site": "https://www.co.briscoe.tx.us/",
        "career": "https://www.co.briscoe.tx.us/page/briscoe.Jobs.Openings",
        "evidence": ["https://www.co.briscoe.tx.us/", "https://www.co.briscoe.tx.us/page/briscoe.Jobs.Openings"],
        "authority": "Briscoe County government; Sheriff Office hiring is a distinct unit and should be attributed per notice.",
        "review": "Official County search-index results identify the Job Openings page. A County Sheriff application route supports this as a recruiting lead, not current vacancy proof. No page was requested.",
        "robots_status": "404", "robots_snapshot": "data/public-sector/source-snapshots/tx_county_briscoe_county_robots_2026-11-05.txt",
        "crawl": "robots HTTP 404 returned HTML; no rules inferred; " + BASE,
        "note": "The official Briscoe County site and Job Openings route are supported by County search-index evidence, including a Sheriff recruiting route. That notice is a route lead only and does not establish a current vacancy. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms search did not locate reuse terms. No County, careers, application, or job page was requested.",
        "status": "career_route_search_only_no_page_fetched", "type": "official_county_career_page_search_only",
        "employer": "Briscoe County government; attribute Sheriff roles to the Sheriff's Office",
        "vendor": "First-party County Job Openings route; board, vendor, and feed unassessed",
        "coverage": "Official search-indexed County Job Openings route; Sheriff recruiting lead is not current vacancy evidence. No page or feed was tested.",
    },
    "175857": {
        "name": "COUNTY OF BROWN", "site": "https://www.browncountytx.gov/",
        "career": "https://www.browncountytx.gov/page/brown.Jobs.Openings",
        "evidence": ["https://www.browncountytx.gov/", "https://www.browncountytx.gov/page/brown.Jobs.Openings"],
        "authority": "Brown County government; distinguish County department/road roles from Sheriff and Jail hiring units per posting.",
        "review": "Official search-index evidence identifies the current .gov site and County Jobs Openings page. Indexed content includes multiple employer units; no titles or vacancy details retained and no page was requested.",
        "robots_status": "404", "robots_snapshot": "data/public-sector/source-snapshots/tx_county_brown_county_tx_robots_2026-11-05.txt",
        "crawl": "robots HTTP 404 returned HTML; no rules inferred; " + BASE,
        "note": "The official Brown County .gov homepage and Jobs Openings page are supported by search-index evidence; the older Census .org candidate is superseded. The index mixes County department/Road and Bridge roles with Sheriff/Jail recruiting, which must be attributed to the named hiring unit. robots.txt returned HTTP 404 HTML, so no rules or permission are inferred. Terms search located no site reuse policy. No page was requested and no vacancy payload was retained.",
        "status": "career_route_search_only_mixed_hiring_units", "type": "official_county_career_page_mixed_hiring_units_search_only",
        "employer": "Brown County government; attribute each role to its named department, Sheriff, or Jail unit",
        "vendor": "First-party County Jobs Openings route; board, vendor, and feed unassessed",
        "coverage": "Official search-indexed County jobs route with mixed hiring units; no vacancy titles retained, and current status and feed not tested.",
    },
    "135032": {
        "name": "COUNTY OF BURLESON", "site": "https://www.co.burleson.tx.us/", "career": "",
        "evidence": ["https://www.co.burleson.tx.us/"],
        "authority": "Burleson County government; hiring unit and parentage remain unreviewed.",
        "review": "Official County sitemap search evidence exposes Apply for a job and Employment Opportunities labels, but destination URLs remain unresolved. No page was requested.",
        "robots_status": "200_html", "robots_snapshot": "data/public-sector/source-snapshots/tx_county_burleson_county_robots_2026-11-05.txt",
        "crawl": "robots endpoint HTTP 200 returned HTML, not a robots rules file; no rules inferred; " + BASE,
        "note": "The current Burleson County site is identified by official search evidence. Its indexed sitemap exposes Apply for a job and Employment Opportunities labels, but exact destination URLs remain unresolved. The robots endpoint returned HTTP 200 HTML, not a robots rules file; no rules or permission are inferred. Terms search did not locate reuse terms. No County, careers, or job page was requested.",
        "status": "career_link_target_unresolved_search_only", "type": "official_county_career_link_target_unresolved",
        "employer": "Burleson County government; hiring unit and posting parentage unreviewed",
        "vendor": "First-party County sitemap exposes employment labels; target, board, vendor, and feed unresolved",
        "coverage": "Official sitemap search evidence identifies employment links but not their targets; no careers URL or feed confirmed.",
    },
    "202607": {
        "name": "COUNTY OF BURNET", "site": "https://www.burnetcountytexas.org/",
        "career": "https://www.burnetcountytexas.org/Jobs.aspx",
        "evidence": ["https://www.burnetcountytexas.org/", "https://www.burnetcountytexas.org/Jobs.aspx"],
        "authority": "Burnet County government; Sheriff employment follows a distinct route and roles must be attributed per notice.",
        "review": "Official County search results identify Jobs.aspx and a separate Sheriff Employment page linked to County HR. Search-indexed vendor documents are not treated as verified current vacancies or authorized sources.",
        "robots_status": "200", "robots_snapshot": "data/public-sector/source-snapshots/tx_county_burnet_county_current_robots_2026-11-05.txt",
        "crawl": "robots HTTP 200 parseable rules; wildcard disallows administrative/search paths but not /Jobs.aspx; Crawl-delay: 10 seconds; Siteimprove agents: 20 seconds; " + BASE,
        "note": "Official County search results identify Jobs.aspx and a separate Sheriff Employment route to County HR. Robots.txt returned parseable HTTP 200 rules; wildcard restrictions shown do not include /Jobs.aspx, and the general Crawl-delay is 10 seconds (20 seconds for named Siteimprove agents). This is not collection authorization. Exact-domain terms search found no reuse policy. County-hosted third-party job documents surfaced in search, but their freshness and permitted access are unassessed. No County, jobs, application, or vendor page was requested and no posting details were retained.",
        "status": "career_route_search_only_provider_unassessed", "type": "official_county_career_page_search_only",
        "employer": "Burnet County government; distinguish Sheriff Office roles and attribute roles to the named County unit",
        "vendor": "County Jobs.aspx and County HR route; ApplicantPro relationship/feed unverified and not accessed",
        "coverage": "Official County search-indexed Jobs.aspx route. A separate Sheriff route exists; external ApplicantPro references are unverified and untested.",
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
    queue_path = DATA / "public_employer_discovery_queue_2026.csv"
    fields, rows = read(queue_path)
    for census_id, county in COUNTIES.items():
        matches = [row for row in rows if row["census_unit_id"].strip() == census_id]
        if len(matches) != 1:
            raise ValueError(f"Expected one Census row for {county['name']}; found {len(matches)}")
        matches[0].update({
            "official_homepage_candidate": county["site"], "homepage_candidate_status": "first_party_county_government_site_confirmed",
            "employer_status": "county_government_identified", "hiring_authority_status": county["authority"],
            "official_careers_url": county["career"], "career_url_status": county["review"],
            "board_vendor": county["vendor"], "board_tenant": "", "board_status": county["status"],
            "crawl_rules_status": county["crawl"], "terms_status": "not_located_official_domain_search_authorization_unestablished",
            "fetch_status": "robots_endpoint_only_career_pages_not_requested", "payload_evidence_status": "no_job_payload_observed",
            "schedule_viability_status": "not_assessed_no_feed_test", "discovery_note": county["note"],
        })
    write(queue_path, fields, rows)

    ledger_path = DATA / "public_employer_site_verification_ledger.csv"
    fields, rows = read(ledger_path)
    by_id = {row["census_unit_id"].strip(): row for row in rows}
    for census_id, county in COUNTIES.items():
        row = {key: "" for key in fields}
        row.update({
            "verification_id": f"TX-COUNTY-CCOHORT-{census_id}", "census_unit_id": census_id, "state": "TX",
            "entity_name_as_listed": county["name"], "homepage_url": county["site"],
            "homepage_evidence_urls": "; ".join(county["evidence"]),
            "homepage_verification_status": "first_party_county_government_site_confirmed", "employer_status": "county_government_identified",
            "hiring_authority_status": county["authority"], "official_careers_url": county["career"],
            "career_reviewed_page_urls": county["career"], "career_verification_status": county["review"],
            "board_vendor": county["vendor"], "board_tenant": "", "board_status": county["status"],
            "robots_url": county["site"].rstrip("/") + "/robots.txt", "robots_http_status": county["robots_status"],
            "robots_snapshot": county["robots_snapshot"], "crawl_rules_status": county["crawl"], "terms_url": "",
            "terms_status": "not_located_official_domain_search_authorization_unestablished",
            "fetch_status": "robots_endpoint_only_career_pages_not_requested", "payload_evidence_status": "no_job_payload_observed",
            "schedule_viability_status": "not_assessed_no_feed_test", "verified_on_utc_date": DATE, "evidence_note": county["note"],
        })
        by_id[census_id] = row
    write(ledger_path, fields, list(by_id.values()))

    entries = []
    for census_id, county in COUNTIES.items():
        entries.append({"test_id": f"PSJ-{239 + len(entries):04d}", "census_id": census_id, "source_id": f"tx_{county['name'][10:].lower()}_county_career_route", "county": county})
    source_path = DATA / "public_sector_source_registry.csv"
    fields, rows = read(source_path)
    by_id = {row["source_id"]: row for row in rows}
    test_path = DATA / "public_sector_board_test_ledger.csv"
    test_fields, test_rows = read(test_path)
    by_test = {row["test_id"]: row for row in test_rows}
    for entry in entries:
        c = entry["county"]
        src = {key: "" for key in fields}
        src.update({
            "source_id": entry["source_id"], "scope": "texas_county_government_jobs", "source_type": c["type"],
            "official_source_url": c["career"] or c["site"],
            "source_vintage": "Official search-index evidence reviewed 2026-11-05; destination not fetched",
            "source_key_or_identifier": f"census-gul-2026:general_purpose_government:{entry['census_id']}",
            "coverage_and_use": c["coverage"], "official_employer": c["employer"], "official_career_url": c["career"],
            "vendor_or_tenant": c["vendor"], "fetch_status": "not_fetched_career_pages_not_requested",
            "parse_status": "search_index_only_no_page_or_feed_parse", "payload_evidence_status": "no_job_payload_requested_or_retained",
            "crawl_rules_status": c["crawl"], "schedule_viability_status": "not_assessed_no_feed_test",
            "board_verification_status": c["status"], "provenance_or_caveat": c["note"],
        })
        by_id[entry["source_id"]] = src
        test = {key: "" for key in test_fields}
        test.update({
            "test_id": entry["test_id"], "test_date": DATE, "source_id": entry["source_id"],
            "official_employer": c["employer"], "official_career_url": c["career"],
            "board_source_or_api_url": c["career"] or c["site"], "vendor": c["vendor"],
            "fetch_method": "official search-index review and robots.txt only; no destination page requested",
            "fetch_result": "robots_only_no_career_or_job_page_fetched", "parse_result": "not_fetched_no_parse",
            "job_payload_evidence": "no job payload requested or retained", "crawl_rules_and_terms_review": c["crawl"],
            "schedule_viability": "not_tested", "board_verification_status": c["status"],
            "limits_or_next_action": "Resolve reuse terms and access authorization, verify destination and hiring parentage, then assess current vacancy freshness. No job content was fetched or retained.",
        })
        by_test[entry["test_id"]] = test
    write(source_path, fields, list(by_id.values()))
    write(test_path, test_fields, list(by_test.values()))
    print("Recorded Texas C-cohort county routes: " + ", ".join(c["name"].replace("COUNTY OF ", "") for c in COUNTIES.values()))

if __name__ == "__main__":
    main()
