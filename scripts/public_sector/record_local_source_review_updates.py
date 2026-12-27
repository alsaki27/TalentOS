"""Record reviewed local-government source observations and follow-up evidence."""
import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def append_record(path: Path, key: str, record: dict) -> None:
    with path.open(newline="", encoding="utf-8-sig") as stream:
        rows = list(csv.DictReader(stream))
        fields = list(rows[0])
    if not any(row[key] == record[key] for row in rows):
        rows.append(record)
    with path.open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def update_record(path: Path, key: str, record_id: str, updates: dict) -> None:
    with path.open(newline="", encoding="utf-8-sig") as stream:
        rows = list(csv.DictReader(stream))
        fields = list(rows[0])
    for row in rows:
        if row[key] == record_id:
            row.update(updates)
            break
    else:
        raise KeyError(f"No {key}={record_id!r} in {path}")
    with path.open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def update_tribal_seed() -> None:
    path = ROOT / "data/public-sector/public_sector_tribal_recognition_seed_2026.csv"
    with path.open(newline="", encoding="utf-8-sig") as stream:
        rows = list(csv.DictReader(stream))
        fields = list(rows[0])
    if "official_count_treatment" not in fields:
        fields.insert(fields.index("recognition_notice_entity_count") + 1, "official_count_treatment")
    representatives = {"FR-2026-01899-504", "FR-2026-01899-534"}
    references = {
        "FR-2026-01899-355": "FR-2026-01899-534",
        "FR-2026-01899-359": "FR-2026-01899-504",
        "FR-2026-01899-538": "FR-2026-01899-534",
        "FR-2026-01899-573": "FR-2026-01899-504",
    }
    for row in rows:
        entry_id = row["source_entry_id"]
        if entry_id in representatives:
            row.update({
                "notice_entry_kind": "authorized_representative_entity",
                "federal_recognition_status": "listed_representative_entity_not_counted_as_separate_tribe",
                "official_count_treatment": "listed_not_counted_separately",
                "dedup_or_parentage_note": "The 2023 BIA notice says this authorized representative entity is listed but not included as a separate Tribe in the official count; it acts on behalf of separately listed, count-included recognized communities. Preserve this representative record separately from those communities.",
            })
        elif entry_id in references:
            target_id = references[entry_id]
            row.update({
                "notice_entry_kind": "recognized_entity_with_authorized_representation_reference",
                "federal_recognition_status": "listed_and_included_in_official_count",
                "official_count_treatment": "included_in_official_count",
                "dedup_or_parentage_note": f"This separately listed recognized community is included in the official count. Its See reference points to authorized representative entry {target_id}; retain this community as a separate counted entity.",
            })
        elif not row.get("official_count_treatment"):
            row["official_count_treatment"] = "included_in_official_count"
            row["federal_recognition_status"] = "listed_and_included_in_official_count"
            if "Lumbee Tribe of North Carolina" in row["source_name_as_listed"]:
                row["notice_entry_kind"] = "recognized_entity_with_service_conditions_in_notice"
                row["dedup_or_parentage_note"] = "Counted recognition entity; the notice states service eligibility conditions and timing. Preserve the source caveat."
            else:
                row["dedup_or_parentage_note"] = "Separately listed recognized entity included in the official count; preserve the exact source name."
    with path.open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


source_id = "montgomery_county_md_legacy_open_positions"
append_record(ROOT / "data/public-sector/public_sector_source_registry.csv", "source_id", {
    "source_id": source_id,
    "scope": "county_government_jobs",
    "source_type": "official_open_data_job_api",
    "official_source_url": "https://catalog.data.gov/dataset/mcg-open-positions",
    "source_vintage": "Data.gov metadata last updated 2024-07-08; live API checked 2026-11-04",
    "source_key_or_identifier": "Socrata dataset vds6-zrjk; Vacancy Number; not checked against current hiring portal",
    "coverage_and_use": "Montgomery County Government legacy dataset. API reports 137 rows; newest start date 2024-07-03 and newest end date 2024-07-12; stale for current job discovery.",
    "official_employer": "Montgomery County Government, Maryland",
    "official_career_url": "https://www.governmentjobs.com/careers/montgomerycountymd",
    "final_url": "https://data.montgomerycountymd.gov/resource/vds6-zrjk.json",
    "vendor_or_tenant": "Socrata dataset vds6-zrjk; current application portal is GovernmentJobs (NEOGOV)",
    "fetch_status": "robots_checked; columns_200; count_query_200; 5_row_sample_200; no full dataset download",
    "parse_status": "137 rows reported; 9 schema columns; latest startdate 2024-07-03; latest enddate 2024-07-12",
    "payload_evidence_status": "historical_vacancy_payload_confirmed; vacancy number, title, department, openings, dates; no application URL",
    "crawl_rules_status": "robots allows API paths and sets Crawl-delay: 1; requests spaced 1.1 seconds; separate dataset reuse terms not reviewed",
    "schedule_viability_status": "not_viable_as_current_jobs; dataset catalog last updated 2024-07-08 despite weekly frequency statement",
    "board_verification_status": "legacy_feed_stale; current_GovernmentJobs_portal_not_tested_under_NEOGOV_terms_gate",
    "provenance_or_caveat": "Data.gov metadata says accessLevel public and lists API distributions; endpoint Last-Modified 2024-07-08. Aggregate query returned count=137, max_startdate=2024-07-03, max_enddate=2024-07-12. Sample rows were not persisted. County public guidance points applicants to GovernmentJobs, which remains under the existing NEOGOV terms hold; do not fetch that portal until authorization is resolved."
})

append_record(ROOT / "data/public-sector/public_sector_board_test_ledger.csv", "test_id", {
    "test_id": "PSJ-0060",
    "test_date": "2026-11-04",
    "source_id": source_id,
    "official_employer": "Montgomery County Government, Maryland",
    "official_career_url": "https://www.governmentjobs.com/careers/montgomerycountymd",
    "board_source_or_api_url": "https://data.montgomerycountymd.gov/resource/vds6-zrjk.json",
    "final_url": "https://data.montgomerycountymd.gov/resource/vds6-zrjk.json",
    "vendor": "Socrata; current portal vendor GovernmentJobs / NEOGOV",
    "tenant": "Montgomery County, Maryland",
    "fetch_method": "Read-only metadata/schema requests, then one aggregate count/date query and one 5-row sample; obeyed robots Crawl-delay 1s with 1.1s intervals",
    "fetch_result": "HTTP 200 for columns and API queries; count query Last-Modified 2024-07-08; no full dataset fetch",
    "parse_result": "API reports 137 rows; max startdate 2024-07-03; max enddate 2024-07-12; 9 fields",
    "job_payload_evidence": "Historical vacancy rows include vacancy number, department, job title, openings, dates, employment category, recruitment type and professional area; no application URL field; sample rows expired by 2024-07-12",
    "crawl_rules_and_terms_review": "data.montgomerycountymd.gov robots.txt allows API paths and requires Crawl-delay 1; requests spaced 1.1s apart. Public Data.gov metadata states public access; separate reuse terms not reviewed.",
    "schedule_viability": "not viable for current jobs; metadata says weekly but dataset is unchanged since 2024-07-08",
    "board_verification_status": "legacy dataset stale; current application portal not tested because it is GovernmentJobs / NEOGOV under existing terms hold",
    "limits_or_next_action": "Retain as a stale legacy-source lead only. County public guidance directs applicants to GovernmentJobs; do not probe that portal until the NEOGOV written authorization gate is resolved. Do not treat this dataset as current job feed coverage."
})

nc_id = "north_carolina_oshr_local_government_job_search"
append_record(ROOT / "data/public-sector/public_sector_source_registry.csv", "source_id", {
    "source_id": nc_id,
    "scope": "north_carolina_selected_county_agencies",
    "source_type": "discovery_directory",
    "official_source_url": "https://oshr.nc.gov/work-nc/local-government-job-search",
    "source_vintage": "Official OSHR page reviewed 2026-11-04",
    "source_key_or_identifier": "County map links; no stable job or employer identifier captured",
    "coverage_and_use": "NC OSHR page links to job listings for local agencies subject to the State Human Resources Act: county social services, public health, and mental health/LME-MCO organizations. Not a comprehensive county-government directory.",
    "official_employer": "North Carolina Office of State Human Resources (discovery page); hiring units vary",
    "official_career_url": "https://oshr.nc.gov/work-nc/local-government-job-search",
    "final_url": "https://oshr.nc.gov/work-nc/local-government-job-search",
    "vendor_or_tenant": "Map-linked local hiring sites not resolved",
    "fetch_status": "official_page_reviewed_via_browser; no machine request or map export",
    "parse_status": "page_scope_reviewed; no county/job records extracted",
    "payload_evidence_status": "no_job_payload_observed",
    "crawl_rules_status": "not_reviewed",
    "schedule_viability_status": "not_tested; follow linked employer source only after access review",
    "board_verification_status": "selected_local_agency_discovery_route_only",
    "provenance_or_caveat": "OSHR states that eligible county agencies subject to the State Human Resources Act can be found via maps; scope is social services, public health, and mental health organizations and can include regional LME-MCOs. It does not cover all local-government positions or establish one shared feed."
})
append_record(ROOT / "data/public-sector/public_sector_board_test_ledger.csv", "test_id", {
    "test_id": "PSJ-0062",
    "test_date": "2026-11-04",
    "source_id": nc_id,
    "official_employer": "North Carolina Office of State Human Resources; linked employers unresolved",
    "official_career_url": "https://oshr.nc.gov/work-nc/local-government-job-search",
    "board_source_or_api_url": "https://oshr.nc.gov/work-nc/local-government-job-search",
    "final_url": "https://oshr.nc.gov/work-nc/local-government-job-search",
    "vendor": "Map-linked employer sources unresolved",
    "tenant": "North Carolina selected county agencies",
    "fetch_method": "Official page reviewed through browser; no machine page, map export, or job requests",
    "fetch_result": "Page states that county social services, public health, and mental-health agency jobs are discoverable through linked maps",
    "parse_result": "No structured county/employer/job rows parsed",
    "job_payload_evidence": "No job payload observed",
    "crawl_rules_and_terms_review": "Not reviewed; no automated request made",
    "schedule_viability": "not tested; linked employer source must be reviewed individually",
    "board_verification_status": "selected local agency discovery route only",
    "limits_or_next_action": "Do not count as complete NC county or public-sector coverage. Resolve map-linked entities and their hiring source, terms and robots rules before any fetch."
})

wsac_id = "washington_counties_job_board_wsac"
append_record(ROOT / "data/public-sector/public_sector_source_registry.csv", "source_id", {
    "source_id": wsac_id,
    "scope": "washington_county_local_government_jobs",
    "source_type": "terms_gate",
    "official_source_url": "https://wsac.org/jobs/",
    "source_vintage": "Board and terms reviewed 2026-11-04",
    "source_key_or_identifier": "Washington Counties Job Board; postings have board-specific IDs not reviewed",
    "coverage_and_use": "WSAC says the board serves local-government opportunities across Washington's 39 counties; board page displayed 17 listings at review. Association board, not a canonical employer source.",
    "official_employer": "Washington State Association of Counties (board operator); individual listed employers unresolved",
    "official_career_url": "https://jobs.wsac.org/",
    "final_url": "https://jobs.wsac.org/",
    "vendor_or_tenant": "Washington State Association of Counties / jobs.wsac.org",
    "fetch_status": "not_fetched; robots_txt_request_http_403",
    "parse_status": "not_attempted",
    "payload_evidence_status": "search_indexed_board_summary_only; no source payload fetched",
    "crawl_rules_status": "terms prohibit automated or non-human access; robots.txt returned HTTP 403, rules unavailable",
    "schedule_viability_status": "not_permitted_under_current_terms; seek written authorization",
    "board_verification_status": "discovery_lead_only; automated_access_blocked_by_terms",
    "provenance_or_caveat": "WSAC official site links to the board; board describes 39-county local-government scope. Terms prohibit automated access by bot or script; no page/API feed was fetched. Search-indexed content showed 17 listings only as a discovery signal, not verified payload or coverage."
})
append_record(ROOT / "data/public-sector/public_sector_board_test_ledger.csv", "test_id", {
    "test_id": "PSJ-0061",
    "test_date": "2026-11-04",
    "source_id": wsac_id,
    "official_employer": "Washington State Association of Counties; listed employers unresolved",
    "official_career_url": "https://jobs.wsac.org/",
    "board_source_or_api_url": "https://jobs.wsac.org/",
    "final_url": "https://jobs.wsac.org/",
    "vendor": "Washington State Association of Counties",
    "tenant": "Washington Counties Job Board",
    "fetch_method": "No board fetch; robots.txt request only, plus search-indexed discovery review",
    "fetch_result": "robots.txt returned HTTP 403; board terms reviewed through indexed terms result",
    "parse_result": "not attempted",
    "job_payload_evidence": "No board payload observed; search-indexed homepage claimed 17 listings, which is not verified source data",
    "crawl_rules_and_terms_review": "Terms state users may not access the site through automated or non-human means, including bots or scripts. robots.txt rules unavailable because request returned 403.",
    "schedule_viability": "not permitted under current terms; written authorization required",
    "board_verification_status": "career/board discovery lead only; automated access blocked by terms",
    "limits_or_next_action": "Do not fetch, automate, or ingest. Seek written authorization from WSAC if this association board is needed; otherwise retain as discovery-only and verify vacancies on each county's official hiring source."
})

nyc_adapter_summary_path = ROOT / "data/public-sector/source-snapshots/nyc_jobs_adapter_summary_2026-11-05.json"
nyc_adapter_summary = {}
if nyc_adapter_summary_path.exists():
    import json
    nyc_adapter_summary = json.loads(nyc_adapter_summary_path.read_text(encoding="utf-8"))
nyc_portal_review_path = ROOT / "data/public-sector/source-snapshots/cityjobs_nyc_access_review_2026-11-05.json"
nyc_portal_review = {}
if nyc_portal_review_path.exists():
    import json
    nyc_portal_review = json.loads(nyc_portal_review_path.read_text(encoding="utf-8"))
if nyc_adapter_summary:
    pages_text = ", ".join(f"{p['row_count']}@{p['offset']} ({p['bytes']} bytes)" for p in nyc_adapter_summary["pages"])
    nyc_parse_status = (
        f"{nyc_adapter_summary['records_written']} records normalized locally; "
        f"{nyc_adapter_summary['distinct_source_job_ids']} distinct job_id values; "
        f"{nyc_adapter_summary['repeated_source_job_id_posting_type_pairs']} repeated (job_id, posting_type) groups; "
        f"{nyc_adapter_summary['repeated_full_payload_hash_groups']} repeated exact published-payload groups; no deduplication"
    )
    nyc_provenance = (
        f"Local discovery snapshot {nyc_adapter_summary['output_file']}; SHA-256 {nyc_adapter_summary['output_sha256']}. "
        f"Run summary {nyc_adapter_summary_path.relative_to(ROOT)}. Every retrieval occurrence is retained; "
        "job_id and posting_type do not provide unique requisition identity. No application URL was synthesized; "
        "contact fields were omitted. No TalentOS import or database write occurred. "
        "The public City Jobs portal URL is recorded for external postings only; internal postings require NYCAPS ESS. "
        "The portal's query-based /jobs?* route is disallowed by robots, so no search request was made. "
        "Official posting ID 808403 was absent from this snapshot despite a current official detail-page result; treat this as a coverage-gap signal with cause unresolved."
    )
    nyc_fetch_status = "current robots-checked metadata request and three bounded API pages HTTP 200; 1.1s intervals; local discovery snapshot saved 2026-11-05 UTC"
else:
    pages_text = ""
    nyc_parse_status = "2546 rows; 1322 distinct job_id values; 15 repeated job_id/posting_type groups; 10 exact full-payload groups"
    nyc_provenance = "Bounded 2026-11-04 re-read summary: data/public-sector/source-snapshots/nyc_jobs_probe_summary_2026-11-04.json. Preserve all source rows; application URL remains absent."
    nyc_fetch_status = "three current bounded API requests HTTP 200; 1.1s intervals; summary saved 2026-11-04"
update_record(ROOT / "data/public-sector/public_sector_source_registry.csv", "source_id", "nyc_open_data_jobs_kpav_sd4t", {
    "official_career_url": "https://cityjobs.nyc.gov/",
    "fetch_status": nyc_fetch_status,
    "parse_status": nyc_parse_status,
    "payload_evidence_status": "public_job_payload_confirmed; 30 published fields; internal and external postings retained separately; no structured application URL; no source rows collapsed",
    "crawl_rules_status": "Current adapter run checked robots.txt HTTP 200; /api/ and /resource/ allowed; Crawl-delay 1 second; requests spaced 1.1 seconds; metadata and pagination documented; NYC Open Data terms permit public use",
    "board_verification_status": "read_only_local_discovery_adapter; external portal-level URL recorded; internal ESS path; direct posting URL and requisition identity unresolved; no ingestion",
    "provenance_or_caveat": nyc_provenance,
})
update_tribal_seed()
update_record(ROOT / "data/public-sector/public_sector_source_registry.csv", "source_id", "federal_register_tribes", {
    "parse_status": "577 notice rows preserved: 575 count-included recognized entities plus 2 listed authorized representatives excluded from the separate-Tribe count; four See-reference communities remain count-included",
    "provenance_or_caveat": "The 2026 notice states 575 Tribal entities. The source-faithful 577 rows comprise 575 count-included recognized communities/entities and two Alaska authorized representative entries listed but not counted separately, as clarified in the 2023 BIA notice. Four See-reference communities remain separately counted and are crosswalked to their representatives without merging. Preserve all original rows."
})
append_record(ROOT / "data/public-sector/public_sector_board_test_ledger.csv", "test_id", {
    "test_id": "PSJ-0063",
    "test_date": "2026-11-04",
    "source_id": "nyc_open_data_jobs_kpav_sd4t",
    "official_employer": "City of New York Department of Citywide Administrative Services (DCAS)",
    "official_career_url": "https://www.nyc.gov/html/careers/html/search/search.shtml",
    "board_source_or_api_url": "https://data.cityofnewyork.us/resource/kpav-sd4t.json",
    "final_url": "https://data.cityofnewyork.us/resource/kpav-sd4t.json",
    "vendor": "NYC Open Data / Socrata",
    "tenant": "City of New York dataset kpav-sd4t",
    "fetch_method": "Read-only source probe, 3 pages at offsets 0/1000/2000, 1000 rows max each, 1.1-second intervals, no app token",
    "fetch_result": "HTTP 200; bytes 7258814, 7265641, 4014475; Last-Modified 2026-10-27 19:00:32 GMT",
    "parse_result": "2546 rows; 1322 distinct job_id values; 1211 job_id values repeated; 15 repeated (job_id, posting_type) groups; 10 exact full-payload duplicate groups; not truncated",
    "job_payload_evidence": "Complete JSON objects hashed in memory; exact payload repetitions exist, but equal rows do not prove one requisition. Dataset has no application URL field.",
    "crawl_rules_and_terms_review": "Current robots.txt permits /resource/ and sets Crawl-delay 1; source API guide documents pagination; NYC terms prohibit disruption but do not prohibit this read; interval exceeded crawl delay. Socrata permits unauthenticated simple public queries subject to shared throttling.",
    "schedule_viability": "Three-page bounded read completed; retain 1.1s minimum interval, 429 backoff, and page cap; this does not establish complete feed refresh cadence.",
    "board_verification_status": "current public discovery payload; exact duplicates remain unmerged; application link and source key unresolved; no TalentOS ingestion",
    "limits_or_next_action": "Summary only at data/public-sector/source-snapshots/nyc_jobs_probe_summary_2026-11-04.json; no job rows persisted. Keep internal/external posting types separate. Obtain or verify an official application URL path and confirm source identity semantics before building an adapter."
})
if nyc_adapter_summary:
    append_record(ROOT / "data/public-sector/public_sector_board_test_ledger.csv", "test_id", {
        "test_id": "PSJ-0064",
        "test_date": nyc_adapter_summary["retrieved_at_utc"][:10],
        "source_id": "nyc_open_data_jobs_kpav_sd4t",
        "official_employer": "City of New York Department of Citywide Administrative Services (DCAS)",
        "official_career_url": "https://www.nyc.gov/html/careers/html/search/search.shtml",
        "board_source_or_api_url": "https://data.cityofnewyork.us/resource/kpav-sd4t.json",
        "final_url": "https://data.cityofnewyork.us/resource/kpav-sd4t.json",
        "vendor": "NYC Open Data / Socrata",
        "tenant": "City of New York dataset kpav-sd4t",
        "fetch_method": "Read-only adapter; fetched current robots.txt, dataset metadata, then three sequential pages at offsets 0/1000/2000, max 1000 each; no token; 1.1-second minimum between metadata/API requests",
        "fetch_result": f"HTTP 200; page rows/bytes: {pages_text}; data Last-Modified {nyc_adapter_summary['data_response_last_modified']}; metadata body {nyc_adapter_summary['metadata_response_bytes']} bytes",
        "parse_result": f"{nyc_adapter_summary['records_written']} local discovery records; {nyc_adapter_summary['distinct_source_job_ids']} distinct job_id values; {nyc_adapter_summary['repeated_source_job_id_values']} repeated job_id values; {nyc_adapter_summary['repeated_source_job_id_posting_type_pairs']} repeated (job_id, posting_type) groups; {nyc_adapter_summary['repeated_full_payload_hash_groups']} repeated exact published-payload groups; not truncated",
        "job_payload_evidence": "30-field dataset schema confirmed; internal/external posting types remain separate; application_url blank because no structured application URL exists; no contact field retained; repeated rows and hashes are not collapsed; no Socrata system row ID returned",
        "crawl_rules_and_terms_review": f"Robots fetched in the current run: HTTP {nyc_adapter_summary['robots_status']}; metadata/API paths allowed; Crawl-delay 1 second and adapter used {nyc_adapter_summary['minimum_request_interval_seconds']} seconds. NYC Open Data terms page and FAQ document public use; source/version attribution retained. Terms: {nyc_adapter_summary['source_terms_url']}; FAQ: {nyc_adapter_summary['source_faq_url']}",
        "schedule_viability": "Dataset catalog says weekly update. Bounded 3-page run returned 2546 rows and was not truncated; retain 1.1s minimum interval and 429 backoff. No recurring schedule configured.",
        "board_verification_status": "read-only local discovery adapter; no TalentOS ingestion; duplicate/source identity and official application URL remain unresolved",
        "limits_or_next_action": f"Local output {nyc_adapter_summary['output_file']} (SHA-256 {nyc_adapter_summary['output_sha256']}); summary {nyc_adapter_summary_path.relative_to(ROOT)}. Every retrieval occurrence is kept, but observation IDs are run-specific and no stable Socrata row ID was returned. Do not import until application URL and requisition identity are resolved."
    })
if nyc_adapter_summary and nyc_portal_review:
    append_record(ROOT / "data/public-sector/public_sector_board_test_ledger.csv", "test_id", {
        "test_id": "PSJ-0065",
        "test_date": nyc_portal_review["retrieved_at_utc"][:10],
        "source_id": "nyc_open_data_jobs_kpav_sd4t",
        "official_employer": "City of New York; Department of Citywide Administrative Services (feed publisher)",
        "official_career_url": "https://cityjobs.nyc.gov/",
        "board_source_or_api_url": "https://cityjobs.nyc.gov/robots.txt",
        "final_url": "https://cityjobs.nyc.gov/robots.txt",
        "vendor": "City Jobs NYC; public job portal",
        "tenant": "City of New York external job-search portal",
        "fetch_method": "Fetched robots.txt only. No cityjobs search or posting page was requested by this script; official FAQ and official indexed detail result reviewed separately.",
        "fetch_result": f"HTTP {nyc_portal_review['http_status']}; {nyc_portal_review['robots_body_bytes']} bytes; SHA-256 {nyc_portal_review['robots_body_sha256']}; homepage and known /job/ detail allowed; /jobs?* search route disallowed.",
        "parse_result": "External postings receive the general public portal URL as a starting point only; internal postings retain no public portal URL and are flagged for NYCAPS ESS; direct application URLs remain blank.",
        "job_payload_evidence": "Official City Jobs detail result for Job ID 808403 (Staff Designer – Civic Engagement, posted 2026-10-27) was not present in the local 2,546-row open-data snapshot. This is one observed coverage-gap signal; cause and feed completeness remain unresolved.",
        "crawl_rules_and_terms_review": f"Current robots snapshot {nyc_portal_review['robots_snapshot']}; homepage/detail allowed, search route disallowed. General NYC terms prohibit disruption; NYC Jobs account terms apply to account creation/use. Official FAQ says job seekers can browse public listings without account and current employees use NYCAPS ESS. Terms: {nyc_portal_review['terms_url']}; account terms: {nyc_portal_review['account_terms_url']}; FAQ: {nyc_portal_review['official_faq_url']}",
        "schedule_viability": "No automated search or posting-page fetch made. Public portal can be supplied as a manual starting point only; do not query the robots-disallowed search route.",
        "board_verification_status": "public_portal_entry_for_external_only; internal_ESS; direct_job_URL_unresolved; search_queries_blocked_by_robots",
        "limits_or_next_action": "Official direct-detail example URL: https://cityjobs.nyc.gov/job/staff-designer-civic-engagement-in-manhattan-jid-48716; its page displays Job ID 808403, while the URL uses a different jid value. No approved or robots-permitted stable mapping from dataset job_id to direct URL was found. Keep application_url blank; seek a publisher-documented link field or approved route before building deep links."
    })

doc = ROOT / "docs/PUBLIC_SECTOR_JOB_SOURCE_PROGRAM.md"
text = doc.read_text(encoding="utf-8")
text = text.replace(
    "One municipal open-data job feed (NYC) has been fetched and parsed with a bounded schedule assessed; its incomplete identity/application-link fields keep it at discovery-feed status, outside TalentOS ingestion.",
    "One municipal open-data job feed (NYC) has been fetched and parsed with a bounded schedule assessed; a Montgomery County legacy open-positions API was also reviewed and found stale since 2024. NYC remains discovery-only because identity/application-link fields are incomplete; Montgomery County is not current feed coverage. Both remain outside TalentOS ingestion."
)
text = text.replace(
    "records fifty-nine board candidates or leads, including explicit non-attempts and the NYC payload test with its limits.",
    "records sixty-two board candidates or leads, including explicit non-attempts, the NYC payload test, the stale Montgomery County API check, the WSAC terms gate, and the North Carolina OSHR directory lead."
)
text = text.replace(
    "records sixty-one board candidates or leads, including explicit non-attempts, the NYC payload test, the stale Montgomery County API check, and the WSAC terms gate.",
    "records sixty-two board candidates or leads, including explicit non-attempts, the NYC payload test, the stale Montgomery County API check, the WSAC terms gate, and the North Carolina OSHR directory lead."
)
text = text.replace(
    "records sixty-two board candidates or leads, including explicit non-attempts, the NYC payload test, the stale Montgomery County API check, the WSAC terms gate, and the North Carolina OSHR directory lead.",
    "records sixty-four board candidates or leads, including explicit non-attempts, the NYC payload probe and local adapter run, the stale Montgomery County API check, the WSAC terms gate, and the North Carolina OSHR directory lead."
)
section = "### Montgomery County legacy open-positions API\n\nData.gov catalogs Montgomery County Government’s `MCG Open Positions` Socrata dataset as public and describes it as weekly, but its metadata says it was last updated July 8, 2024. On November 4, 2026, robots.txt allowed API paths and specified a one-second crawl delay, which was observed. The API returned HTTP 200 for the schema and bounded queries. Its aggregate reported 137 rows, with the newest start date July 3, 2024 and newest end date July 12, 2024. The nine fields include vacancy number, title, department, opening count and dates, but no application URL. This is a stale legacy dataset, not a current job feed. County applicant guidance points to GovernmentJobs; that portal remains untested under the existing NEOGOV terms hold. No sample job rows were retained. See the source registry and test ledger for the observation record.\n\n"
anchor = "## Parentage and deduplication\n"
if section not in text:
    text = text.replace(anchor, section + anchor)
wsac_section = "### Washington Counties Job Board (WSAC)\n\nThe Washington State Association of Counties describes its job board as covering local-government opportunities across Washington's 39 counties. Its terms prohibit access by automated or non-human means, including bots and scripts. The board's `robots.txt` endpoint returned HTTP 403, so its crawl rules could not be read. No board page or job payload was fetched; a search-indexed summary displayed 17 listings but is not verified source evidence. Keep this as a discovery-only terms gate. Verify opportunities against each county's official hiring source unless WSAC provides written authorization for machine access.\n\n"
if wsac_section not in text:
    text = text.replace(anchor, wsac_section + anchor)
nc_section = "### North Carolina OSHR local-government job search\n\nThe North Carolina Office of State Human Resources links to vacancies for county social services, public health, and mental-health agencies subject to the State Human Resources Act. Its map groups some public-health counties under regional entities. This is a selected-agency discovery route, not a full county or local-government job directory; no linked map or job source was fetched. Terms and robots rules remain unreviewed, and no job payload was observed. Resolve each linked hiring authority before considering a source test.\n\n"
if nc_section not in text:
    text = text.replace(anchor, nc_section + anchor)
text = text.replace(
    "Expand to local platforms that publish official APIs or terms permitting machine access, one provider at a time, and publish coverage counts by entity class and verification status.",
    "Expand to local platforms that publish official APIs or terms permitting machine access, one provider at a time. Treat the Montgomery County legacy dataset as stale until the publisher refreshes it; keep its current GovernmentJobs portal behind the NEOGOV terms gate. Publish coverage counts by entity class and verification status."
)
text = text.replace(
    "Expand to local platforms with published access policies, one provider at a time.",
    "Expand to local platforms with published access policies, one provider at a time; resolve North Carolina OSHR map-linked agency sources before counting them or testing a feed."
)
doc.write_text(text, encoding="utf-8")
print("Recorded the Montgomery County legacy-feed review.")
