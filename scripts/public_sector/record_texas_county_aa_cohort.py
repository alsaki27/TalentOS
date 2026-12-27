"""Record Texas AA-cohort county career discovery from search-index evidence and robots endpoints only."""
from __future__ import annotations
import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
COUNTIES = {
    "175922": {
        "name": "COUNTY OF MEDINA", "site": "https://www.medinatx.gov/",
        "career": "https://www.medinatx.gov/page/EmpolyeeOpportunities",
        "evidence": "https://www.medinatx.gov/; https://www.medinatx.gov/page/EmpolyeeOpportunities; https://www.medinatx.gov/page/HR",
        "authority": "Medina County government; postings include distinct Sheriff, Public Defender, WIC, Judge's Office, and Precinct channels. Verify hiring authority and program employer per posting; exclude separate districts and partner agencies.",
        "review": "Official County Employment Opportunities page states County employment and application process, with named County-office and Sheriff leads. Search-index freshness for each listed role is unconfirmed.",
        "status": "official_county_employment_opportunities_page_mixed_office_channels_robots_404",
        "vendor": "Official Medina County Employment Opportunities page and County application",
        "board": "https://www.medinatx.gov/page/EmpolyeeOpportunities",
        "type": "official_county_employment_page_mixed_office_channels",
        "robot_status": "404_html", "robot_snapshot": "tx_county_medina_county_current_robots_2026-11-05.txt",
        "robot_note": "Medina County robots.txt returned HTTP 404 HTML; no rules inferred.",
        "terms": "terms_not_reviewed_access_authorization_and_vacancy_freshness_unresolved",
        "coverage": "Official County employment page and application route identified; posting-level employer/freshness review remains necessary. Robots returned HTTP 404 HTML. Terms and access authorization unresolved. No page or payload fetched.",
        "note": "Official Medina County homepage, Human Resources page, and Employment Opportunities page identify medinatx.gov as the current County site and employment route, superseding the older Census candidate. The County page describes County employment and lists County office and Sheriff leads; the indexed job details may vary in freshness. Preserve Sheriff, Public Defender, WIC, and statutory-office parentage; exclude separate districts and partner employers. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.",
        "source_url": "https://www.medinatx.gov/page/EmpolyeeOpportunities",
    },
    "175923": {
        "name": "COUNTY OF MENARD", "site": "https://www.co.menard.tx.us/",
        "career": "https://www.co.menard.tx.us/page/menard.Jobs.Openings",
        "evidence": "https://www.co.menard.tx.us/page/menard.Home; https://www.co.menard.tx.us/page/menard.Jobs.Openings",
        "authority": "Menard County government; confirm named department and hiring authority per posting. Exclude Menard ISD, City of Menard, and separate districts.",
        "review": "Official County Employment Opportunities page says current openings are listed; a search-indexed 4-H Program Assistant role had recent index freshness, while current availability was not rechecked.",
        "status": "official_county_current_openings_page_robots_404_search_index_freshness_recent",
        "vendor": "Official Menard County Employment Opportunities page",
        "board": "https://www.co.menard.tx.us/page/menard.Jobs.Openings",
        "type": "official_county_jobs_openings_page",
        "robot_status": "404_html", "robot_snapshot": "tx_county_menard_county_current_robots_2026-11-05.txt",
        "robot_note": "Menard County robots.txt returned HTTP 404 HTML; no rules inferred.",
        "terms": "terms_not_reviewed_access_authorization_and_vacancy_freshness_unresolved",
        "coverage": "Official County Employment Opportunities page identifies a County route and search-indexed current openings. Robots returned HTTP 404 HTML. Terms/access and live vacancy status remain unresolved. No page or payload fetched.",
        "note": "Official Menard County homepage and Employment Opportunities page identify co.menard.tx.us as the County site and career route. The indexed page says current openings are listed and showed a Part-Time 4-H Program Assistant; posting availability was not independently rechecked. Preserve named County hiring authority and exclude the separate City, ISD, appraisal district, and water districts. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.",
        "source_url": "https://www.co.menard.tx.us/page/menard.Jobs.Openings",
    },
    "113510": {
        "name": "COUNTY OF MIDLAND", "site": "https://www.co.midland.tx.us/",
        "career": "https://www.co.midland.tx.us/385/Careers",
        "evidence": "https://www.co.midland.tx.us/; https://www.co.midland.tx.us/385/Careers; https://www.co.midland.tx.us/143/Apply-For",
        "authority": "Midland County government; separate Sheriff employment channel is linked from County careers. Exclude City of Midland, Midland ISD, Midland College, hospital district, and regional authorities.",
        "review": "Official County Careers page routes online applications to an external secure site and gives separate Sheriff's Department instructions. Destination and access not checked.",
        "status": "official_county_careers_page_external_application_destination_unresolved_robots_200_10s",
        "vendor": "Official County Careers page; external online application destination unresolved",
        "board": "https://www.co.midland.tx.us/385/Careers",
        "type": "official_county_careers_page_external_application_route",
        "robot_status": "200_parseable_path_disallows_10s",
        "robot_snapshot": "tx_county_midland_county_current_robots_2026-11-05.txt",
        "robot_note": "Midland County robots HTTP 200 is parseable, includes path-specific disallows and a wildcard Crawl-delay: 10. No disallow is observed for /385/Careers. Terms and access authorization remain unresolved.",
        "terms": "terms_not_reviewed_external_application_destination_and_access_authorization_unresolved",
        "coverage": "Official County Careers route identified. Robots HTTP 200 has path-specific disallows and 10-second wildcard delay; the Careers route is not among listed disallows. External application destination was not resolved or requested. Terms/access unresolved.",
        "note": "Official Midland County homepage, Careers page, and Apply For page identify co.midland.tx.us as the current County site and career route. The Careers page describes the online application process and a separate law-enforcement channel; the external application destination was not resolved or requested. Exclude City of Midland, ISD, college, hospital district, and regional authorities. Midland County robots.txt is parseable HTTP 200 with path-specific disallows and a 10-second wildcard crawl delay; no disallow is observed for /385/Careers. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.",
        "source_url": "https://www.co.midland.tx.us/385/Careers",
    },
    "205434": {
        "name": "COUNTY OF MILAM", "site": "https://www.milamcounty.net/",
        "career": "https://newtools.cira.state.tx.us/page/milam.hr.jobs",
        "evidence": "https://www.milamcounty.net/; https://newtools.cira.state.tx.us/page/milam.hr.jobs; https://www.milamcounty.net/upload/page/9087/Planning%20%20Dev.%20Job%20Description%2001.08.2025.pdf",
        "authority": "Milam County government. The County HR page groups Sheriff's Office, CSCD, County/District Attorneys, County Clerk, Tax Office, County Judge, and Precinct roles; verify named employer and exclude Texas A&M AgriLife and separate districts.",
        "review": "Official County HR Employment page is hosted on Texas CIRA and groups multiple County-office channels; indexed listings include older dated notices. Destination pages and current vacancy status were not checked.",
        "status": "official_county_hr_employment_page_cira_mixed_department_channels_robots_404",
        "vendor": "Milam County HR Employment page on Texas CIRA",
        "board": "https://newtools.cira.state.tx.us/page/milam.hr.jobs",
        "type": "official_county_hr_jobs_page_cira_hosted_mixed_office_channels",
        "robot_status": "404_html_both_county_and_cira_hosts",
        "robot_snapshot": "tx_county_milam_county_domain_robots_2026-11-05.txt; tx_county_milam_cira_current_robots_2026-11-05.txt",
        "robot_note": "Milam County domain robots.txt and the Texas CIRA host robots.txt each returned HTTP 404 HTML; no rules inferred.",
        "terms": "terms_not_reviewed_employer_parentage_access_authorization_and_vacancy_freshness_unresolved",
        "coverage": "Official County HR Employment route identified on Texas CIRA and lists County office hiring channels. Both County-domain and CIRA robots endpoints returned HTTP 404 HTML. Terms/access, current vacancies, and posting parentage remain unresolved. No page or payload fetched.",
        "note": "Official Milam County materials identify milamcounty.net as the County domain and the HR Employment route at newtools.cira.state.tx.us/page/milam.hr.jobs. The indexed route groups Sheriff's Office, CSCD, County/District Attorneys, Commissioners, health, County offices, and Precinct hiring channels; some indexed documents have old dates, so live vacancy status is unconfirmed. Confirm statutory and departmental employer parentage and exclude Texas A&M AgriLife, appraisal district, cities, and other separate employers. robots.txt returned HTTP 404 HTML on both the County domain and the CIRA host; no rules or permission are inferred. Terms and access authorization remain unresolved. No career, application, or job page was requested and no vacancy details were retained.",
        "source_url": "https://newtools.cira.state.tx.us/page/milam.hr.jobs",
    },
}

def read(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        r = csv.DictReader(f)
        return list(r.fieldnames or []), list(r)

def write(path, fields, rows):
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields, lineterminator="\n")
        w.writeheader(); w.writerows(rows)
    try:
        tmp.replace(path)
    except PermissionError:
        with tmp.open("rb") as source, path.open("wb") as target:
            while chunk := source.read(1024 * 1024): target.write(chunk)
        tmp.unlink()

def main():
    queue_path = DATA / "public_employer_discovery_queue_2026.csv"
    fields, rows = read(queue_path)
    for cid, c in COUNTIES.items():
        found = [r for r in rows if r["census_unit_id"].strip() == cid]
        if len(found) != 1: raise ValueError(f"Expected one queue row for {c['name']}; got {len(found)}")
        found[0].update({"official_homepage_candidate": c["site"], "homepage_candidate_status": "first_party_county_government_site_confirmed", "employer_status": "county_government_identified", "hiring_authority_status": c["authority"], "official_careers_url": c["career"], "career_url_status": c["review"], "board_vendor": c["vendor"], "board_tenant": c["board"], "board_status": c["status"], "crawl_rules_status": c["robot_note"], "terms_status": c["terms"], "fetch_status": "robots_endpoints_only_career_pages_not_requested", "payload_evidence_status": "no_job_payload_observed", "schedule_viability_status": "not_assessed_no_feed_test", "discovery_note": c["note"]})
    write(queue_path, fields, rows)

    path = DATA / "public_employer_site_verification_ledger.csv"
    fields, rows = read(path); by_id = {r["census_unit_id"].strip(): r for r in rows}
    for cid, c in COUNTIES.items():
        row = {k: "" for k in fields}
        row.update({"verification_id": f"TX-COUNTY-AACO-{cid}", "census_unit_id": cid, "state": "TX", "entity_name_as_listed": c["name"], "homepage_url": c["site"], "homepage_evidence_urls": c["evidence"], "homepage_verification_status": "first_party_county_government_site_confirmed", "employer_status": "county_government_identified", "hiring_authority_status": c["authority"], "official_careers_url": c["career"], "career_reviewed_page_urls": c["career"], "career_verification_status": c["review"], "board_vendor": c["vendor"], "board_tenant": c["board"], "board_status": c["status"], "robots_url": "https://www.milamcounty.net/robots.txt; https://newtools.cira.state.tx.us/robots.txt" if cid == "205434" else c["site"].rstrip("/") + "/robots.txt", "robots_http_status": c["robot_status"], "robots_snapshot": c["robot_snapshot"], "crawl_rules_status": c["robot_note"], "terms_url": "", "terms_status": c["terms"], "fetch_status": "robots_endpoints_only_career_pages_not_requested", "payload_evidence_status": "no_job_payload_observed", "schedule_viability_status": "not_assessed_no_feed_test", "verified_on_utc_date": DATE, "evidence_note": c["note"]})
        by_id[cid] = row
    write(path, fields, list(by_id.values()))

    source_path = DATA / "public_sector_source_registry.csv"; sf, sources = read(source_path); source_by_id = {r["source_id"]: r for r in sources}
    test_path = DATA / "public_sector_board_test_ledger.csv"; tf, tests = read(test_path); test_by_id = {r["test_id"]: r for r in tests}
    for offset, (cid, c) in enumerate(COUNTIES.items()):
        sid = "tx_" + c["name"][10:].lower().replace(" ", "_") + "_county_career_discovery"
        tid = f"PSJ-{337 + offset:04d}"
        src = {k: "" for k in sf}; src.update({"source_id": sid, "scope": "texas_county_government_jobs", "source_type": c["type"], "official_source_url": c["source_url"], "source_vintage": "Official search-index evidence and robots-only review 2026-11-05; destination pages not fetched", "source_key_or_identifier": f"census-gul-2026:general_purpose_government:{cid}", "coverage_and_use": c["coverage"], "official_employer": c["authority"], "official_career_url": c["career"], "vendor_or_tenant": c["vendor"], "fetch_status": "robots_endpoints_only_career_pages_not_requested", "parse_status": "search_index_only_robots_reviewed_no_page_or_feed_parse", "payload_evidence_status": "no_job_payload_requested_or_retained", "crawl_rules_status": c["robot_note"], "schedule_viability_status": "not_assessed_no_feed_test", "board_verification_status": c["status"], "provenance_or_caveat": c["note"]}); source_by_id[sid] = src
        test = {k: "" for k in tf}; test.update({"test_id": tid, "test_date": DATE, "source_id": sid, "official_employer": c["authority"], "official_career_url": c["career"], "board_source_or_api_url": c["board"], "vendor": c["vendor"], "fetch_method": "official search-index review and robots.txt endpoints only; no career or job page requested", "fetch_result": "robots_only_no_career_or_job_page_fetched", "parse_result": "not_fetched_no_parse", "job_payload_evidence": "no job payload requested or retained", "crawl_rules_and_terms_review": c["robot_note"] + " Terms and access authorization unresolved.", "schedule_viability": "not_tested", "board_verification_status": c["status"], "limits_or_next_action": "Resolve terms and access authorization before any career-page request or feed assessment; verify posting freshness and hiring parentage before integration."}); test_by_id[tid] = test
    write(source_path, sf, list(source_by_id.values())); write(test_path, tf, list(test_by_id.values()))
    print("Recorded Texas AA-cohort: Medina, Menard, Midland, and Milam")

if __name__ == "__main__": main()
