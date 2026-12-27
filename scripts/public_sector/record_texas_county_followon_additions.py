"""Record Bee and Blanco County Texas source leads from official search evidence only."""
from __future__ import annotations

import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"

COUNTIES = {
    "175853": {
        "name": "COUNTY OF BEXAR",
        "site": "https://www.bexar.org/",
        "career": "https://www.governmentjobs.com/careers/bexarcountytx",
        "evidence": "https://www.bexar.org/; https://www.bexar.org/1364/Human-Resources; https://www.bexar.org/279/Resources-Requests",
        "robots_url": "https://www.bexar.org/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/tx_county_bexar_county_robots_2026-11-05.txt",
        "crawl": "county robots HTTP 200; generic rules leave county HR path unblocked; Crawl-delay: 10; Bexar privacy policy covers personal data, not content reuse; GovernmentJobs/NEOGOV board held pending provider terms; no collection permission established",
        "terms": "bexar_privacy_policy_not_content_reuse_authorization; NEOGOV_provider_terms_hold; automated_board_access_unestablished",
        "authority": "Bexar County Human Resources identifies countywide job opportunities; attribute department/office roles by named hiring parent. Community Supervision and Corrections Department routes are distinct and should not be merged without role-level employer review.",
        "review": "Official county search-index evidence identifies County Human Resources and countywide Job Opportunities with a GovernmentJobs tenant. The portal is recorded as a candidate only; NEOGOV/provider terms remain a hold, no portal page was requested, and no vacancies or feed were assessed.",
        "note": "Official search-indexed Bexar County pages identify the current County homepage, Human Resources, and County Job Opportunities across departments and offices; the career lead is the Bexar County GovernmentJobs tenant. The County robots file returned HTTP 200, has a 10-second crawl delay, and the indexed HR route is not among observed disallows. The County privacy policy addresses personal data and third-party links but does not grant job-content reuse. Keep GovernmentJobs/NEOGOV behind the provider-terms hold: no provider page or robots resource was requested, and automated board access is not authorized. No County, HR, career, job, or application page was requested.",
        "terms_url": "https://www.bexar.org/411/Privacy-Policy",
    },
    "113469": {
        "name": "COUNTY OF BEE",
        "site": "https://www.beecounty.gov/",
        "career": "https://www.beecounty.gov/263/Job-Openings",
        "robots_url": "https://www.beecounty.gov/robots.txt",
        "robots_status": "200",
        "robots_snapshot": "data/public-sector/source-snapshots/tx_county_bee_county_robots_2026-11-05.txt",
        "crawl": "robots_http_200_job_openings_path_not_disallowed; Crawl-delay: 10; other listed disallows apply; no terms/reuse grant located in exact-domain search; access authorization unestablished",
        "terms": "not_located_official_domain_search_authorization_unestablished",
        "authority": "Bee County government; Sheriff’s Office application channel is expressly separate; attribute positions by named county hiring office.",
        "review": "Official search-indexed county Job Openings page identifies current openings and distinguishes a Sheriff’s Office-only application from the County application. Search snippets are discovery evidence only; no job titles or vacancy payloads retained and freshness not independently verified.",
        "note": "Official search-indexed Bee County homepage and Job Openings page identify county employment opportunities, with a separate Sheriff's Office-only application and a general County application. robots.txt returned HTTP 200; the Job Openings path is not disallowed by the observed general rules, and Crawl-delay is 10 seconds. Exact-domain search did not locate applicable content-reuse terms; search is not exhaustive and no access authorization is inferred. No county, career, job, application, or feed page was requested.",
    },
    "135030": {
        "name": "COUNTY OF BLANCO",
        "site": "https://www.blancocountytexas.gov/",
        "career": "https://www.blancocountytexas.gov/page/Jobs.Openings",
        "robots_url": "https://www.blancocountytexas.gov/robots.txt",
        "robots_status": "404",
        "robots_snapshot": "data/public-sector/source-snapshots/tx_county_blanco_county_robots_2026-11-05.txt",
        "crawl": "robots_http_404_html_response_no_rules_inferred; exact-domain search did not locate applicable reuse terms; authorization unestablished",
        "terms": "not_located_official_domain_search_authorization_unestablished",
        "authority": "Blanco County offices, Sheriff’s Office, and Precinct 1 Constable are distinct hiring units; the North & South Emergency Services District is a separate public employer, excluded from the County employer denominator.",
        "review": "Official search-indexed county Job Openings page serves as an index across County offices, Sheriff, Constable, and a separately named Emergency Services District board. Attribute postings to their named employer; no vacancy details or job payloads retained and freshness not independently verified.",
        "note": "Official search-indexed Blanco County homepage links to Job Openings. The indexed page spans County office roles, Sheriff’s Office roles, Precinct 1 Constable, and a North & South Emergency Services District Board notice; the ESD is a separate public employer, not a County posting. robots.txt returned HTTP 404 HTML; no rules or permission are inferred. Exact-domain search did not locate applicable content-reuse terms; search is not exhaustive and authorization remains unestablished. No County, career, job, or application page was requested.",
    },
}

SOURCES = [
    {
        "test_id": "PSJ-0234", "source_id": "tx_bexar_county_governmentjobs_tenant",
        "census_id": "175853", "url": "https://www.governmentjobs.com/careers/bexarcountytx",
        "source_url": "https://www.bexar.org/1364/Human-Resources",
        "employer": "Bexar County government; assign each listing to the named County department or office; review CSCD as a distinct department hiring route",
        "vendor": "GovernmentJobs/NEOGOV; Bexar County tenant bexarcountytx; provider page not requested",
        "coverage": "Official county search-index evidence identifies countywide Job Opportunities across departments and offices and a GovernmentJobs tenant. No page/feed test, vacancy verification, or job data retention because provider terms are unresolved.",
        "crawl": COUNTIES["175853"]["crawl"],
        "provenance": "County homepage and HR/job-opportunity routes are supported by first-party search-index results. County privacy policy concerns personal data and third-party links, not job-content reuse. GovernmentJobs/NEOGOV is held under provider-terms review; no provider content or robots resource requested.",
    },
    {
        "test_id": "PSJ-0232", "source_id": "tx_bee_county_job_openings",
        "census_id": "113469", "url": COUNTIES["113469"]["career"],
        "employer": "Bee County government; Sheriff's Office is a separate hiring channel and roles must be attributed to the named office",
        "vendor": "First-party CivicEngage county job page; no feed/API assessed",
        "coverage": "Official search-indexed Job Openings index. Separate Sheriff-only and general County application channels; no job details retained and no vacancy independently confirmed current.",
        "crawl": COUNTIES["113469"]["crawl"],
        "provenance": "Search-indexed first-party page and homepage only. Exact official-domain terms search did not locate content-reuse terms; this is not exhaustive and is not authorization. robots.txt allows the observed path under its general rules but specifies a 10-second Crawl-delay; no destination page or feed was requested.",
    },
    {
        "test_id": "PSJ-0233", "source_id": "tx_blanco_county_job_openings_index",
        "census_id": "135030", "url": COUNTIES["135030"]["career"],
        "employer": "Blanco County and separately named County offices; exclude North & South Emergency Services District as a distinct employer; Sheriff/Constable roles retain office attribution",
        "vendor": "First-party county site; no feed/API assessed",
        "coverage": "Official search-indexed Job Openings index across County offices, Sheriff, Precinct 1 Constable, and a distinct ESD board. Employer-level attribution is required; no job details retained and no vacancy independently confirmed current.",
        "crawl": COUNTIES["135030"]["crawl"],
        "provenance": "Search-indexed first-party homepage and career index only. Exact official-domain terms search did not locate content-reuse terms; this is not exhaustive and is not authorization. robots.txt returned HTTP 404 HTML; no rules are inferred. No destination page or feed was requested.",
    },
]


def read(path: Path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        return list(reader.fieldnames or []), list(reader)


def write(path: Path, fields, rows):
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
            raise ValueError(f"Expected one Census row for {county['name']}, found {len(matches)}")
        row = matches[0]
        row.update({
            "official_homepage_candidate": county["site"], "homepage_candidate_status": "first_party_county_government_site_confirmed",
            "employer_status": "county_government_identified", "hiring_authority_status": county["authority"],
            "official_careers_url": county["career"], "career_url_status": county["review"],
            "board_vendor": "GovernmentJobs/NEOGOV; provider terms hold" if census_id == "175853" else "First-party county site",
            "board_tenant": "bexarcountytx" if census_id == "175853" else "",
            "board_status": "held_pending_provider_terms" if census_id == "175853" else "search_index_discovery_only_no_feed_tested",
            "crawl_rules_status": county["crawl"], "terms_status": county["terms"],
            "fetch_status": "no_county_or_career_page_requested", "payload_evidence_status": "no_job_payload_observed",
            "schedule_viability_status": "not_assessed_no_feed_test", "discovery_note": county["note"],
        })
    write(path, fields, rows)

    path = DATA / "public_employer_site_verification_ledger.csv"
    fields, rows = read(path)
    by_id = {r["census_unit_id"].strip(): r for r in rows}
    for census_id, county in COUNTIES.items():
        row = {k: "" for k in fields}
        row.update({
            "verification_id": f"TX-COUNTY-FOLLOWON-{census_id}", "census_unit_id": census_id, "state": "TX",
            "entity_name_as_listed": county["name"], "homepage_url": county["site"],
            "homepage_evidence_urls": county.get("evidence", f"{county['site']}; {county['career']}"),
            "homepage_verification_status": "first_party_county_government_site_confirmed", "employer_status": "county_government_identified",
            "hiring_authority_status": county["authority"], "official_careers_url": county["career"],
            "career_reviewed_page_urls": county["career"], "career_verification_status": county["review"],
            "board_vendor": "GovernmentJobs/NEOGOV; provider terms hold" if census_id == "175853" else "First-party county site",
            "board_tenant": "bexarcountytx" if census_id == "175853" else "",
            "board_status": "held_pending_provider_terms" if census_id == "175853" else "search_index_discovery_only_no_feed_tested",
            "robots_url": county["robots_url"], "robots_http_status": county["robots_status"],
            "robots_snapshot": county["robots_snapshot"], "crawl_rules_status": county["crawl"],
            "terms_url": county.get("terms_url", ""), "terms_status": county["terms"], "fetch_status": "no_county_or_career_page_requested",
            "payload_evidence_status": "no_job_payload_observed", "schedule_viability_status": "not_assessed_no_feed_test",
            "verified_on_utc_date": DATE, "evidence_note": county["note"],
        })
        by_id[census_id] = row
    write(path, fields, list(by_id.values()))

    path = DATA / "public_sector_source_registry.csv"
    fields, rows = read(path)
    by_id = {r["source_id"]: r for r in rows}
    for entry in SOURCES:
        county = COUNTIES[entry["census_id"]]
        row = {k: "" for k in fields}
        row.update({
            "source_id": entry["source_id"], "scope": "texas_county_government_jobs",
            "source_type": "official_county_career_page_index", "official_source_url": entry.get("source_url", entry["url"]),
            "source_vintage": "Official search-index evidence reviewed 2026-11-05; destination not fetched",
            "source_key_or_identifier": f"census-gul-2026:general_purpose_government:{entry['census_id']}",
            "coverage_and_use": entry["coverage"], "official_employer": entry["employer"],
            "official_career_url": COUNTIES[entry["census_id"]]["career"], "vendor_or_tenant": entry["vendor"],
            "fetch_status": "held_pending_NEOGOV_provider_terms" if entry["census_id"] == "175853" else "not_fetched",
            "parse_status": "search_index_only_no_page_or_feed_parse", "payload_evidence_status": "no_job_payload_requested_or_retained",
            "crawl_rules_status": entry["crawl"], "schedule_viability_status": "not_assessed_no_feed_test",
            "board_verification_status": "held_pending_provider_terms" if entry["census_id"] == "175853" else "discovery_only_not_tested",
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
            "official_employer": entry["employer"], "official_career_url": COUNTIES[entry["census_id"]]["career"],
            "board_source_or_api_url": entry["url"],
            "vendor": entry["vendor"], "tenant": "bexarcountytx" if entry["census_id"] == "175853" else "",
            "fetch_method": "official search-index review and robots.txt only; no destination page requested",
            "fetch_result": "held_pending_NEOGOV_provider_terms" if entry["census_id"] == "175853" else "not_fetched",
            "parse_result": "not_fetched_no_parse", "job_payload_evidence": "no job payload requested or retained",
            "crawl_rules_and_terms_review": entry["crawl"], "schedule_viability": "not_tested",
            "board_verification_status": "held_pending_provider_terms" if entry["census_id"] == "175853" else "discovery_only_not_tested",
            "limits_or_next_action": "Resolve any terms or permission requirements before requesting career or job pages; attribute postings to the named hiring employer; verify vacancy freshness and stable identifiers. No job content was fetched or retained.",
        })
        by_id[entry["test_id"]] = row
    write(path, fields, list(by_id.values()))
    print("Recorded county source leads: " + ", ".join(c["name"].replace("COUNTY OF ", "") for c in COUNTIES.values()) + "; no county, career, job, application, or feed page fetched.")


if __name__ == "__main__":
    main()
