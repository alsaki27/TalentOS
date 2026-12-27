"""Record Texas G-cohort county career routes and unresolved board leads."""
from __future__ import annotations

import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
COUNTIES = {
    "175868": {
        "name": "COUNTY OF COOKE", "site": "https://www.co.cooke.tx.us/",
        "career": "https://www.co.cooke.tx.us/page/cooke.HR",
        "evidence": ["https://www.co.cooke.tx.us/", "https://www.co.cooke.tx.us/page/cooke.HR"],
        "authority": "Cooke County Human Resources supports County hiring; Sheriff's Office ApplicantPro route is a separate channel and must be attributed to that office.",
        "review": "Official County HR page identifies Job Openings but the current target is unresolved. A Sheriff recruitment brochure from 2023 identifies an ApplicantPro URL; current County linkage and provider terms are unverified.",
        "robots": "404", "snapshot": "data/public-sector/source-snapshots/tx_county_cooke_county_robots_2026-11-05.txt",
        "crawl": "robots HTTP 404 returned HTML; no rules inferred; exact-domain search did not locate reuse terms; ApplicantPro terms and authorization unestablished",
        "note": "Official Cooke County search results identify the County HR page and its Job Openings link; the current target is unresolved. A 2023 County Sheriff recruitment brochure names a separate ApplicantPro route, while a current ApplicantPro search result surfaced but current County linkage and provider terms remain unverified. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Exact-domain search did not locate website reuse terms. No County, job, or ApplicantPro page was requested; no vacancy details were retained.",
        "status": "official_hr_route_external_board_and_linkage_unresolved", "type": "official_county_hr_career_link_target_unresolved_provider_lead_held",
        "employer": "Cooke County government; distinguish County HR and Sheriff's Office recruitment channels",
        "vendor": "County HR Job Openings target unresolved; separate 2023 Sheriff ApplicantPro lead; current link, vendor terms, and feed unverified",
        "coverage": "First-party County HR route identifies Job Openings; target and current provider link unresolved. Sheriff ApplicantPro route is an older lead only.",
        "source_url": "https://www.co.cooke.tx.us/page/cooke.HR",
        "board_url": "https://cocooketx.applicantpro.com/jobs/",
    },
    "135037": {
        "name": "COUNTY OF CORYELL", "site": "https://www.co.coryell.tx.us/", "career": "",
        "evidence": ["https://www.co.coryell.tx.us/"],
        "authority": "Coryell County government; homepage exposes a County Job Opportunities link, but its target and hiring-unit coverage are unresolved.",
        "review": "Official County homepage and County Job Opportunities link are search-indexed, but the exact destination URL was not resolved. No career URL is counted.",
        "robots": "404", "snapshot": "data/public-sector/source-snapshots/tx_county_coryell_county_current_robots_2026-11-05.txt",
        "crawl": "robots HTTP 404 returned HTML; no rules inferred; exact-domain search did not locate reuse terms; authorization unestablished",
        "note": "Official Coryell County search results identify the current County homepage and a County Job Opportunities link, but the destination URL and scope remain unresolved. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Exact-domain search did not locate website reuse terms. No County, careers, or job page was requested.",
        "status": "official_county_job_link_target_unresolved", "type": "official_county_career_link_target_unresolved",
        "employer": "Coryell County government; job-link destination and hiring-unit scope unreviewed",
        "vendor": "First-party County homepage exposes County Job Opportunities; target, vendor, and feed unresolved",
        "coverage": "Official homepage with employment-link label; destination unresolved, so no careers URL or job source confirmed.",
        "source_url": "https://www.co.coryell.tx.us/",
        "board_url": "",
    },
    "183770": {
        "name": "COUNTY OF DALLAM", "site": "https://www.dallam.org/", "career": "",
        "evidence": ["https://www.dallam.org/", "https://www.dallam.org/county/"],
        "authority": "Dallam County government site is a service of the County Commissioners Court; employment-link destinations and hiring-unit parentage remain unresolved.",
        "review": "Official Dallam County online-community homepage exposes Employment Opportunities and Applications labels, but exact target URLs were not resolved. No careers URL is counted.",
        "robots": "404_html", "snapshot": "data/public-sector/source-snapshots/tx_county_dallam_county_current_robots_2026-11-05.txt",
        "crawl": "robots HTTP 404 returned HTML; no rules inferred; exact-domain search did not locate reuse terms; authorization unestablished",
        "note": "Official Dallam County Online search results identify the County site as a service of the Commissioners Court and show Employment Opportunities and Applications labels. Exact paths and employer/hiring scope are unresolved, so no career URL is counted. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Exact-domain search did not locate website reuse terms. No County, careers, application, or job page was requested.",
        "status": "official_employment_labels_target_unresolved", "type": "official_county_employment_link_target_unresolved",
        "employer": "Dallam County government; employment destination and unit-level hiring parentage unresolved",
        "vendor": "First-party County Online site exposes Employment Opportunities and Applications labels; targets and vendor unresolved",
        "coverage": "Official County site has employment labels; destinations not resolved and no job source confirmed.",
        "source_url": "https://www.dallam.org/",
        "board_url": "",
    },
    "175871": {
        "name": "COUNTY OF DALLAS", "site": "https://www.dallascounty.org/",
        "career": "https://www.dallascounty.org/departments/hr/future-employees/",
        "evidence": ["https://www.dallascounty.org/", "https://www.dallascounty.org/departments/hr/", "https://www.dallascounty.org/departments/hr/future-employees/", "https://www.dallascounty.org/departments/hr/faqs.php"],
        "authority": "Dallas County Human Resources/Talent Acquisitions coordinates recruitment for County offices and departments; preserve named office/department attribution.",
        "review": "Official County HR pages establish the career hub and online Careers portal. Oracle Cloud CandidateExperience is a separate indexed portal lead. Oracle terms prohibit robots/scrapers to access Oracle sites/accounts/systems without express written permission; no permission is established and no portal page was requested.",
        "robots": "200", "snapshot": "data/public-sector/source-snapshots/tx_county_dallas_county_current_robots_2026-11-05.txt",
        "crawl": "County robots HTTP 200 permits all paths; Crawl-delay: 30 is commented out and therefore not an active directive. Oracle public Terms of Use prohibit robot/spider/scraper/automated access to Oracle sites, accounts, systems, or networks without express written permission; no such permission established.",
        "note": "Official Dallas County HR/Talent Acquisitions search results identify the County's career hub and online Careers portal. An Oracle Cloud CandidateExperience URL also surfaced as a Dallas County search lead, but the direct County-to-portal URL mapping was not followed or tested. Oracle's published Terms of Use prohibit robot, spider, scraper, or other automated access to Oracle sites, accounts, systems, or networks without express written permission; no such permission is established, so the Oracle portal is held. County robots.txt returned HTTP 200 with Allow: /; the Crawl-delay: 30 text is commented out, not active. No County or Oracle career, job, or application page was requested and no posting details were retained.",
        "status": "official_career_hub_oracle_portal_terms_hold", "type": "official_county_career_hub_external_portal_terms_hold",
        "employer": "Dallas County government; HR/Talent Acquisitions recruits across County offices and departments",
        "vendor": "First-party County career hub; Oracle Cloud CandidateExperience lead held under Oracle automated-access terms pending express written permission",
        "coverage": "Official County career hub confirmed; external Oracle portal indexed but held under provider terms. No job page or feed tested.",
        "source_url": "https://www.dallascounty.org/departments/hr/future-employees/",
        "board_url": "https://fa-etvc-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/jobs",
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
            "terms_status": "provider_automated_access_hold" if census_id == "175871" else "not_located_official_domain_search_authorization_unestablished",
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
            "verification_id": f"TX-COUNTY-GCOHORT-{census_id}", "census_unit_id": census_id, "state": "TX",
            "entity_name_as_listed": c["name"], "homepage_url": c["site"], "homepage_evidence_urls": "; ".join(c["evidence"]),
            "homepage_verification_status": "first_party_county_government_site_confirmed", "employer_status": "county_government_identified",
            "hiring_authority_status": c["authority"], "official_careers_url": c["career"], "career_reviewed_page_urls": c["career"],
            "career_verification_status": c["review"], "board_vendor": c["vendor"], "board_tenant": "", "board_status": c["status"],
            "robots_url": c["site"].rstrip("/") + "/robots.txt", "robots_http_status": c["robots"],
            "robots_snapshot": c["snapshot"], "crawl_rules_status": c["crawl"], "terms_url": "https://www.oracle.com/legal/terms/" if census_id == "175871" else "",
            "terms_status": "provider_terms_prohibit_automated_access_without_express_written_permission" if census_id == "175871" else "not_located_official_domain_search_authorization_unestablished",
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
        test_id = f"PSJ-{257 + offset:04d}"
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
            "limits_or_next_action": "Resolve current route and authorization before any external careers or job-page request; verify provider linkage and hiring parentage.",
        })
        test_by_id[test_id] = test
    write(source_path, source_fields, list(source_by_id.values()))
    write(test_path, test_fields, list(test_by_id.values()))
    print("Recorded Texas G-cohort county routes: " + ", ".join(c["name"].replace("COUNTY OF ", "") for c in COUNTIES.values()))

if __name__ == "__main__":
    main()
