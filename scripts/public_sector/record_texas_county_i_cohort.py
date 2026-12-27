"""Record Texas I-cohort County routes from official search evidence and robots only."""
from __future__ import annotations

import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"

COUNTIES = {
    "113476": {
        "name": "COUNTY OF CHILDRESS", "site": "https://www.childresstx.us/", "career": "",
        "evidence": ["https://www.childresstx.us/", "https://www.childresstx.us/pages/job-openings"],
        "authority": "Childress County government; no employee career route located. The indexed Job Openings item is a volunteer board appointment, not employment.",
        "review": "Current County .us domain supersedes the stale Census .tx.us candidate. The official Job Openings search result concerns a volunteer board appointment; no employee careers URL is counted. Appraisal District hiring is a separate employer.",
        "robots": "200", "snapshot": "data/public-sector/source-snapshots/tx_county_childress_county_current_robots_2026-11-05.txt",
        "crawl": "robots HTTP 200 parseable Wix rules; wildcard allows / except lightbox query; named PetalBot disallowed; dotbot and AhrefsBot have 10-second Crawl-delay; exact-domain search did not locate content-reuse terms.",
        "note": "Official County search results identify the current childresstx.us domain and a Job Openings page whose indexed item is an opportunity to serve on the Helen Farabee Board of Trustees (volunteer), not an employee vacancy. Childress County Appraisal District employment is a separate public employer and is excluded. County robots.txt returned parseable HTTP 200 rules; wildcard allows / except lightbox queries, with named bot restrictions and delays. Exact-domain search did not locate content-reuse terms. No County, career, application, or job page was requested and no vacancy details were retained.",
        "status": "first_party_site_verified_no_employee_career_route_volunteer_board_excluded", "type": "official_county_site_no_employee_career_route_found",
        "employer": "Childress County government; volunteer board appointment and Appraisal District roles excluded from employee-career coverage",
        "vendor": "First-party County website; no employee careers board or feed identified",
        "coverage": "County homepage verified; indexed Job Openings item is a volunteer appointment, not an employee career route. Appraisal District is a distinct employer.",
        "source_url": "https://www.childresstx.us/pages/job-openings", "board_url": "", "terms_url": "",
    },
    "191586": {
        "name": "COUNTY OF CLAY", "site": "https://www.claycountytx.net/", "career": "https://www.claycountytx.net/employment",
        "evidence": ["https://www.claycountytx.net/", "https://www.claycountytx.net/employment"],
        "authority": "Clay County Human Resources and the supervising elected official or department; attribute each position to its named County hiring unit.",
        "review": "Official County Employment Opportunities page identified in current search results. Search-indexed postings have mixed or unknown freshness; no posting details are retained.",
        "robots": "200", "snapshot": "data/public-sector/source-snapshots/tx_county_clay_county_current_robots_2026-11-05.txt",
        "crawl": "robots HTTP 200 parseable Wix rules; wildcard allows / except lightbox query; named PetalBot disallowed; dotbot and AhrefsBot have 10-second Crawl-delay; exact-domain search did not locate content-reuse terms.",
        "note": "Official Clay County search results identify the current County homepage and Employment Opportunities page. Search-indexed role details have mixed or unknown freshness and are not retained. robots.txt returned parseable HTTP 200 rules; wildcard allows / except lightbox queries, with named bot restrictions and delays. Exact-domain search did not locate content-reuse terms or a reuse grant. No County, career, application, or job page was requested and no vacancy details were retained.",
        "status": "official_career_route_search_only_freshness_and_reuse_unresolved", "type": "official_county_career_page_search_only_unresolved_freshness",
        "employer": "Clay County government; attribute each opening to its named elected official or department",
        "vendor": "First-party County Employment Opportunities page; no external board or feed tested",
        "coverage": "Official County employment route identified; job freshness and reuse authorization unresolved. No job payload or feed tested.",
        "source_url": "https://www.claycountytx.net/employment", "board_url": "https://www.claycountytx.net/employment", "terms_url": "",
    },
    "175869": {
        "name": "COUNTY OF CRANE", "site": "https://www.co.crane.tx.us/", "career": "https://www.co.crane.tx.us/page/crane.Jobs.Openings",
        "evidence": ["https://www.co.crane.tx.us/", "https://www.co.crane.tx.us/page/crane.Jobs.Openings"],
        "authority": "Crane County government; postings identify County offices and the Sheriff's Office as distinct hiring units; attribute roles to the named office.",
        "review": "Official County Current Job Openings page identified in search results. A dated application deadline has elapsed; freshness for remaining recruitment leads is unresolved.",
        "robots": "404_html", "snapshot": "data/public-sector/source-snapshots/tx_county_crane_county_robots_2026-11-05.txt",
        "crawl": "robots HTTP 404 returned HTML; no rules inferred; exact-domain search did not locate website reuse terms; authorization unestablished.",
        "note": "Official Crane County search results identify the County homepage and Current Job Openings route, including separate County and Sheriff hiring leads. An indexed County application deadline has elapsed, so current vacancy status is unresolved. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Exact-domain search did not locate website reuse terms. No County, career, application, or job page was requested and no vacancy details were retained.",
        "status": "official_career_route_search_only_robots_unavailable_freshness_unresolved", "type": "official_county_career_page_robots_unavailable",
        "employer": "Crane County government; distinguish County departments from Sheriff's Office hiring",
        "vendor": "First-party County Current Job Openings page; no external board or feed identified",
        "coverage": "Official County careers route identified; robots rules unavailable and vacancy freshness unresolved. No job payload or feed tested.",
        "source_url": "https://www.co.crane.tx.us/page/crane.Jobs.Openings", "board_url": "https://www.co.crane.tx.us/page/crane.Jobs.Openings", "terms_url": "",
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
        writer.writeheader(); writer.writerows(rows)
    temp.replace(path)

def main():
    path = DATA / "public_employer_discovery_queue_2026.csv"
    fields, rows = read(path)
    for census_id, c in COUNTIES.items():
        found = [r for r in rows if r["census_unit_id"].strip() == census_id]
        if len(found) != 1: raise ValueError(f"Expected one queue row for {c['name']}; found {len(found)}")
        found[0].update({
            "official_homepage_candidate": c["site"], "homepage_candidate_status": "first_party_county_government_site_confirmed",
            "employer_status": "county_government_identified", "hiring_authority_status": c["authority"],
            "official_careers_url": c["career"], "career_url_status": c["review"], "board_vendor": c["vendor"],
            "board_tenant": "", "board_status": c["status"], "crawl_rules_status": c["crawl"],
            "terms_status": "not_located_official_domain_search_authorization_unestablished",
            "fetch_status": "robots_endpoint_only_career_pages_not_requested", "payload_evidence_status": "no_job_payload_observed",
            "schedule_viability_status": "not_assessed_no_feed_test", "discovery_note": c["note"],
        })
    write(path, fields, rows)

    path = DATA / "public_employer_site_verification_ledger.csv"
    fields, rows = read(path); by_id = {r["census_unit_id"].strip(): r for r in rows}
    for census_id, c in COUNTIES.items():
        row = {key: "" for key in fields}; row.update({
            "verification_id": f"TX-COUNTY-ICOHORT-{census_id}", "census_unit_id": census_id, "state": "TX",
            "entity_name_as_listed": c["name"], "homepage_url": c["site"], "homepage_evidence_urls": "; ".join(c["evidence"]),
            "homepage_verification_status": "first_party_county_government_site_confirmed", "employer_status": "county_government_identified",
            "hiring_authority_status": c["authority"], "official_careers_url": c["career"], "career_reviewed_page_urls": c["career"],
            "career_verification_status": c["review"], "board_vendor": c["vendor"], "board_tenant": "", "board_status": c["status"],
            "robots_url": c["site"].rstrip("/") + "/robots.txt", "robots_http_status": c["robots"], "robots_snapshot": c["snapshot"],
            "crawl_rules_status": c["crawl"], "terms_status": "terms_not_located_authorization_unestablished",
            "fetch_status": "robots_endpoint_only_career_pages_not_requested", "payload_evidence_status": "no_job_payload_observed",
            "schedule_viability_status": "not_assessed_no_feed_test", "verified_on_utc_date": DATE, "evidence_note": c["note"],
        }); by_id[census_id] = row
    write(path, fields, list(by_id.values()))

    path = DATA / "public_sector_source_registry.csv"
    source_fields, sources = read(path); source_by_id = {r["source_id"]: r for r in sources}
    path = DATA / "public_sector_board_test_ledger.csv"
    test_fields, tests = read(path); test_by_id = {r["test_id"]: r for r in tests}
    for offset, (census_id, c) in enumerate(COUNTIES.items()):
        source_id = f"tx_{c['name'][10:].lower()}_county_career_discovery"; test_id = f"PSJ-{265+offset:04d}"
        src = {key: "" for key in source_fields}; src.update({
            "source_id": source_id, "scope": "texas_county_government_jobs", "source_type": c["type"],
            "official_source_url": c["source_url"], "source_vintage": "Official search-index evidence reviewed 2026-11-05; destination not fetched",
            "source_key_or_identifier": f"census-gul-2026:general_purpose_government:{census_id}", "coverage_and_use": c["coverage"],
            "official_employer": c["employer"], "official_career_url": c["career"], "vendor_or_tenant": c["vendor"],
            "fetch_status": "not_fetched_career_pages_not_requested", "parse_status": "search_index_only_no_page_or_feed_parse",
            "payload_evidence_status": "no_job_payload_requested_or_retained", "crawl_rules_status": c["crawl"],
            "schedule_viability_status": "not_assessed_no_feed_test", "board_verification_status": c["status"], "provenance_or_caveat": c["note"],
        }); source_by_id[source_id] = src
        test = {key: "" for key in test_fields}; test.update({
            "test_id": test_id, "test_date": DATE, "source_id": source_id, "official_employer": c["employer"],
            "official_career_url": c["career"], "board_source_or_api_url": c["board_url"] or c["source_url"], "vendor": c["vendor"],
            "fetch_method": "official search-index review and robots.txt only; no destination page requested",
            "fetch_result": "robots_only_no_career_or_job_page_fetched", "parse_result": "not_fetched_no_parse",
            "job_payload_evidence": "no job payload requested or retained", "crawl_rules_and_terms_review": c["crawl"],
            "schedule_viability": "not_tested", "board_verification_status": c["status"],
            "limits_or_next_action": "Review content-reuse and access authorization before any career or job-page request; validate posting freshness and hiring parentage.",
        }); test_by_id[test_id] = test
    write(DATA / "public_sector_source_registry.csv", source_fields, list(source_by_id.values()))
    write(DATA / "public_sector_board_test_ledger.csv", test_fields, list(test_by_id.values()))
    print("Recorded Texas I-cohort county routes: " + ", ".join(c["name"].replace("COUNTY OF ", "") for c in COUNTIES.values()))

if __name__ == "__main__": main()
