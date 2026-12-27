#!/usr/bin/env python3
"""Record reviewed Alabama county career pages as untested source leads."""

from __future__ import annotations

import csv
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
SITE_LEDGER = ROOT / "data/public-sector/public_employer_site_verification_ledger.csv"
SOURCE_REGISTRY = ROOT / "data/public-sector/public_sector_source_registry.csv"
TEST_LEDGER = ROOT / "data/public-sector/public_sector_board_test_ledger.csv"

SOURCES = {
    "160515": {
        "source_id": "al_county_blount_hr_careers_page",
        "test_id": "PSJ-0067",
        "title": "Blount County Commission Human Resources",
        "coverage": "County Commission HR page with open-position and application material links; full county hiring coverage and current vacancy freshness unresolved",
        "review": "Robots allows paths; privacy policy reviewed but no automated collection authorization; no feed tested",
    },
    "160516": {
        "source_id": "al_county_chambers_apply_for_job",
        "test_id": "PSJ-0068",
        "title": "Chambers County Apply for a Job",
        "coverage": "County Government, Highway Department, and Sheriff's Department application instructions with an external job-openings information link; current vacancy freshness and external destination unresolved",
        "review": "Robots disallows administrative/system paths; terms not reviewed; no feed tested",
    },
    "183670": {
        "source_id": "al_county_geneva_personnel_job_postings",
        "test_id": "PSJ-0069",
        "title": "Geneva County Personnel – Job Postings",
        "coverage": "County personnel page with several job categories; hiring-parent scope and current vacancy freshness unresolved",
        "review": "Robots disallows /wp-admin/ only; terms not reviewed; no feed tested",
    },
    "100010": {
        "source_id": "al_county_jackson_jobs_page",
        "test_id": "PSJ-0070",
        "title": "Jackson County Government Jobs",
        "coverage": "County jobs page includes department categories and a Council on Aging posting; exact hiring-parent scope unresolved",
        "review": "Robots HTTP 200; Jobs.aspx not disallowed; 10-second generic crawl delay; search and RSS paths disallowed; terms not reviewed",
        "vendor": "First-party county website; hosting vendor not established",
    },
    "160527": {
        "source_id": "al_county_jefferson_find_a_job",
        "test_id": "PSJ-0071",
        "title": "Jefferson County Commission Find a Job",
        "coverage": "County HR page links current vacancies through an embedded frame; classified merit jobs are handled through the separate Personnel Board",
        "review": "robots.txt returned HTTP 403 Cloudflare challenge; access rules unavailable; no job-page or feed request made; terms not reviewed",
        "vendor": "CivicPlus county website; underlying applicant-tracking provider not established",
    },
    "122493": {
        "source_id": "al_county_lauderdale_ema_job_detail",
        "test_id": "PSJ-0072",
        "title": "Lauderdale County EMA Logistics Specialist listing",
        "coverage": "Single county EMA job-detail page says applications are accepted until filled; no posting date or broader jobs index verified",
        "review": "Robots HTTP 200; only /CMPEdit/ disallowed; terms not reviewed; no feed tested",
        "vendor": "First-party county website; hosting vendor not established",
    },
    "122485": {
        "source_id": "al_county_calhoun_job_openings",
        "test_id": "PSJ-0073",
        "title": "Calhoun County Job Openings",
        "coverage": "County job-openings page and Civil Service Board page; Commission and Civil Service hiring scopes vary, and the online application subdomain vendor is unverified",
        "review": "Robots HTTP 200; /jobs/ not disallowed; selected usage and admin paths disallowed; terms and external application host not reviewed",
        "vendor": "County website; application vendor unknown",
    },
    "122486": {
        "source_id": "al_county_cherokee_employment_opportunities",
        "test_id": "PSJ-0074",
        "title": "Cherokee County Commission Employment Opportunities",
        "coverage": "County local-government employment page lists current openings and county application instructions; exact hiring-parent scope remains unverified",
        "review": "Robots HTTP 200 with no Disallow rules observed; terms not reviewed; no feed tested",
        "vendor": "County application; vendor unknown",
    },
    "122489": {
        "source_id": "al_county_cleburne_employment",
        "test_id": "PSJ-0075",
        "title": "Cleburne County Employment",
        "coverage": "County employment page links current job openings and county application forms, with separate Sheriff's Office application material",
        "review": "Robots HTTP 200; only /wp-admin/ disallowed; terms not reviewed; no feed tested",
        "vendor": "County application; vendor unknown",
    },
    "160518": {
        "source_id": "al_county_coffee_criterionhcm_jobs",
        "test_id": "PSJ-0076",
        "title": "Coffee County Commission Employment (CriterionHCM link)",
        "coverage": "Official Coffee County Employment link redirects to a CriterionHCM jobs landing page; hiring platform terms, tenant scope, and job coverage remain unreviewed",
        "review": "Coffee County robots HTTP 200; /Jobs.aspx not disallowed; 10-second crawl delay; external CriterionHCM robots and terms not reviewed; no job page/feed fetched by adapter",
        "vendor": "CriterionHCM link observed; platform/contract scope unverified",
    },
    "160519": {
        "source_id": "al_county_covington_jobs_page",
        "test_id": "PSJ-0077",
        "title": "Covington County Commission Jobs",
        "coverage": "Official jobs page includes a Commission Jobs category; it displayed zero Commission openings at review",
        "review": "Robots HTTP 200; search/admin/RSS and other paths disallowed; 10-second crawl delay; terms not reviewed; no feed tested",
        "vendor": "CivicPlus county site; underlying board vendor unknown",
    },
    "160521": {
        "source_id": "al_county_dallas_job_postings",
        "test_id": "PSJ-0078",
        "title": "Dallas County Job Postings",
        "coverage": "Official County HR page links job postings and separate Sheriff/Jail applications; freshness of ongoing listings remains unverified",
        "review": "Robots HTTP 403 Access Denied; no rules inferred; terms not reviewed; no job page or feed fetched by adapter",
        "vendor": "County website; board vendor unknown",
    },
    "160522": {
        "source_id": "al_county_elmore_employment_opportunities",
        "test_id": "PSJ-0079",
        "title": "Elmore County Commission Employment Opportunities",
        "coverage": "Official Commission page describes application process and links current openings; applications route to the department named on each opening",
        "review": "Robots HTTP 200; only /CMPEdit/ disallowed; terms not reviewed; no feed tested",
        "vendor": "County application; vendor unknown",
    },
    "194424": {
        "source_id": "al_county_fayette_open_positions",
        "test_id": "PSJ-0080",
        "title": "Fayette County Open County Positions",
        "coverage": "Official Commission website links an Open County Positions page; no vacancy content was visible at review",
        "review": "Robots HTTP 200; administrative/search/RSS and other paths disallowed; 10-second crawl delay; terms not reviewed; no feed tested",
        "vendor": "County website; board vendor unknown",
    },
    "193049": {
        "source_id": "al_county_franklin_careers",
        "test_id": "PSJ-0081",
        "title": "Franklin County Commission Careers",
        "coverage": "Official Commission careers page provides an HR contact and job application PDF; it does not list current vacancies or establish a board tenant",
        "review": "Robots HTTP 200; only /wp-admin/ disallowed; terms not reviewed; no job feed tested",
        "vendor": "County website; board vendor unknown",
    },
    "100012": {
        "source_id": "al_county_lawrence_job_postings",
        "test_id": "PSJ-0082",
        "title": "Lawrence County Commission Job Postings",
        "coverage": "Official job page lists current roles and a county application upload route; freshness and parent scope remain unverified",
        "review": "Robots HTTP 200; only /wp-admin/ disallowed; terms not reviewed; no job feed tested",
        "vendor": "County site; upload vendor unknown",
    },
    "160528": {
        "source_id": "al_county_lee_human_resources",
        "test_id": "PSJ-0083",
        "title": "Lee County Commission Human Resources",
        "coverage": "Official homepage links Human Resources, but the current HR page returned HTTP 403 and its job destination remains unresolved",
        "review": "robots.txt returned HTTP 404 branded HTML; no rules inferred; HR page returned 403 in browser review; no job page/feed fetched by adapter",
        "vendor": "County website; board vendor unknown",
    },
    "160530": {
        "source_id": "al_county_lowndes_employment_opportunities",
        "test_id": "PSJ-0084",
        "title": "Lowndes County Commission Employment Opportunities",
        "coverage": "Official page describes a department-submitted application process but no current vacancy list",
        "review": "robots HTTP 200 disallows all paths for wildcard user agents; no job page or feed fetch permitted for this adapter; terms not reviewed",
        "vendor": "County website; board vendor unknown",
    },
    "189543": {
        "source_id": "al_county_pike_employment_opportunities",
        "test_id": "PSJ-0085",
        "title": "Pike County Commission Employment Opportunities",
        "coverage": "Official Commission employment page currently displays an LPN role; employing department and posting freshness require confirmation",
        "review": "Robots HTTP 200 allows general paths and disallows lightbox query routes; terms not reviewed; no job feed tested",
        "vendor": "Wix-hosted county website; hiring vendor unknown",
    },
    "160539": {
        "source_id": "al_county_sumter_employment_opportunities",
        "test_id": "PSJ-0086",
        "title": "Sumter County Commission Employment Opportunities",
        "coverage": "Official Commission page states vacancies are advertised there; no active Commission vacancy was visible at review; Sheriff hiring is separate",
        "review": "Robots HTTP 200 disallows /wp-admin/ and allows admin-ajax; terms not reviewed; no job feed tested",
        "vendor": "First-party county website; hiring vendor unknown",
    },
    "160533": {
        "source_id": "al_county_mobile_jobs_personnel_board",
        "test_id": "PSJ-0087",
        "title": "Mobile County Job Openings",
        "coverage": "Official county jobs page links current openings through the Mobile County Personnel Board; Commission hiring is centralized through the Board and the individual hiring authority may vary by role",
        "review": "County robots status recorded separately; GovernmentJobs is subject to the existing NEOGOV terms hold; no job-board page or feed tested",
        "vendor": "NEOGOV GovernmentJobs; tenant agency.governmentjobs.com/mobilecounty; Mobile County Personnel Board hiring authority",
    },
    "160535": {
        "source_id": "al_county_morgan_human_resources",
        "test_id": "PSJ-0088",
        "title": "Morgan County Commission Human Resources",
        "coverage": "Official Commission HR page lists current openings and links an online application system; hiring parent scope and posting freshness require confirmation",
        "review": "Robots status recorded separately; terms of the external application system not reviewed; no job feed tested",
        "vendor": "Morgan County Commission website; external online application vendor not established",
    },
    "160529": {
        "source_id": "al_county_limestone_commission_jobs",
        "test_id": "PSJ-0089",
        "title": "Limestone County Commission Careers / Jobs",
        "coverage": "Official County Commission Careers link resolves to a Jobs path that returned HTTP 403; a first-party job PDF is historical and closed, so no current vacancy is inferred",
        "review": "Robots HTTP 403 and official Careers destination HTTP 403; no rules inferred and no job page/feed fetched by adapter; terms not reviewed",
        "vendor": "Granicus county site; hiring vendor unknown",
    },
    "122494": {
        "source_id": "al_county_macon_human_resources_jobs",
        "test_id": "PSJ-0090",
        "title": "Macon County Commission Human Resources / Job Announcements",
        "coverage": "Official HR page describes hiring across county departments; the Job Announcements page currently says none, and Employment Opportunities links externally to AlabamaWorks",
        "review": "Robots status recorded separately; AlabamaWorks destination and any automation terms not reviewed; no external job page or feed tested",
        "vendor": "Macon County Commission site; external AlabamaWorks/JobLink portal not tested",
    },
}


def read_csv(path: Path) -> tuple[list[str], list[dict[str, str]]]:
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        return list(reader.fieldnames or []), list(reader)


def write_csv(path: Path, fields: list[str], rows: list[dict[str, str]]) -> None:
    with path.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def main() -> None:
    _, site_rows = read_csv(SITE_LEDGER)
    evidence = {row["census_unit_id"].strip(): row for row in site_rows}
    registry_fields, registry = read_csv(SOURCE_REGISTRY)
    test_fields, tests = read_csv(TEST_LEDGER)
    registry_by_id = {row.get("source_id", ""): row for row in registry}
    tests_by_id = {row.get("test_id", ""): row for row in tests}
    additions = 0

    for census_id, config in SOURCES.items():
        site = evidence[census_id]
        source_id = config["source_id"]
        career_url = site.get("official_careers_url", "")
        if not career_url:
            raise RuntimeError(f"No reviewed career URL recorded for Census ID {census_id}")
        source_row = {key: "" for key in registry_fields}
        source_row.update({
            "source_id": source_id,
            "scope": "county_jobs",
            "source_type": "official_career_page_discovery",
            "official_source_url": career_url,
            "source_vintage": "Site and robots review 2026-11-05",
            "source_key_or_identifier": f"Census unit {census_id}; public career page; no feed key observed",
            "coverage_and_use": config["coverage"],
            "official_employer": site["entity_name_as_listed"],
            "official_career_url": career_url,
            "final_url": "",
            "vendor_or_tenant": config.get("vendor", "First-party county website; underlying CMS or hiring vendor not established"),
            "fetch_status": "not_attempted_for_job_feed; public page reviewed via search/open",
            "parse_status": "career_page_evidence_reviewed; no structured data extracted",
            "payload_evidence_status": "no_machine_readable_job_payload_observed",
            "crawl_rules_status": config["review"],
            "schedule_viability_status": "not_assessed_no_feed_test",
            "board_verification_status": "discovery_only_career_page_not_feed; collection_permission_unresolved",
            "provenance_or_caveat": (
                f"First-party page: {career_url}. Robots evidence: {site['robots_url']} "
                f"({site['robots_http_status']}); {site['robots_snapshot']}. "
                "The source page was reviewed through web search/open; this script made no request to it. "
                "No job rows were saved. Do not fetch a feed until terms and automated-access permission are established. "
                + site.get("evidence_note", "")
            ),
        })
        registry_by_id[source_id] = source_row

        test_id = config["test_id"]
        test_row = {key: "" for key in test_fields}
        test_row.update({
            "test_id": test_id,
            "test_date": "2026-11-05",
            "source_id": source_id,
            "official_employer": site["entity_name_as_listed"],
            "official_career_url": career_url,
            "board_source_or_api_url": career_url,
            "final_url": "",
            "vendor": "First-party county website; hiring vendor unknown",
            "tenant": site["entity_name_as_listed"],
            "fetch_method": "No job-feed request; robots.txt only fetched; career page reviewed via search/open",
            "fetch_result": f"{config['review']}; no career page or feed fetched by adapter",
            "parse_result": config["coverage"],
            "job_payload_evidence": "No structured job payload observed; no job records retained",
            "crawl_rules_and_terms_review": config["review"],
            "schedule_viability": "not_assessed_no_feed_test",
            "board_verification_status": "discovery_only_permission_unresolved",
            "limits_or_next_action": (
                "Review any linked terms or external job documents and establish collection permission before a feed test. "
                "Current vacancy freshness is unresolved; do not infer active postings from an undated page. "
                f"Robots snapshot: {site['robots_snapshot']}"
            ),
        })
        tests_by_id[test_id] = test_row
        additions += 1

    write_csv(SOURCE_REGISTRY, registry_fields, list(registry_by_id.values()))
    write_csv(TEST_LEDGER, test_fields, list(tests_by_id.values()))
    print(f"career_page_source_records_upserted={additions}")
    print(f"source_registry_rows={len(registry_by_id)}")
    print(f"source_review_ledger_rows={len(tests_by_id)}")


if __name__ == "__main__":
    main()
