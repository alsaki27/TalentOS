#!/usr/bin/env python3
"""Record reviewed NC county directory and career-page leads without network calls."""

from __future__ import annotations

import csv
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
SITE_LEDGER = DATA / "public_employer_site_verification_ledger.csv"
SOURCE_REGISTRY = DATA / "public_sector_source_registry.csv"
TEST_LEDGER = DATA / "public_sector_board_test_ledger.csv"

DIRECTORY = {
    "source_id": "nc_gov_county_website_directory",
    "scope": "county_governments",
    "source_type": "state_county_website_directory",
    "official_source_url": "https://www.nc.gov/your-government/county-government-websites",
    "source_vintage": "Page reviewed 2026-11-05 via browser; three no-candidate NC counties reviewed",
    "source_key_or_identifier": "county_name_to_county_website_link",
    "coverage_and_use": "North Carolina state-government directory lists county websites; used as a discovery index for Beaufort, Clay, and Tyrrell records with no Census homepage candidate. A directory link is not standalone first-party verification or job-feed permission.",
    "official_employer": "North Carolina state government directory",
    "official_career_url": "",
    "final_url": "",
    "vendor_or_tenant": "",
    "fetch_status": "reviewed_via_browser_page; direct robots request connection reset; no automated page fetch",
    "parse_status": "three_missing_candidate_counties_reviewed; no bulk directory extraction",
    "payload_evidence_status": "not_applicable",
    "crawl_rules_status": "nc.gov robots.txt request reset connection; no rules inferred; page was reviewed via browser and no crawler was run",
    "schedule_viability_status": "not_assessed_no_automated_fetch",
    "board_verification_status": "discovery_directory_only",
    "provenance_or_caveat": "NC.gov Terms of Use: https://www.nc.gov/terms. It permits non-commercial copying/distribution of non-image information provided it is unaltered. Only three county website links were reviewed here; no bulk copy or automated crawler was used. County site identity is recorded separately in the site-verification ledger.",
}

CAREER_SOURCES = {
    "191037": {
        "source_id": "nc_county_beaufort_job_opportunities",
        "test_id": "PSJ-0091",
        "title": "Beaufort County Job Opportunities",
        "career_url": "https://www.beaufortcountync.gov/254/Job-Opportunities",
        "coverage": "Official county HR/jobs pages list openings across county departments; individual departments and hiring paths vary, with some postings linking to GovernmentJobs and certain DSS/Health/Sheriff positions following separate processes",
        "review": "Robots HTTP 200; wildcard group has a 10-second crawl delay and disallows administrative, search, RSS, and other utility paths; the reviewed career path is not disallowed. Terms not reviewed; GovernmentJobs remains behind the NEOGOV terms gate; no job feed tested",
        "vendor": "CivicPlus/CivicEngage county site; some postings link to NEOGOV GovernmentJobs; hiring scope varies by department",
    },
    "191038": {
        "source_id": "nc_county_clay_job_postings",
        "test_id": "PSJ-0092",
        "title": "Clay County Job Postings",
        "career_url": "https://www.clayconc.com/jobs",
        "coverage": "Official County Government job page lists current openings and an online application route; hiring parent and application-system terms remain unresolved",
        "review": "Robots HTTP 200 allows general paths and disallows lightbox query routes; terms not reviewed; no job feed tested",
        "vendor": "Wix-hosted Clay County government site; online application vendor not established",
    },
}


def read_csv(path: Path) -> tuple[list[str], list[dict[str, str]]]:
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        return list(reader.fieldnames or []), list(reader)


def write_csv(path: Path, fields: list[str], rows: list[dict[str, str]]) -> None:
    temp = path.with_suffix(path.suffix + ".tmp")
    with temp.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    temp.replace(path)


def main() -> None:
    _, sites = read_csv(SITE_LEDGER)
    site_by_id = {row["census_unit_id"].strip(): row for row in sites}
    source_fields, source_rows = read_csv(SOURCE_REGISTRY)
    test_fields, test_rows = read_csv(TEST_LEDGER)
    sources = {row.get("source_id", ""): row for row in source_rows}
    tests = {row.get("test_id", ""): row for row in test_rows}

    sources[DIRECTORY["source_id"]] = {field: DIRECTORY.get(field, "") for field in source_fields}
    for census_id, config in CAREER_SOURCES.items():
        site = site_by_id[census_id]
        source = {field: "" for field in source_fields}
        source.update({
            "source_id": config["source_id"],
            "scope": "county_jobs",
            "source_type": "official_career_page_discovery",
            "official_source_url": config["career_url"],
            "source_vintage": "Site and robots review 2026-11-05",
            "source_key_or_identifier": f"Census unit {census_id}; public career page; no feed key observed",
            "coverage_and_use": config["coverage"],
            "official_employer": site["entity_name_as_listed"],
            "official_career_url": config["career_url"],
            "final_url": "",
            "vendor_or_tenant": config["vendor"],
            "fetch_status": "not_attempted_for_job_feed; public page reviewed via search/open",
            "parse_status": "career_page_evidence_reviewed; no structured data extracted",
            "payload_evidence_status": "no_machine_readable_job_payload_observed",
            "crawl_rules_status": config["review"],
            "schedule_viability_status": "not_assessed_no_feed_test",
            "board_verification_status": "discovery_only_career_page_not_feed; collection_permission_unresolved",
            "provenance_or_caveat": (
                f"First-party page: {config['career_url']}. Robots evidence: {site['robots_url']} "
                f"({site['robots_http_status']}); {site['robots_snapshot']}. "
                "The source page was reviewed via web search/open; this script made no request to it. "
                "No job rows were saved. Establish terms and automated-access permission before any feed test. "
                + site.get("evidence_note", "")
            ),
        })
        sources[config["source_id"]] = source

        test = {field: "" for field in test_fields}
        test.update({
            "test_id": config["test_id"],
            "test_date": "2026-11-05",
            "source_id": config["source_id"],
            "official_employer": site["entity_name_as_listed"],
            "official_career_url": config["career_url"],
            "board_source_or_api_url": config["career_url"],
            "final_url": "",
            "vendor": config["vendor"],
            "tenant": site.get("board_tenant", ""),
            "fetch_method": "No job-feed request; robots.txt only fetched; career evidence reviewed via search/open",
            "fetch_result": f"{config['review']}; no career page or feed fetched by adapter",
            "parse_result": config["coverage"],
            "job_payload_evidence": "No structured job payload observed; no job records retained",
            "crawl_rules_and_terms_review": config["review"],
            "schedule_viability": "not_assessed_no_feed_test",
            "board_verification_status": "discovery_only_permission_unresolved",
            "limits_or_next_action": (
                "Review source-specific terms and establish permission before a feed test. "
                "Do not access linked GovernmentJobs or application systems while the NEOGOV terms gate applies. "
                f"Robots snapshot: {site['robots_snapshot']}"
            ),
        })
        tests[config["test_id"]] = test

    write_csv(SOURCE_REGISTRY, source_fields, list(sources.values()))
    write_csv(TEST_LEDGER, test_fields, list(tests.values()))
    print(f"north_carolina_directory_source_upserted=1")
    print(f"north_carolina_career_sources_upserted={len(CAREER_SOURCES)}")
    print(f"source_registry_rows={len(sources)}")
    print(f"source_review_ledger_rows={len(tests)}")


if __name__ == "__main__":
    main()
