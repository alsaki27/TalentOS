"""Record the Texas Education Agency's curated educator-job-site index.

Only links displayed on the official TEA index are recorded. Destination sites
and job postings are not requested; link targets must pass individual access
and terms review before any visit or automated test.
"""

import csv
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
SOURCE_ID = "texas_tea_educator_job_sites"
TEST_ID = "PSJ-0171"
LEAD_FILE = DATA / "texas_tea_educator_job_site_leads_2026-11-05.csv"

# Exact link labels and visible hosts from TEA's published page. The web
# rendering exposed hostnames, not full paths, so target_url is intentionally
# blank rather than guessing a path from the hostname.
LINKS = [
    ("ESC01", "Region 1 - Edinburg", "Employment Page", "www.esc1.net", ""),
    ("ESC02", "Region 2 - Corpus Christi", "Employment Page", "www.esc2.net", ""),
    ("ESC03", "Region 3 - Victoria", "Employment Page", "www.esc3.net", ""),
    ("ESC04", "Region 4 - Houston", "Employment Page", "www.esc4.net", ""),
    ("ESC05", "Region 5 - Beaumont", "Employment Page", "www.esc5.net", ""),
    ("ESC06", "Region 6 - Huntsville", "Employment Page", "www.esc6.net", ""),
    ("ESC07", "Region 7 - Kilgore", "ESC Consortium", "www.esc6.net", "ESC06-CONSORTIUM"),
    ("ESC07", "Region 7 - Kilgore", "ESC Non Consortium", "jobs.esc7.net", ""),
    ("ESC08", "Region 8 - Mount Pleasant", "Employment Page", "www.reg8.net", ""),
    ("ESC09", "Region 9 - Wichita Falls", "Employment Page", "www.esc9.net", ""),
    ("ESC10", "Region 10 - Richardson", "Teacher Job Network", "www.teacherjobnet.org", ""),
    ("ESC11", "Region 11 - Fort Worth", "Employment Page", "www.esc11.net", ""),
    ("ESC12", "Region 12 - Waco", "Employment Page", "www.esc12.net", ""),
    ("ESC13", "Region 13 - Austin", "Opportunities at School Districts", "www4.esc13.net", ""),
    ("ESC13", "Region 13 - Austin", "Opportunities at Charter Schools", "www4.esc13.net", ""),
    ("ESC14", "Region 14 - Abilene", "Employment Page", "jobboard.esc14.net", ""),
    ("ESC15", "Region 15 - San Angelo", "Employment Page", "www.esc15.net", ""),
    ("ESC16", "Region 16 - Amarillo", "Employment Page", "esc16.schoolspring.com", ""),
    ("ESC17", "Region 17 - Lubbock", "Employment Page", "www.esc17.net", ""),
    ("ESC18", "Region 18 - Midland", "Employment Page", "www.esc18.net", ""),
    ("ESC19", "Region 19 - El Paso", "Employment Page", "www.esc19.net", ""),
    ("ESC20", "Region 20 - San Antonio", "Employment Page", "www.applitrack.com", ""),
    ("TASA", "Texas Association of School Administrators", "Career Center", "careercenter.tasanet.org", ""),
]

# Preserve route-specific reviews in the transcribed TEA lead index. These
# remain source leads, not board-participation or coverage assertions.
REVIEWED_LEAD_OVERRIDES = {
    "TEA-JOBS-01": (
        "login_gated_employment_lead; apps_host_robots_404; testomnihire_candidate_not_accepted_as_production",
        "Official Region One lead says candidates register and log in to view postings. apps.esc1.net robots returned 404; no access permission inferred. Current board route and participants unknown.",
    ),
    "TEA-JOBS-02": (
        "cbats_lead_confirmed; 2025_2026_historical_cohort_17; current_cohort_unknown; page_not_requested",
        "ESC2's latest dated CBATS participant list is 17 school-system employers for 2025-2026; current 2026-2027 cohort unknown. Regional scope of 41 ISDs/7 charters is separate. Five-second crawl delay; no posting page requested.",
    ),
    "TEA-JOBS-03": (
        "two_official_routes_confirmed; board_pages_not_requested; reuse_permission_pending",
        "ESC3 Employment Home links a separate ESC SchoolSpring tenant and a regional district board. Participant denominator unknown; ESC3 robots has a five-second delay; no posting pages requested.",
    ),
    "TEA-JOBS-04": (
        "four_official_route_leads; NTC_robots_timeout; destination_pages_not_requested",
        "ESC4 links SchoolSpring, District Jobs, special-education recruitment, and an NTC career-host candidate. Employer participation and reuse permission unknown; NTC robots timed out.",
    ),
    "TEA-JOBS-05": (
        "placement_service_lead_confirmed; candidate_registration_required; member_count_unknown",
        "ESC5 placement database is for member districts and requires candidate registration to search. Published 39-district/5-charter service scope is not membership. No portal access or registration.",
    ),
    "TEA-JOBS-06": (
        "esc6_employment_route_leads_confirmed; exact_TEA_host_mapping_unknown; five_second_delay",
        "ESC6 has distinct ESC employment and district-employment aggregation leads. TEA exposes only esc6.net and exact link path remains unresolved; no employment pages or postings requested.",
    ),
    "TEA-JOBS-07": (
        "duplicate_ESC06_host_pointer; not_a_verified_Region7_consortium_route",
        "TEA's Region 7 consortium row points to the ESC6 host and is marked as a duplicate; do not count as a separate Region 7 route.",
    ),
    "TEA-JOBS-08": (
        "TEA_host_robots_TLS_failure; official_ESC7_SchoolSpring_route_separate; identity_unresolved",
        "ESC7's official page links region7.schoolspring.com; TEA separately lists jobs.esc7.net, whose robots request failed TLS. Host relationship and participants unknown; no board requested.",
    ),
    "TEA-JOBS-09": (
        "official_nonconsortium_route_lead; directory_46_labels_only; participants_unknown; reuse_pending",
        "Region 8's non-consortium page is an embedded route; 46 unique district labels were counted separately from its district directory. Count is not a stated total or board participant denominator; embedded page not opened.",
    ),
    "TEA-JOBS-10": (
        "ESC9_HR_route_and_named_exception_confirmed; reuse_permission_pending",
        "ESC9 reports 37 districts in its employment scope and names Burkburnett as a separate application route; the residual 36 is potential only, not a verified participant cohort. No board postings requested.",
    ),
    "TEA-JOBS-11": (
        "candidate_portal_robots_disallow_wildcard; host_equivalence_unresolved",
        "Region 10's current TXED Job Network and TEA's Teacher Job Network host relationship remains unverified. app.txedjobnetwork.org robots disallows wildcard access; portal not opened; participants unknown.",
    ),
    "TEA-JOBS-13": (
        "official_ESC12_career_and_nationwide_SchoolSpring_routes_confirmed; PowerSchool_Hire_robots_unavailable; reuse_hold",
        "ESC12's official pages identify a nationwide SchoolSpring board and a separate ESC PowerSchool Hire career route. Its service scope of 77 districts/9 charters is not a participant count. The ESC Hire robots endpoint returned generic HTML rather than directives; no portal or job content was opened.",
    ),
    "TEA-JOBS-16": (
        "active_employer_directory_36_profiles; district_labels_review_only; reuse_permission_pending",
        "ESC14's robots-checked active-employer directory lists 36 profiles (27 ISD/CISD suffix labels and 9 other/unclassified) and 77 aggregate job-count badges. This is a dated active directory, not a unique or complete regional employer denominator; ESC14's own pages report conflicting 42/43 district service counts. Terms contain no explicit content-reuse licence.",
    ),
    "TEA-JOBS-12": (
        "two_official_boards_confirmed; Skyward_robots_404; mixed_nonparticipant_directory_count_only",
        "ESC11 links a Skyward member-school consortium board and a separate ESC SchoolSpring board. Its nonparticipant directory yielded 82 school-like labels/51 URLs but mixes public/private schools; neither count is an employer denominator. No boards or external career pages requested.",
    ),
    "TEA-JOBS-14": (
        "TEA_legacy_host_unresolved; current_jobboard_esc13_net_not_equated",
        "TEA's district-opportunities link displays www4.esc13.net; current Region 13 Job Board is on jobboard.esc13.net. No redirect or link evidence establishes equivalence; current board participants unknown.",
    ),
    "TEA-JOBS-15": (
        "TEA_legacy_host_unresolved; current_charter_board_coverage_unverified",
        "TEA's charter-opportunities link displays www4.esc13.net. The current Region 13 branded board may include charter employers, but coverage is not verified and the old host path is unknown.",
    ),
    "TEA-JOBS-17": (
        "current_district_board_and_ESC_portal_identified; destination_robots_404; no_permission_inferred",
        "ESC15's official employment page links a GoodByeToPaper regional district board and separate Ascender portal for ESC jobs. Both destination robots endpoints returned 404; no portal was opened. Older jobs.esc15.net result is not treated as current.",
    ),
    "TEA-JOBS-19": (
        "active_employer_directory_20_profiles; district_labels_review_only; reuse_permission_pending",
        "ESC17's robots-checked JobBoardHQ directory lists 20 active employer profiles (18 ISD/CISD suffix labels, 2 other/unclassified) and 44 aggregate job-count badges. This dated active directory is not a complete regional or participant denominator; terms do not establish reuse permission.",
    ),
    "TEA-JOBS-20": (
        "two_SchoolSpring_tenants_confirmed; reuse_permission_pending; participants_unknown",
        "ESC18 links separate SchoolSpring tenants for the district consortium and ESC jobs. Consortium postings may include some nonmember districts; no participant denominator is published. Tenant robots files allow paths, but no board page was opened.",
    ),
    "TEA-JOBS-21": (
        "official_ESC19_career_page_confirmed; page_counts_are_observations; reuse_permission_pending",
        "ESC19's official employment page displayed 20 ESC vacancy titles, one UTEP regional vacancy, and 21 external career routes. Counts are page observations, not unique-employer or full-region denominators; no individual route or posting payload was retained. Robots allows the page with a five-second delay; no reuse licence was found.",
    ),
    "TEA-JOBS-22": (
        "TEA_AppliTrack_host_unmatched; current_RedRover_and_UKG_routes_found; UKG_wildcard_block",
        "ESC20 links Red Rover for district/charter jobs and UKG for ESC jobs. HCS advertises a Job Posting Board but its endpoint's relation to Red Rover is unresolved. UKG robots disallows wildcard paths; Red Rover robots returned 404.",
    ),
    "TEA-JOBS-23": (
        "TASA_current_Career_Center_and_Super_Search_routes_confirmed; robots_reviewed; listing_terms_pending",
        "TASA's current Job Search page links the Career Center for non-superintendent education jobs and Super Search for superintendent openings. Career Center robots allows all paths; Super Search robots returned 404. No listing page or posting payload requested; employer coverage and reuse authorization remain unknown.",
    ),
}


def upsert(path: Path, key: str, record: dict[str, str]) -> None:
    with path.open(newline="", encoding="utf-8-sig") as stream:
        rows = list(csv.DictReader(stream))
        fields = list(rows[0])
    for row in rows:
        if row[key] == record[key]:
            row.update(record)
            break
    else:
        rows.append(record)
    with path.open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


fields = [
    "lead_id", "source_id", "region_id", "region_label", "source_link_role",
    "visible_target_host", "exact_target_url", "duplicate_of", "source_page_url",
    "access_review_status", "coverage_limit",
]
with LEAD_FILE.open("w", newline="", encoding="utf-8-sig") as stream:
    writer = csv.DictWriter(stream, fieldnames=fields)
    writer.writeheader()
    for i, (region_id, region_label, link_role, host, duplicate_of) in enumerate(LINKS, 1):
        lead_id = f"TEA-JOBS-{i:02d}"
        access_status, coverage_limit = REVIEWED_LEAD_OVERRIDES.get(
            lead_id,
            (
                "destination_not_requested; robots_and_terms_pending",
                "TEA page links this source; participating districts, job families, and completeness are unknown.",
            ),
        )
        if region_id == "ESC16":
            access_status = "TEA_host_differs_from_current_ESC16_tenant; SchoolSpring_terms_hold; destination_not_requested"
            coverage_limit = "TEA index shows esc16.schoolspring.com, while the current ESC16 employment page links to texasesc16.schoolspring.com; host equivalence and participating districts are unresolved."
        writer.writerow({
            "lead_id": lead_id,
            "source_id": SOURCE_ID,
            "region_id": region_id,
            "region_label": region_label,
            "source_link_role": link_role,
            "visible_target_host": host,
            "exact_target_url": "",
            "duplicate_of": duplicate_of,
            "source_page_url": "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites",
            "access_review_status": access_status,
            "coverage_limit": coverage_limit,
        })

upsert(DATA / "public_sector_source_registry.csv", "source_id", {
    "source_id": SOURCE_ID,
    "scope": "texas_public_education_educator_jobs",
    "source_type": "state_education_job_source_index",
    "official_source_url": "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites",
    "source_vintage": "Texas Education Agency index reviewed 2026-11-05",
    "source_key_or_identifier": "TEA links TASA plus educator job sources for 20 ESC regions; 22 unique link destinations visible, with one duplicate ESC Consortium link",
    "coverage_and_use": "TEA says this page provides educator employment listings for TASA and the 20 Education Service Centers. The regional sources are discovery leads; no employer participation denominator or comprehensive coverage statement is published.",
    "official_employer": "Texas Education Agency (directory publisher); hiring employers vary",
    "official_career_url": "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites",
    "final_url": "",
    "vendor_or_tenant": "Mixed destinations; visible hosts include ESC sites, SchoolSpring, Applitrack, and separate regional job networks",
    "fetch_status": "official_TEA_index_reviewed_via_web; destination_sites_not_requested",
    "parse_status": "22 unique destination links transcribed from 23 link records; one exact duplicate target link retained in lead file",
    "payload_evidence_status": "no_job_payload_observed_or_retained",
    "crawl_rules_status": "TEA index reviewed; each destination robots and terms remain unreviewed; no destination request made",
    "schedule_viability_status": "not_tested; source-specific access path and permission review required per destination",
    "board_verification_status": "state_curated_educator_job_site_index_confirmed; regional destination coverage and feeds_unverified",
    "provenance_or_caveat": "TEA's page describes educator-employment listings for TASA and the 20 ESCs and links regional pages. It does not establish participating-district coverage or all public-school job families. Region 7 has an ESC Consortium link duplicating the Region 6 target plus a non-consortium link; Region 13 separates district and charter opportunities. Full destination href paths were not exposed in the page rendering and are intentionally not guessed. No destination page, terms page, robots file, or job listing was requested.",
})

upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
    "test_id": TEST_ID,
    "test_date": "2026-11-05",
    "source_id": SOURCE_ID,
    "official_employer": "Texas Education Agency (directory publisher); listed hiring employers vary",
    "official_career_url": "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites",
    "board_source_or_api_url": "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites",
    "final_url": "",
    "vendor": "Mixed regional systems; includes SchoolSpring and Applitrack-linked sources",
    "tenant": "TASA and Texas ESC regions; participating district count unknown",
    "fetch_method": "Official TEA index reviewed; no outgoing career-board destination requested",
    "fetch_result": "TEA page lists educator job links for TASA and all 20 ESCs (23 link records, 22 unique targets after one duplicate)",
    "parse_result": "Source link labels, ESC region and visible host recorded; exact URL paths unavailable from page rendering",
    "job_payload_evidence": "No job payload observed or retained",
    "crawl_rules_and_terms_review": "TEA page reviewed; each destination requires separate robots and terms review before any request",
    "schedule_viability": "not tested; no source path approved for scheduled retrieval",
    "board_verification_status": "state-curated directory confirmed; individual boards, employer coverage, and feed availability unverified",
    "limits_or_next_action": "Preserve link records in texas_tea_educator_job_site_leads_2026-11-05.csv. Resolve exact hrefs and destination terms/robots before any destination request. Do not treat 20 ESC regions or 22 links as an employer-coverage denominator; use Census FIPS 48 school-district / education-service-agency rows as the separate government-unit denominator.",
})

snapshot = {
    "source_id": SOURCE_ID,
    "review_date": "2026-11-05",
    "official_source_url": "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites",
    "published_scope": "TEA says the page provides educator employment listings for TASA and the 20 Texas Education Service Centers.",
    "link_record_count": len(LINKS),
    "duplicate_target_records": 1,
    "unique_destination_link_count": len(LINKS) - 1,
    "destination_pages_requested": 0,
    "job_records_retained": 0,
    "exact_hrefs_exposed_by_review": False,
    "coverage_denominator_exposed": False,
    "access_gate": "Review robots and terms individually for each destination; no destination requests until those reviews are complete.",
}
(DATA / "source-snapshots/texas_tea_educator_job_sites_review_2026-11-05.json").write_text(
    json.dumps(snapshot, indent=2) + "\n", encoding="utf-8"
)
print(f"recorded_source={SOURCE_ID}")
print(f"link_records={len(LINKS)}")
print(f"unique_destination_link_count={len(LINKS) - 1}")
print(f"recorded_test={TEST_ID}")
