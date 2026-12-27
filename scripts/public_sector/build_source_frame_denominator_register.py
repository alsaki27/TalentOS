#!/usr/bin/env python3
"""Build a non-additive register of public-employer and job-source denominators."""

from __future__ import annotations

import argparse
import csv
import json
from collections import Counter, defaultdict
from pathlib import Path


DATA = Path("data/public-sector")
OUTPUT = DATA / "public_sector_source_frame_denominators_2026.csv"


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8-sig", newline="") as source:
        return list(csv.DictReader(source))


def has(value: str | None) -> bool:
    return bool((value or "").strip())


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", type=Path, default=DATA)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    data = args.data_dir

    seed_path = data / "public_employer_inventory_seed_2026.csv"
    queue_path = data / "public_employer_discovery_queue_2026.csv"
    seed = read_csv(seed_path)
    queue = read_csv(queue_path)
    active_seed = [row for row in seed if row.get("active_in_source", "").strip().upper() == "Y"]
    if len({row.get("inventory_row_id", "") for row in seed}) != len(seed):
        raise RuntimeError("Census inventory seed has duplicate or blank inventory_row_id values")
    if len({row.get("census_unit_id", "") for row in active_seed}) != len(active_seed):
        raise RuntimeError("Active Census seed has duplicate or blank census_unit_id values")
    if len({row.get("census_unit_id", "") for row in queue}) != len(queue):
        raise RuntimeError("Discovery queue has duplicate or blank census_unit_id values")
    if {row.get("census_unit_id", "") for row in active_seed} != {
        row.get("census_unit_id", "") for row in queue
    }:
        raise RuntimeError("Discovery queue does not cover exactly the active Census seed")

    seed_by_category: dict[str, list[dict[str, str]]] = defaultdict(list)
    queue_by_category: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in seed:
        seed_by_category[row["source_category"]].append(row)
    for row in queue:
        queue_by_category[row["source_category"]].append(row)

    fields = [
        "frame_id", "frame_type", "denominator_unit", "source_record_count",
        "distinct_source_identifier_count", "in_scope_denominator_count",
        "denominator_relationship", "homepage_candidate_or_path_count",
        "first_party_homepage_count", "career_path_count", "secondary_directory_link_count",
        "secondary_directory_link_overlap_count", "automated_feed_test_count", "source_records_observed",
        "source_file", "source_vintage", "access_or_coverage_limit",
    ]
    output: list[dict[str, str | int]] = []

    for category in sorted(seed_by_category):
        source_rows = seed_by_category[category]
        active_rows = [r for r in source_rows if r.get("active_in_source", "").strip().upper() == "Y"]
        queue_rows = queue_by_category[category]
        output.append({
            "frame_id": f"census_gul_2026:{category}",
            "frame_type": "government_unit_inventory",
            "denominator_unit": "active Census Government Units Listing records in this source category",
            "source_record_count": len(source_rows),
            "distinct_source_identifier_count": len({r["census_unit_id"] for r in source_rows}),
            "in_scope_denominator_count": len(active_rows),
            "denominator_relationship": "Disjoint source categories within the Census seed; records are government units, not guaranteed hiring employers.",
            "homepage_candidate_or_path_count": sum(has(r.get("official_homepage_candidate")) for r in queue_rows),
            "first_party_homepage_count": sum(r.get("homepage_candidate_status", "").startswith("first_party_") for r in queue_rows),
            "career_path_count": sum(has(r.get("official_careers_url")) for r in queue_rows),
            "automated_feed_test_count": 0,
            "source_records_observed": "",
            "source_file": f"{seed_path.as_posix()} + {queue_path.as_posix()}",
            "source_vintage": "Census 2026 Government Units Listing; local queue regenerated 2026-11-05",
            "access_or_coverage_limit": "Homepage and career-path counts use the active discovery queue overlay. No county feed was tested; a Census unit does not prove hiring authority or a unique employer.",
        })

    county_rows = [
        row for row in queue
        if row.get("entity_type_label", "").strip().lower() == "county"
        or row.get("entity_type_code", "").strip().lower() == "county"
    ]
    output.append({
        "frame_id": "census_gul_2026:county_subset",
        "frame_type": "derived_government_unit_subset",
        "denominator_unit": "active Census county-type government-unit records",
        "source_record_count": len(county_rows),
        "distinct_source_identifier_count": len({r["census_unit_id"] for r in county_rows}),
        "in_scope_denominator_count": len(county_rows),
        "denominator_relationship": "Subset of census_gul_2026:general_purpose_government; do not add to Census class totals.",
        "homepage_candidate_or_path_count": sum(has(r.get("official_homepage_candidate")) for r in county_rows),
        "first_party_homepage_count": sum(r.get("homepage_candidate_status", "").startswith("first_party_") for r in county_rows),
        "career_path_count": sum(has(r.get("official_careers_url")) for r in county_rows),
        "automated_feed_test_count": 0,
        "source_records_observed": "",
        "source_file": queue_path.as_posix(),
        "source_vintage": "Census 2026 Government Units Listing; local queue regenerated 2026-11-05",
        "access_or_coverage_limit": "County-type subset is based on Census type labels/codes. A county careers URL does not establish that the county is the hiring parent for each posting.",
    })

    mi_review_path = data.parent / "public-sector-coverage/michigan_township_board_discovery_2026-11-05.csv"
    if mi_review_path.exists():
        mi_review = read_csv(mi_review_path)
        mi_townships = [
            row for row in queue
            if row.get("source_category") == "general_purpose_government"
            and row.get("entity_type_label", "").strip().upper() == "TOWNSHIP"
            and row.get("fips_state", "").strip() == "26"
        ]
        if {row["census_unit_id"] for row in mi_townships} != {row["census_unit_id"] for row in mi_review}:
            raise RuntimeError("Michigan township review register does not match the Census FIPS 26 township subset")
        if not all(row.get("census_active_flag") == "Y" for row in mi_review):
            raise RuntimeError("Michigan township review register includes inactive Census rows")
        linked = [row for row in mi_review if has(row.get("county_published_homepage_url"))]
        candidates = [row for row in mi_review if has(row.get("census_homepage_candidate"))]
        overlap = [row for row in linked if has(row.get("census_homepage_candidate"))]
        output.append({
            "frame_id": "census_gul_2026:michigan_township_subset",
            "frame_type": "derived_government_unit_subset",
            "denominator_unit": "active Michigan FIPS 26 General Purpose/TOWNSHIP Census records",
            "source_record_count": len(mi_review),
            "distinct_source_identifier_count": len({row["census_unit_id"] for row in mi_review}),
            "in_scope_denominator_count": len(mi_review),
            "denominator_relationship": "Subset of census_gul_2026:general_purpose_government; do not add to Census class totals or the county subset.",
            "homepage_candidate_or_path_count": len(candidates),
            "first_party_homepage_count": sum(
                row.get("homepage_evidence_status", "").startswith("first_party_")
                for row in mi_review
            ),
            "career_path_count": sum(has(row.get("career_route_url")) for row in mi_review),
            "secondary_directory_link_count": len(linked),
            "secondary_directory_link_overlap_count": len(overlap),
            "automated_feed_test_count": 0,
            "source_records_observed": "",
            "source_file": f"{queue_path.as_posix()} + {mi_review_path.as_posix()}",
            "source_vintage": "Census 2026 Government Units Listing and Michigan township crosswalk reviewed 2026-11-05",
            "access_or_coverage_limit": "The 1,240-record subset uses Census FIPS state 26 and matches the Michigan township register row-for-row. The raw Census state field disagrees with FIPS for at least one township; a state-labeled MI record with FIPS 20 is excluded. The 92 links are county-published leads from seven counties, 54 overlap Census homepage candidates. Ten destinations received robots-first sample review: two township homepages verified, one site identity/control hold, and seven homepages not fetched after robots/request errors or a failed request. No career board is confirmed; Moffatt has a general application form link only, while no employment link was identified on Macon’s reviewed homepage. Terms and automated reuse permission remain unresolved.",
        })

    ca_school_districts = [
        row for row in queue
        if row.get("source_category") == "school_district_or_education_service_agency"
        and row.get("fips_state", "").strip() == "06"
    ]
    if ca_school_districts:
        output.append({
            "frame_id": "census_gul_2026:california_school_district_subset",
            "frame_type": "derived_government_unit_subset",
            "denominator_unit": "active California FIPS 06 Census school-district / education-service-agency records",
            "source_record_count": len(ca_school_districts),
            "distinct_source_identifier_count": len({row["census_unit_id"] for row in ca_school_districts}),
            "in_scope_denominator_count": len(ca_school_districts),
            "denominator_relationship": "Subset of census_gul_2026:school_district_or_education_service_agency; do not add to Census class totals. Census government units are not guaranteed hiring employers.",
            "homepage_candidate_or_path_count": sum(has(row.get("official_homepage_candidate")) for row in ca_school_districts),
            "first_party_homepage_count": sum(row.get("homepage_candidate_status", "").startswith("first_party_") for row in ca_school_districts),
            "career_path_count": sum(has(row.get("official_careers_url")) for row in ca_school_districts),
            "automated_feed_test_count": 0,
            "source_records_observed": "California Department of Education points jobseekers to EdJoin for many local-school job opportunities and also directs users to district contacts; EdJoin participating-employer count and district-level coverage are unknown.",
            "source_file": queue_path.as_posix() + " + data/public-sector/source-snapshots/edjoin_ca_discovery_review_2026-11-05.json",
            "source_vintage": "Census 2026 Government Units Listing; FIPS 06 subset; CDE discovery guidance reviewed 2026-11-05",
            "access_or_coverage_limit": "FIPS 06 is the denominator geography; the 1,002 rows are Census school-district / education-service-agency government-unit records, not a count of verified hiring employers. EdJoin coverage is not established as complete. The active queue has candidate homepages only; no first-party homepage verification, career path, or job-board feed is recorded for this subset. EdJoin robots allows paths, but only its privacy statement was located; no content-reuse terms or licence were established. No board search or listing was requested. CDE's own downloadable-directory disclaimer says records are voluntary/self-reported, may omit or misstate LEAs, and should be used only to contact the LEA; that directory was not downloaded or used as a roster. NCES identifying/linkage data remains on hold.",
        })

        edjoin_path = data / "source-snapshots/edjoin_ca_discovery_review_2026-11-05.json"
        if edjoin_path.exists():
            edjoin = json.loads(edjoin_path.read_text(encoding="utf-8"))
            output.append({
                "frame_id": "edjoin_california_public_education_jobs",
                "frame_type": "state_referenced_education_job_discovery_board",
                "denominator_unit": "one EDJOIN statewide education-job platform; participating employers unknown",
                "source_record_count": 1,
                "distinct_source_identifier_count": 1,
                "in_scope_denominator_count": "",
                "denominator_relationship": "Separate source route; do not treat the California Census school-district subset or CDE's directory size as EDJOIN participants or complete board coverage.",
                "homepage_candidate_or_path_count": 1,
                "first_party_homepage_count": 0,
                "career_path_count": 1,
                "automated_feed_test_count": 0,
                "source_records_observed": "CDE recommends EDJOIN for many local-school job opportunities; EDJOIN identifies CCSESA as owner and San Joaquin County Office of Education as host/maintainer. No participant count was exposed.",
                "source_file": edjoin_path.as_posix(),
                "source_vintage": "CDE and EDJOIN discovery/access review 2026-11-05",
                "access_or_coverage_limit": "EDJOIN robots allows all paths, but a privacy statement is not a content-reuse licence and likely terms URLs returned HTTP 404. No board search or listing requested; reuse authorization and participating-employer denominator remain unknown.",
            })

    tx_school_districts = [
        row for row in queue
        if row.get("source_category") == "school_district_or_education_service_agency"
        and row.get("fips_state", "").strip() == "48"
    ]
    if tx_school_districts:
        tx_job_sites_path = data / "texas_tea_educator_job_site_leads_2026-11-05.csv"
        tx_job_sites = read_csv(tx_job_sites_path) if tx_job_sites_path.exists() else []
        unique_tx_job_sites = [row for row in tx_job_sites if not has(row.get("duplicate_of"))]
        output.append({
            "frame_id": "census_gul_2026:texas_school_district_subset",
            "frame_type": "derived_government_unit_subset",
            "denominator_unit": "active Texas FIPS 48 Census school-district / education-service-agency records",
            "source_record_count": len(tx_school_districts),
            "distinct_source_identifier_count": len({row["census_unit_id"] for row in tx_school_districts}),
            "in_scope_denominator_count": len(tx_school_districts),
            "denominator_relationship": "Subset of census_gul_2026:school_district_or_education_service_agency; do not add to Census class totals. Census government units are not guaranteed hiring employers.",
            "homepage_candidate_or_path_count": sum(has(row.get("official_homepage_candidate")) for row in tx_school_districts),
            "first_party_homepage_count": sum(row.get("homepage_candidate_status", "").startswith("first_party_") for row in tx_school_districts),
            "career_path_count": sum(has(row.get("official_careers_url")) for row in tx_school_districts),
            "secondary_directory_link_count": len(unique_tx_job_sites),
            "secondary_directory_link_overlap_count": "",
            "automated_feed_test_count": 0,
            "source_records_observed": "TEA's educator-job-sites page lists TASA and sources for all 20 ESC regions: 23 published link records, 22 unique destinations after one duplicated Region 6/7 consortium link. Regional district participation and coverage are unknown.",
            "source_file": queue_path.as_posix() + " + " + tx_job_sites_path.as_posix(),
            "source_vintage": "Census 2026 Government Units Listing; FIPS 48 subset; TEA job-site index reviewed 2026-11-05",
            "access_or_coverage_limit": "FIPS 48 is the denominator geography; the Census rows are government units, not verified hiring employers. The TEA index covers educator-job discovery routes for TASA and the 20 ESCs but exposes no participating-employer count. The active queue has unverified homepage candidates only, no first-party homepage verifications or recorded careers paths. Outbound destination robots and terms remain unreviewed; no destination pages or job records were requested. NCES identifying/linkage data remains on hold.",
        })

    esc16_snapshot_path = data / "source-snapshots/texas_esc16_school_jobs_access_review_2026-11-05.json"
    if esc16_snapshot_path.exists():
        esc16_snapshot = json.loads(esc16_snapshot_path.read_text(encoding="utf-8"))
        service_region = esc16_snapshot["reported_service_region"]
        service_units = service_region["total_reported_units"]
        output.append({
            "frame_id": "texas_esc16_reported_school_service_scope",
            "frame_type": "publisher_reported_regional_education_service_scope",
            "denominator_unit": "public school districts and charter schools served by ESC Region 16, as reported by ESC16",
            "source_record_count": 1,
            "distinct_source_identifier_count": "",
            "in_scope_denominator_count": service_units,
            "denominator_relationship": "60 public school districts plus 3 charter schools are a source-reported service-region scope, not a verified SchoolSpring participant or employer denominator; do not add to Texas Census counts.",
            "homepage_candidate_or_path_count": 1,
            "first_party_homepage_count": 1,
            "career_path_count": 1,
            "automated_feed_test_count": 0,
            "source_records_observed": "ESC16 employment page has separate district and ESC job tiles that both link to one SchoolSpring tenant. The previously indexed district roster had 61 ISD and 5 charter/academy entries, but its live path returned HTTP 404 and that stale list was excluded.",
            "source_file": esc16_snapshot_path.as_posix(),
            "source_vintage": "ESC Region 16 official employment and about pages reviewed 2026-11-05",
            "access_or_coverage_limit": "The 63-unit count is an aggregate service-area figure without a current stable-ID roster. A cached district list conflicts with the stated total and its live page is unavailable. Job-board participation is unknown; SchoolSpring terms require personal/noncommercial use and prohibit redistribution without written approval, with current tenant-specific applicability unresolved. No postings were requested or retained.",
        })

    esc14_snapshot_path = data / "source-snapshots/texas_esc14_active_employers_review_2026-11-05.json"
    if esc14_snapshot_path.exists():
        esc14 = json.loads(esc14_snapshot_path.read_text(encoding="utf-8"))
        esc14_employers_path = data / "texas_esc14_active_employers_2026-11-05.csv"
        esc14_candidates_path = data / "texas_esc14_census_crosswalk_candidates_2026-11-05.csv"
        esc14_employers = read_csv(esc14_employers_path)
        esc14_candidates = read_csv(esc14_candidates_path)
        district_profiles = [
            row for row in esc14_employers
            if row.get("district_type_label_candidate") == "school_district_label"
        ]
        output.append({
            "frame_id": "texas_esc14_active_employer_directory_2026-11-05",
            "frame_type": "source_specific_active_employer_directory_snapshot",
            "denominator_unit": "employer profiles with at least one displayed active job in the Region 14 board directory at retrieval",
            "source_record_count": len(esc14_employers),
            "distinct_source_identifier_count": len({row["employer_profile_id"] for row in esc14_employers}),
            "in_scope_denominator_count": len(esc14_employers),
            "denominator_relationship": "Snapshot of one board's active directory only; not additive to Texas Census unit frames or the board's regional service scope, and not a full board-participant denominator.",
            "homepage_candidate_or_path_count": len(esc14_employers),
            "first_party_homepage_count": 1,
            "career_path_count": 1,
            "automated_feed_test_count": 0,
            "source_records_observed": f"Directory showed {esc14['directory_displayed_job_count_sum']} aggregate job-count badges across the {len(esc14_employers)} profiles; individual job pages were not requested or retained. Board home reports 42 districts served while the main ESC14 homepage reports 43.",
            "source_file": esc14_employers_path.as_posix() + " + " + esc14_snapshot_path.as_posix(),
            "source_vintage": "Region 14 board employer directory retrieved 2026-11-05",
            "access_or_coverage_limit": "The 36-profile frame consists only of employers displaying at least one job on the retrieval date. Twenty-seven labels end in ISD/CISD; these are name-type leads, not accepted legal-employer matches. Nine remaining profiles are unclassified. Terms review found no content-reuse licence or explicit automated-access permission; no individual job content was collected and recurring job-content collection is not cleared.",
        })
        output.append({
            "frame_id": "texas_esc14_district_label_subset_2026-11-05",
            "frame_type": "derived_source_employer_directory_subset",
            "denominator_unit": "active Region 14 board employer profiles whose displayed names end in ISD/CISD",
            "source_record_count": len(district_profiles),
            "distinct_source_identifier_count": len({row["employer_profile_id"] for row in district_profiles}),
            "in_scope_denominator_count": len(district_profiles),
            "denominator_relationship": "Subset of texas_esc14_active_employer_directory_2026-11-05; do not add to that frame. Labels are not verified legal identities or a complete count of participating school districts.",
            "homepage_candidate_or_path_count": len(district_profiles),
            "first_party_homepage_count": 0,
            "career_path_count": 0,
            "automated_feed_test_count": 0,
            "source_records_observed": f"{len(esc14_candidates)} normalized-name-key candidates against the Texas Census school-unit queue; candidate review only, accepted employer matches=0.",
            "source_file": esc14_candidates_path.as_posix(),
            "source_vintage": "Region 14 board active directory and Texas Census queue, 2026-11-05",
            "access_or_coverage_limit": "The normalized key removes school-district suffix tokens and numeric tokens; every candidate requires source-by-source legal identity review. No employer profile was opened and no Census employer identity was accepted or merged.",
        })

    esc15_snapshot_path = data / "source-snapshots/texas_esc15_job_board_gate_2026-11-05.json"
    if esc15_snapshot_path.exists():
        esc15 = json.loads(esc15_snapshot_path.read_text(encoding="utf-8"))
        output.append({
            "frame_id": esc15["source_id"],
            "frame_type": "official_regional_education_job_board_lead",
            "denominator_unit": "one officially linked ESC15 board source; participating employers not enumerated",
            "source_record_count": 1,
            "distinct_source_identifier_count": 1,
            "in_scope_denominator_count": "",
            "denominator_relationship": "Source lead only; the count of one is the board source, not an employer count. Not additive to Texas Census government-unit frames or ESC service scope.",
            "homepage_candidate_or_path_count": 1,
            "first_party_homepage_count": 1,
            "career_path_count": 1,
            "automated_feed_test_count": 0,
            "source_records_observed": "Official ESC15 employment page links a regional district job board operated by Goodbye To Paper. The participating-employer denominator was not established.",
            "source_file": esc15_snapshot_path.as_posix(),
            "source_vintage": "Official ESC15 employment page and board access-gate review 2026-11-05",
            "access_or_coverage_limit": "One sparse board-root extraction was opened via the web tool. Robots returned 404, terms routes returned 404, and the privacy page was generic placeholder text. No job search or detail URL was requested; automated access and reuse remain on hold.",
        })

    esc13_snapshot_path = data / "source-snapshots/texas_esc13_source_scope_gate_2026-11-05.json"
    if esc13_snapshot_path.exists():
        esc13 = json.loads(esc13_snapshot_path.read_text(encoding="utf-8"))
        esc13_scope = esc13["publisher_reported_service_scope"]
        for key, label, count in [
            ("school_districts", "school districts", esc13_scope["school_districts"]),
            ("charter_schools", "charter schools", esc13_scope["charter_schools"]),
            ("higher_education_institutions", "higher-education institutions", esc13_scope["higher_education_institutions"]),
        ]:
            output.append({
                "frame_id": f"texas_esc13_reported_{key}_scope",
                "frame_type": "publisher_reported_regional_service_scope",
                "denominator_unit": f"ESC13-published count of {label} in the Region 13 service area",
                "source_record_count": 1,
                "distinct_source_identifier_count": "",
                "in_scope_denominator_count": count,
                "denominator_relationship": "Publisher-reported regional service-scope count only; not a verified count of current legal entities, hiring employers, or participating board employers. Do not add to Texas Census frames or another ESC source.",
                "homepage_candidate_or_path_count": 1,
                "first_party_homepage_count": 1,
                "career_path_count": 1,
                "automated_feed_test_count": 0,
                "source_records_observed": "TEA links ESC13 for district and charter job opportunities. ESC13's Website Terms of Service permit personal, non-commercial transitory viewing and prohibit copying, public display, transfer, and mirroring; no entity roster was retained.",
                "source_file": esc13_snapshot_path.as_posix(),
                "source_vintage": "TEA and ESC13 official pages and terms reviewed 2026-11-05",
                "access_or_coverage_limit": "No entity-level roster or career-link destination was copied. The regional scope does not establish a shared board or participant count. Systematic extraction and content reuse require an authorized basis under the published terms.",
            })

    esc17_snapshot_path = data / "source-snapshots/texas_esc17_active_employers_review_2026-11-05.json"
    if esc17_snapshot_path.exists():
        esc17 = json.loads(esc17_snapshot_path.read_text(encoding="utf-8"))
        esc17_employers_path = data / "texas_esc17_active_employers_2026-11-05.csv"
        esc17_candidates_path = data / "texas_esc17_census_crosswalk_candidates_2026-11-05.csv"
        esc17_employers = read_csv(esc17_employers_path)
        esc17_candidates = read_csv(esc17_candidates_path)
        district_profiles = [row for row in esc17_employers if row.get("district_type_label_candidate") == "school_district_label"]
        output.append({
            "frame_id": "texas_esc17_active_employer_directory_2026-11-05",
            "frame_type": "source_specific_active_employer_directory_snapshot",
            "denominator_unit": "employer profiles with at least one displayed active job in the ESC17 board directory at retrieval",
            "source_record_count": len(esc17_employers),
            "distinct_source_identifier_count": len({row["employer_profile_id"] for row in esc17_employers}),
            "in_scope_denominator_count": len(esc17_employers),
            "denominator_relationship": "Snapshot of one board's active directory only; not additive to Texas Census unit frames or a Region 17 service-area count, and not a full board-participant denominator.",
            "homepage_candidate_or_path_count": len(esc17_employers),
            "first_party_homepage_count": 1,
            "career_path_count": 1,
            "automated_feed_test_count": 0,
            "source_records_observed": f"Directory showed {esc17['directory_displayed_job_count_sum']} aggregate job-count badges across {len(esc17_employers)} active employer profiles; individual job pages were not requested or retained.",
            "source_file": esc17_employers_path.as_posix() + " + " + esc17_snapshot_path.as_posix(),
            "source_vintage": "Region 17 JobBoardHQ active employer directory retrieved 2026-11-05",
            "access_or_coverage_limit": "The snapshot includes only profiles displaying at least one job on retrieval date. {district_profiles} labels end in ISD/CISD; these are name-type leads, not accepted legal-employer matches. ESC17's official member-site directory has broader, distinct coverage. No explicit reuse licence was found; recurring posting-content collection is not cleared.".format(district_profiles=len(district_profiles)),
        })
        output.append({
            "frame_id": "texas_esc17_district_label_subset_2026-11-05",
            "frame_type": "derived_source_employer_directory_subset",
            "denominator_unit": "active ESC17 board profiles whose displayed names end in ISD/CISD",
            "source_record_count": len(district_profiles),
            "distinct_source_identifier_count": len({row["employer_profile_id"] for row in district_profiles}),
            "in_scope_denominator_count": len(district_profiles),
            "denominator_relationship": "Subset of texas_esc17_active_employer_directory_2026-11-05; do not add to that frame. Labels are not verified legal identities or a complete count of Region 17 districts participating in the board.",
            "homepage_candidate_or_path_count": len(district_profiles),
            "first_party_homepage_count": 0,
            "career_path_count": 0,
            "automated_feed_test_count": 0,
            "source_records_observed": f"{len(esc17_candidates)} normalized-name-key candidates against the Texas Census school-unit queue; candidate review only, accepted employer matches=0.",
            "source_file": esc17_candidates_path.as_posix(),
            "source_vintage": "Region 17 board active directory and Texas Census queue, 2026-11-05",
            "access_or_coverage_limit": "The normalized key removes school-district suffix tokens and numeric tokens; every candidate requires source-by-source legal identity review. No employer profile was opened and no Census employer identity was accepted or merged.",
        })

    esc18_snapshot_path = data / "source-snapshots/texas_esc18_schoolspring_gate_2026-11-05.json"
    if esc18_snapshot_path.exists():
        esc18 = json.loads(esc18_snapshot_path.read_text(encoding="utf-8"))
        for source in esc18["source_routes"]:
            output.append({
                "frame_id": source["source_id"],
                "frame_type": "official_regional_education_job_board_lead",
                "denominator_unit": "one ESC18-linked SchoolSpring tenant; participating employers not enumerated",
                "source_record_count": 1,
                "distinct_source_identifier_count": 1,
                "in_scope_denominator_count": "",
                "denominator_relationship": "Source lead only; count of one is the tenant route, not an employer count. The two Region 18 tenants are distinct and may have overlapping coverage; do not add them or infer coverage from region scope.",
                "homepage_candidate_or_path_count": 1,
                "first_party_homepage_count": 1,
                "career_path_count": 1,
                "automated_feed_test_count": 0,
                "source_records_observed": esc18["official_page_scope"],
                "source_file": esc18_snapshot_path.as_posix(),
                "source_vintage": "ESC18 official job-board page and SchoolSpring access-gate review 2026-11-05",
                "access_or_coverage_limit": "Both tenant robots files allow the checked paths, but tenant-specific terms endpoints returned JavaScript shells. General SchoolSpring terms restrict reproduction and redistribution without written approval. No board content or employer roster was requested; job-content collection is on hold.",
            })

    esc19_snapshot_path = data / "source-snapshots/texas_esc19_career_page_review_2026-11-05.json"
    if esc19_snapshot_path.exists():
        esc19 = json.loads(esc19_snapshot_path.read_text(encoding="utf-8"))
        routes = esc19["visible_external_career_route_counts"]
        vacancies = esc19["visible_opening_counts_on_reviewed_page"]
        output.append({
            "frame_id": "texas_esc19_external_career_route_observation_2026-11-05",
            "frame_type": "official_career_route_directory_observation",
            "denominator_unit": "external career-route links displayed on one ESC19 employment page",
            "source_record_count": routes["total_routes"],
            "distinct_source_identifier_count": "",
            "in_scope_denominator_count": "",
            "denominator_relationship": "Link observations only; not a unique public-employer or Region 19 service-scope denominator. Route types and destination identity are not fully reconciled.",
            "homepage_candidate_or_path_count": routes["total_routes"],
            "first_party_homepage_count": 1,
            "career_path_count": routes["total_routes"],
            "automated_feed_test_count": 0,
            "source_records_observed": f"{routes['District_Job_Openings_section']} links appear under District Job Openings, {routes['Other_Job_Openings_section']} under Other Job Openings, and {routes['regional_UTEP_route']} is a UTEP regional route.",
            "source_file": esc19_snapshot_path.as_posix(),
            "source_vintage": "ESC19 official employment page reviewed 2026-11-05",
            "access_or_coverage_limit": "No individual organization names or URLs retained. The page is not proven complete for Region 19 districts, charters, or other education employers. Its robots rules allow this page with a five-second crawl delay; no separate content-reuse licence was located.",
        })
        output.append({
            "frame_id": "texas_esc19_visible_vacancy_title_observation_2026-11-05",
            "frame_type": "official_career_page_vacancy_observation",
            "denominator_unit": "vacancy-title cards visible on the ESC19 employment page at review",
            "source_record_count": vacancies["ESC19_vacancy_titles"] + vacancies["UTEP_regional_vacancy_titles"],
            "distinct_source_identifier_count": "",
            "in_scope_denominator_count": "",
            "denominator_relationship": "Page observation only; titles are not verified unique requisitions, active vacancy records, or employers, and may change without notice.",
            "homepage_candidate_or_path_count": 1,
            "first_party_homepage_count": 1,
            "career_path_count": 1,
            "automated_feed_test_count": 0,
            "source_records_observed": f"{vacancies['ESC19_vacancy_titles']} ESC19 vacancy titles and {vacancies['UTEP_regional_vacancy_titles']} UTEP regional vacancy title were visible; individual titles and descriptions were not retained.",
            "source_file": esc19_snapshot_path.as_posix(),
            "source_vintage": "ESC19 official employment page reviewed 2026-11-05",
            "access_or_coverage_limit": "Displayed vacancy cards were not deduplicated or independently validated for current status. No requisition IDs, application routes, individual details, or feed permission were established.",
        })

    esc20_snapshot_path = data / "source-snapshots/texas_esc20_career_routes_2026-11-05.json"
    if esc20_snapshot_path.exists():
        esc20 = json.loads(esc20_snapshot_path.read_text(encoding="utf-8"))
        for source in esc20["source_routes"]:
            is_esc_only = source["source_id"] == "texas_esc20_esc_employment_system"
            output.append({
                "frame_id": source["source_id"],
                "frame_type": "official_education_career_route_lead",
                "denominator_unit": "one confirmed ESC20 employing organization" if is_esc_only else "one officially linked shared district/charter career-board route; participating employers not enumerated",
                "source_record_count": 1,
                "distinct_source_identifier_count": 1,
                "in_scope_denominator_count": 1 if is_esc_only else "",
                "denominator_relationship": "One first-party career route for the single named regional education service center employer; not additive to Region 20 district/charter frames." if is_esc_only else "Source lead only; one is the shared-board route, not an employer count. Participation and overlap with other Region 20 routes are unknown.",
                "homepage_candidate_or_path_count": 1,
                "first_party_homepage_count": 1,
                "career_path_count": 1,
                "automated_feed_test_count": 0,
                "source_records_observed": source["career_path"],
                "source_file": esc20_snapshot_path.as_posix(),
                "source_vintage": "ESC20 official career routes and terms reviewed 2026-11-05",
                "access_or_coverage_limit": "ESC20 Terms of Use require prior permission to copy or distribute site materials, and route-specific automated access is unresolved. Red Rover robots returned 404; the shared-board employer denominator remains unknown. No job content was requested or retained.",
            })

    esc12_snapshot_path = data / "source-snapshots/texas_esc12_schoolspring_review_2026-11-05.json"
    if esc12_snapshot_path.exists():
        esc12 = json.loads(esc12_snapshot_path.read_text(encoding="utf-8"))
        for source in esc12["source_routes"]:
            is_esc_only = source["source_id"] == "texas_esc12_esc_employment_system"
            output.append({
                "frame_id": source["source_id"],
                "frame_type": "official_education_career_route_lead",
                "denominator_unit": "one confirmed ESC12 employing organization" if is_esc_only else "one officially linked nationwide SchoolSpring board route; participating employers not enumerated",
                "source_record_count": 1,
                "distinct_source_identifier_count": 1,
                "in_scope_denominator_count": 1 if is_esc_only else "",
                "denominator_relationship": "One first-party career route for the single named regional education service center employer; not additive to Region 12 district/charter frames." if is_esc_only else "Source lead only; one is the shared-board route, not an employer count. Its reported Region 12 service scope is separate, and the nationwide board does not disclose participants.",
                "homepage_candidate_or_path_count": 1,
                "first_party_homepage_count": 1,
                "career_path_count": 1,
                "automated_feed_test_count": 0,
                "source_records_observed": source["coverage"],
                "source_file": esc12_snapshot_path.as_posix(),
                "source_vintage": "ESC12 official career pages, service scope, and access reviewed 2026-11-05",
                "access_or_coverage_limit": "The regional scope report lists 77 school districts and 9 charter schools, but these are not verified SchoolSpring participants. The tenant terms response was a JavaScript shell; published SchoolSpring terms restrict reproduction and redistribution without written consent. No job content was requested.",
            })
        service = esc12["reported_service_scope"]
        output.append({
            "frame_id": "texas_esc12_reported_school_service_scope_2026-11-05",
            "frame_type": "regional_education_service_scope",
            "denominator_unit": "school districts and charter schools reported served by ESC Region 12",
            "source_record_count": service["school_districts"] + service["charter_schools"],
            "distinct_source_identifier_count": "",
            "in_scope_denominator_count": service["school_districts"] + service["charter_schools"],
            "denominator_relationship": "Publisher-reported Region 12 service scope only, not a verified current-legal-entity or SchoolSpring participant denominator; do not add to Texas Census records or other ESC scopes.",
            "homepage_candidate_or_path_count": "",
            "first_party_homepage_count": 1,
            "career_path_count": 0,
            "automated_feed_test_count": 0,
            "source_records_observed": f"ESC12 reports {service['school_districts']} school districts and {service['charter_schools']} charter schools across {service['counties']} counties.",
            "source_file": esc12_snapshot_path.as_posix(),
            "source_vintage": "ESC12 Who We Serve page reviewed 2026-11-05",
            "access_or_coverage_limit": "Aggregate service-scope count only; no roster or current entity reconciliation retained. These 86 organizations are not asserted to post on the ESC12 nationwide SchoolSpring board.",
        })

    esc11_snapshot_path = data / "source-snapshots/texas_esc11_consortium_access_2026-11-05.json"
    if esc11_snapshot_path.exists():
        esc11 = json.loads(esc11_snapshot_path.read_text(encoding="utf-8"))
        for source in esc11["source_routes"]:
            output.append({
                "frame_id": source["source_id"],
                "frame_type": "official_regional_education_job_source_lead",
                "denominator_unit": "one officially linked consortium job-board route" if source["source_id"] == "texas_esc11_consortium_school_job_board" else "one official nonparticipant career-link directory route, disallowed by robots",
                "source_record_count": 1,
                "distinct_source_identifier_count": 1,
                "in_scope_denominator_count": "",
                "denominator_relationship": "Source lead only; route count is not an employer count. ESC11 reported service scope is separately framed; consortium participants are not enumerated." if source["source_id"] == "texas_esc11_consortium_school_job_board" else "Source lead only; one directory route is not a count of nonparticipating employers. The route is explicitly disallowed by ESC11 robots and was not fetched.",
                "homepage_candidate_or_path_count": 1,
                "first_party_homepage_count": 1,
                "career_path_count": 1,
                "automated_feed_test_count": 0,
                "source_records_observed": source["coverage"],
                "source_file": esc11_snapshot_path.as_posix(),
                "source_vintage": "ESC11 official career/scope pages and access review 2026-11-05",
                "access_or_coverage_limit": "ESC11 robots specifies a five-second crawl delay and disallows the nonparticipant directory path. The SchoolSpring tenant robots file is permissive, but its terms response is a JavaScript shell and general SchoolSpring terms restrict reproduction/redistribution without written approval. No listings were requested.",
            })
        service = esc11["reported_service_scope"]
        service_total = service["public_school_districts"] + service["charter_leas"]
        output.append({
            "frame_id": "texas_esc11_reported_public_school_service_scope_2026-11-05",
            "frame_type": "regional_education_service_scope",
            "denominator_unit": "public school districts and public charter LEAs reported served by ESC Region 11",
            "source_record_count": service_total,
            "distinct_source_identifier_count": "",
            "in_scope_denominator_count": service_total,
            "denominator_relationship": "Publisher-reported service scope only, not a verified current-legal-employer or consortium participant denominator; do not add to Texas Census records or another ESC scope.",
            "homepage_candidate_or_path_count": "",
            "first_party_homepage_count": 1,
            "career_path_count": 0,
            "automated_feed_test_count": 0,
            "source_records_observed": f"ESC11 reports {service['public_school_districts']} public school districts and {service['charter_leas']} public charter LEAs. Its careers page says some districts/charters do not participate in the consortium board.",
            "source_file": esc11_snapshot_path.as_posix(),
            "source_vintage": "ESC11 Public Schools and Charter Schools pages reviewed 2026-11-05",
            "access_or_coverage_limit": "Counts are publisher-reported aggregate scope only; no entity roster was captured. Board participation is unknown, and the official nonparticipant career-link directory is robots-disallowed.",
        })

    esc10_snapshot_path = data / "source-snapshots/texas_esc10_txed_job_network_gate_2026-11-05.json"
    if esc10_snapshot_path.exists():
        esc10 = json.loads(esc10_snapshot_path.read_text(encoding="utf-8"))
        output.append({
            "frame_id": "texas_esc10_txed_job_network",
            "frame_type": "official_regional_education_job_board_lead",
            "denominator_unit": "one Region 10/TEA candidate educator-job network route; participating employers not enumerated",
            "source_record_count": 1,
            "distinct_source_identifier_count": 1,
            "in_scope_denominator_count": "",
            "denominator_relationship": "Source lead only; one candidate route is not an employer count. TEA's Teacher Job Network lead and Region 10's TXED Job Network brand have not been tied to the same portal host through an official redirect or outbound link.",
            "homepage_candidate_or_path_count": 1,
            "first_party_homepage_count": 1,
            "career_path_count": 1,
            "automated_feed_test_count": 0,
            "source_records_observed": esc10["official_program_scope"],
            "source_file": esc10_snapshot_path.as_posix(),
            "source_vintage": "TEA and Region 10 official route/access review 2026-11-05",
            "access_or_coverage_limit": "Candidate app robots file disallows all paths for wildcard user agents and permits Googlebot only. No portal request or job payload was made. The TEA-listed teacherjobnet.org robots request failed TLS; neither result establishes collection permission.",
        })

    esc9_snapshot_path = data / "source-snapshots/texas_esc9_hr_cooperative_review_2026-11-05.json"
    if esc9_snapshot_path.exists():
        esc9 = json.loads(esc9_snapshot_path.read_text(encoding="utf-8"))
        for source in esc9["source_routes"]:
            is_burkburnett = source["source_id"] == "texas_esc9_burkburnett_skyward_career_route"
            is_esc_only = source["source_id"] == "texas_esc9_esc_applitrack_employment_system"
            output.append({
                "frame_id": source["source_id"],
                "frame_type": "official_education_career_route_lead",
                "denominator_unit": "one named public school district with a separately linked Skyward application route" if is_burkburnett else "one official ESC9 AppliTrack route; employer participation not enumerated" if not is_esc_only else "one confirmed ESC9 employing organization",
                "source_record_count": 1,
                "distinct_source_identifier_count": 1,
                "in_scope_denominator_count": 1 if (is_burkburnett or is_esc_only) else "",
                "denominator_relationship": "One named separate-system district path; member of ESC9's reported 37-district scope, not additive to that scope." if is_burkburnett else "Source lead only; route count is not an employer count. The potential 36-district residual is framed separately and is not a verified AppliTrack participant denominator." if not is_esc_only else "One first-party career route for the named ESC9 employer; not additive to the regional district service frame.",
                "homepage_candidate_or_path_count": 1,
                "first_party_homepage_count": 1,
                "career_path_count": 1,
                "automated_feed_test_count": 0,
                "source_records_observed": source["coverage"],
                "source_file": esc9_snapshot_path.as_posix(),
                "source_vintage": "ESC9 official employment/HR cooperative pages reviewed 2026-11-05",
                "access_or_coverage_limit": "ESC9 robots specifies a five-second delay and allows the reviewed career paths. AppliTrack robots disallows its admin path only, while Skyward robots returned 404. No external posting page or job payload was requested; reuse permission remains unresolved.",
            })
        district_scope = esc9["reported_public_district_scope"]
        output.append({
            "frame_id": "texas_esc9_reported_public_district_service_scope_2026-11-05",
            "frame_type": "regional_education_service_scope",
            "denominator_unit": "public school districts in the ESC9 regional employment scope",
            "source_record_count": district_scope,
            "distinct_source_identifier_count": "",
            "in_scope_denominator_count": district_scope,
            "denominator_relationship": "Publisher-reported regional district scope, not a verified legal-employer roster or AppliTrack participant denominator; do not add to Texas Census records or another ESC scope.",
            "homepage_candidate_or_path_count": "",
            "first_party_homepage_count": 1,
            "career_path_count": 0,
            "automated_feed_test_count": 0,
            "source_records_observed": "ESC9 reports 37 public school districts in its employment scope; its district-employment page names Burkburnett ISD as using a separate application system.",
            "source_file": esc9_snapshot_path.as_posix(),
            "source_vintage": "ESC9 official employment pages reviewed 2026-11-05",
            "access_or_coverage_limit": "Aggregate publisher-reported scope only; full entity roster was not retained, and one named district uses a separate application route.",
        })
        output.append({
            "frame_id": "texas_esc9_potential_hr_cooperative_residual_2026-11-05",
            "frame_type": "derived_potential_regional_board_cohort",
            "denominator_unit": "ESC9 reported public school districts other than the named Burkburnett ISD exception",
            "source_record_count": esc9["potential_district_cooperative_residual"],
            "distinct_source_identifier_count": "",
            "in_scope_denominator_count": esc9["potential_district_cooperative_residual"],
            "denominator_relationship": "Arithmetic residual 37 reported district scope minus one named separate-system exception. This is a potential cooperative cohort, not an enumerated or verified board-participant count.",
            "homepage_candidate_or_path_count": "",
            "first_party_homepage_count": 1,
            "career_path_count": 1,
            "automated_feed_test_count": 0,
            "source_records_observed": esc9["potential_residual_basis"],
            "source_file": esc9_snapshot_path.as_posix(),
            "source_vintage": "ESC9 official employment pages reviewed 2026-11-05",
            "access_or_coverage_limit": "No district names, unique employer identities, current participation records, active job counts, or board-feed permissions were established. Do not report the residual as verified board coverage.",
        })

    esc8_snapshot_path = data / "source-snapshots/texas_esc8_nonconsortium_jobs_review_2026-11-05.json"
    if esc8_snapshot_path.exists():
        esc8 = json.loads(esc8_snapshot_path.read_text(encoding="utf-8"))
        output.append({
            "frame_id": "texas_esc8_nonconsortium_job_postings",
            "frame_type": "official_education_career_route_lead",
            "denominator_unit": "one official Region 8 non-consortium job-page route; participants unknown",
            "source_record_count": 1,
            "distinct_source_identifier_count": 1,
            "in_scope_denominator_count": "",
            "denominator_relationship": "One official career-route lead only; the publisher directory count is reported as a separate frame and does not establish board participation.",
            "homepage_candidate_or_path_count": 1,
            "first_party_homepage_count": 1,
            "career_path_count": 1,
            "automated_feed_test_count": 0,
            "source_records_observed": esc8["route_status"],
            "source_file": esc8_snapshot_path.as_posix(),
            "source_vintage": "TEA and Region 8 official route/access review 2026-11-05",
            "access_or_coverage_limit": "Region 8 robots allows the official route for wildcard agents except lightbox query paths, but reuse permission is unresolved. The embedded job page/provider was not requested. Participating employers and completeness are unknown.",
        })
        output.append({
            "frame_id": "texas_esc8_publisher_district_directory_2026-11-05",
            "frame_type": "regional_education_service_directory",
            "denominator_unit": "unique district heading labels counted on the Region 8 Districts We Serve page",
            "source_record_count": esc8["district_directory_label_count"],
            "distinct_source_identifier_count": esc8["district_directory_label_count"],
            "in_scope_denominator_count": "",
            "denominator_relationship": "Locally computed publisher-directory label count; Region 8 does not state this total on the page. Not a board participant or legal-employer denominator and not additive to Census or other ESC frames.",
            "homepage_candidate_or_path_count": "",
            "first_party_homepage_count": 1,
            "career_path_count": 0,
            "automated_feed_test_count": 0,
            "source_records_observed": esc8["district_directory_count_method"],
            "source_file": esc8_snapshot_path.as_posix(),
            "source_vintage": "Region 8 official district directory reviewed 2026-11-05",
            "access_or_coverage_limit": "Only the aggregate count and page hash were retained; no directory entry data or job content retained. Label count does not establish unique legal-employer completeness or non-consortium board participation.",
        })

    esc7_snapshot_path = data / "source-snapshots/texas_esc7_job_board_routes_2026-11-05.json"
    if esc7_snapshot_path.exists():
        esc7 = json.loads(esc7_snapshot_path.read_text(encoding="utf-8"))
        output.extend([
            {
                "frame_id": "texas_esc7_official_schoolspring_board",
                "frame_type": "official_education_career_route_lead",
                "denominator_unit": "one official ESC7 regional SchoolSpring route; board participants unknown",
                "source_record_count": 1,
                "distinct_source_identifier_count": 1,
                "in_scope_denominator_count": "",
                "denominator_relationship": "One confirmed route only; participating school employers and completeness are unknown.",
                "homepage_candidate_or_path_count": 1,
                "first_party_homepage_count": 1,
                "career_path_count": 1,
                "automated_feed_test_count": 0,
                "source_records_observed": esc7["route_identity_status"],
                "source_file": esc7_snapshot_path.as_posix(),
                "source_vintage": "TEA and Region 7 official route/access review 2026-11-05",
                "access_or_coverage_limit": "SchoolSpring robots allows wildcard paths, but no automated reuse authorization established. Board page not requested; participants and completeness unknown.",
            },
            {
                "frame_id": "texas_esc7_tea_nonconsortium_host_candidate",
                "frame_type": "state_indexed_job_board_host_candidate",
                "denominator_unit": "one TEA-listed host candidate with unresolved identity and robots result",
                "source_record_count": 1,
                "distinct_source_identifier_count": 1,
                "in_scope_denominator_count": "",
                "denominator_relationship": "Candidate host lead only; do not merge with the official SchoolSpring tenant or count as a second board absent route evidence.",
                "homepage_candidate_or_path_count": 0,
                "first_party_homepage_count": 0,
                "career_path_count": 0,
                "automated_feed_test_count": 0,
                "source_records_observed": esc7["tea_entries"][1]["assessment"],
                "source_file": esc7_snapshot_path.as_posix(),
                "source_vintage": "TEA Region 7 source lead and robots review 2026-11-05",
                "access_or_coverage_limit": "robots.txt request failed TLS; candidate site not requested. No employer coverage or relationship to the Region7 SchoolSpring tenant established.",
            },
        ])

    esc6_snapshot_path = data / "source-snapshots/texas_esc6_employment_route_leads_2026-11-05.json"
    if esc6_snapshot_path.exists():
        esc6 = json.loads(esc6_snapshot_path.read_text(encoding="utf-8"))
        for source in esc6["source_routes"]:
            is_esc_route = source["source_id"] == "texas_esc6_region_employment_system"
            output.append({
                "frame_id": source["source_id"],
                "frame_type": "official_education_career_route_lead" if is_esc_route else "regional_district_employment_aggregation_lead",
                "denominator_unit": "one official ESC6 employer career route" if is_esc_route else "one district employment aggregation route; district cohort unknown",
                "source_record_count": 1,
                "distinct_source_identifier_count": 1,
                "in_scope_denominator_count": 1 if is_esc_route else "",
                "denominator_relationship": "One named ESC6 employer path; separate from the district employment aggregation route." if is_esc_route else "Route count only; no district employer denominator or complete participant list established.",
                "homepage_candidate_or_path_count": 1,
                "first_party_homepage_count": 1,
                "career_path_count": 1,
                "automated_feed_test_count": 0,
                "source_records_observed": source["coverage"],
                "source_file": esc6_snapshot_path.as_posix(),
                "source_vintage": "TEA and ESC6 official route lead review 2026-11-05",
                "access_or_coverage_limit": "ESC6 robots permits employment routes subject to a five-second crawl delay. No employment page, listing, or job payload was requested; reuse permission remains unresolved.",
            })

    esc5_snapshot_path = data / "source-snapshots/texas_esc5_placement_service_gate_2026-11-05.json"
    if esc5_snapshot_path.exists():
        esc5 = json.loads(esc5_snapshot_path.read_text(encoding="utf-8"))
        output.append({
            "frame_id": "texas_esc5_educators_placement_service",
            "frame_type": "regional_member_employment_database_lead",
            "denominator_unit": "one Region 5 Educators' Placement Service database route; member districts unknown",
            "source_record_count": 1,
            "distinct_source_identifier_count": 1,
            "in_scope_denominator_count": "",
            "denominator_relationship": "Member-only database source lead. Region 5 reported district/charter service counts are separate frames and do not identify members.",
            "homepage_candidate_or_path_count": 1,
            "first_party_homepage_count": 1,
            "career_path_count": 1,
            "automated_feed_test_count": 0,
            "source_records_observed": esc5["placement_service_description"],
            "source_file": esc5_snapshot_path.as_posix(),
            "source_vintage": "TEA and ESC5 official route/scope review 2026-11-05",
            "access_or_coverage_limit": "Candidate profile registration is required for searching; no registration or portal access performed. No automated reuse authorization established.",
        })
        for label, unit, count, class_name in [
            ("district", "public school districts in Region 5 publisher-reported service area", esc5["reported_region5_scope"]["school_districts"], "district"),
            ("charter", "charter schools in Region 5 publisher-reported service area", esc5["reported_region5_scope"]["charter_schools"], "charter"),
        ]:
            output.append({
                "frame_id": f"texas_esc5_reported_{label}_service_scope_2026-11-05",
                "frame_type": "regional_education_service_scope",
                "denominator_unit": unit,
                "source_record_count": count,
                "distinct_source_identifier_count": "",
                "in_scope_denominator_count": count,
                "denominator_relationship": f"Publisher-reported regional {class_name} service-scope count only; not an Educators' Placement Service member or board participant denominator.",
                "homepage_candidate_or_path_count": "",
                "first_party_homepage_count": 1,
                "career_path_count": 0,
                "automated_feed_test_count": 0,
                "source_records_observed": esc5["reported_region5_scope"]["source_statement"],
                "source_file": esc5_snapshot_path.as_posix(),
                "source_vintage": "ESC5 official executive director welcome reviewed 2026-11-05",
                "access_or_coverage_limit": "Aggregate publisher statement only; no complete roster or placement-service member list captured. Do not add across school-system classes or use as board participation.",
            })

    esc4_snapshot_path = data / "source-snapshots/texas_esc4_career_routes_gate_2026-11-05.json"
    if esc4_snapshot_path.exists():
        esc4 = json.loads(esc4_snapshot_path.read_text(encoding="utf-8"))
        for route in esc4["routes"]:
            output.append({
                "frame_id": route["source_id"],
                "frame_type": route["source_type"],
                "denominator_unit": "one official Region 4 route lead; employer participation unknown",
                "source_record_count": 1,
                "distinct_source_identifier_count": 1,
                "in_scope_denominator_count": "",
                "denominator_relationship": "Route lead only; does not establish unique participating employers, completeness, or board coverage.",
                "homepage_candidate_or_path_count": 1,
                "first_party_homepage_count": 1,
                "career_path_count": 1,
                "automated_feed_test_count": 0,
                "source_records_observed": route["coverage"],
                "source_file": esc4_snapshot_path.as_posix(),
                "source_vintage": "TEA and Region 4 official route/access review 2026-11-05",
                "access_or_coverage_limit": "No destination job page or posting payload requested. Reuse authorization unresolved; NTC candidate additionally has a robots timeout.",
            })

    esc3_snapshot_path = data / "source-snapshots/texas_esc3_job_board_routes_2026-11-05.json"
    if esc3_snapshot_path.exists():
        esc3 = json.loads(esc3_snapshot_path.read_text(encoding="utf-8"))
        for route in esc3["routes"]:
            is_esc_route = route["source_id"] == "texas_esc3_esc_schoolspring_board"
            output.append({
                "frame_id": route["source_id"],
                "frame_type": "official_education_career_route_lead" if is_esc_route else "regional_public_school_district_job_board_lead",
                "denominator_unit": "one Region 3 ESC career route" if is_esc_route else "one regional district job-board route; participating employers unknown",
                "source_record_count": 1,
                "distinct_source_identifier_count": 1,
                "in_scope_denominator_count": 1 if is_esc_route else "",
                "denominator_relationship": "One ESC3 employer route; distinct from the regional district board." if is_esc_route else "Route lead only; the participating district cohort and board completeness are not established.",
                "homepage_candidate_or_path_count": 1,
                "first_party_homepage_count": 1,
                "career_path_count": 1,
                "automated_feed_test_count": 0,
                "source_records_observed": route["coverage"],
                "source_file": esc3_snapshot_path.as_posix(),
                "source_vintage": "TEA and Region 3 official route/access review 2026-11-05",
                "access_or_coverage_limit": "ESC3 robots specifies a five-second delay; the named job-board hosts have no disallow directives. No board page or job payload requested; reuse authorization remains unresolved.",
            })

    esc2_snapshot_path = data / "source-snapshots/texas_esc2_cbats_scope_2026-11-05.json"
    if esc2_snapshot_path.exists():
        esc2 = json.loads(esc2_snapshot_path.read_text(encoding="utf-8"))
        for route in esc2["routes"]:
            is_cbats = route["source_id"] == "texas_esc2_cbats_consortium_job_board"
            output.append({
                "frame_id": route["source_id"],
                "frame_type": route["source_type"],
                "denominator_unit": "one CBATS route; current member employers unknown" if is_cbats else "one ESC2 employer career route",
                "source_record_count": 1,
                "distinct_source_identifier_count": 1,
                "in_scope_denominator_count": 1 if not is_cbats else "",
                "denominator_relationship": "Route lead only; current CBATS participant cohort unknown." if is_cbats else "One ESC2 employer path, separate from the CBATS district/charter participant frame.",
                "homepage_candidate_or_path_count": 1,
                "first_party_homepage_count": 1,
                "career_path_count": 1,
                "automated_feed_test_count": 0,
                "source_records_observed": route["coverage"],
                "source_file": esc2_snapshot_path.as_posix(),
                "source_vintage": "TEA and Region 2 official route/scope review 2026-11-05",
                "access_or_coverage_limit": "ESC2 robots specifies a five-second crawl delay. Job-vacancies page and destination were not requested; reuse authorization unresolved.",
            })
        historical = esc2["latest_dated_participant_cohort"]
        output.append({
            "frame_id": "texas_esc2_cbats_published_participants_2025_2026",
            "frame_type": "historical_regional_job_board_participant_cohort",
            "denominator_unit": "school-system employers listed as CBATS participants for 2025-2026",
            "source_record_count": historical["listed_participant_count"],
            "distinct_source_identifier_count": historical["listed_participant_count"],
            "in_scope_denominator_count": historical["listed_participant_count"],
            "denominator_relationship": "ESC2-listed historical participant cohort for school year 2025-2026 only; not current 2026-2027 membership or active-job count.",
            "homepage_candidate_or_path_count": "",
            "first_party_homepage_count": 1,
            "career_path_count": 0,
            "automated_feed_test_count": 0,
            "source_records_observed": "ESC2's official job-vacancies page names 17 CBATS participants for the 2025-2026 school year; current cohort not confirmed.",
            "source_file": esc2_snapshot_path.as_posix(),
            "source_vintage": "ESC2 official historical participant list, 2025-2026 cohort, reviewed 2026-11-05",
            "access_or_coverage_limit": "Historical cohort only. No roster names retained in this frame; current membership and jobs coverage unknown. Do not add to Region 2 district/charter service counts.",
        })
        for label, unit, count in [
            ("isd", "independent school districts in the Region 2 publisher-reported service area", esc2["reported_regional_service_scope"]["independent_school_districts"]),
            ("charter", "charter schools in the Region 2 publisher-reported service area", esc2["reported_regional_service_scope"]["charter_schools"]),
        ]:
            output.append({
                "frame_id": f"texas_esc2_reported_{label}_service_scope_2026-11-05",
                "frame_type": "regional_education_service_scope",
                "denominator_unit": unit,
                "source_record_count": count,
                "distinct_source_identifier_count": "",
                "in_scope_denominator_count": count,
                "denominator_relationship": "Publisher-reported regional service scope, not a CBATS participant or active-job denominator; not additive across school-system classes.",
                "homepage_candidate_or_path_count": "",
                "first_party_homepage_count": 1,
                "career_path_count": 0,
                "automated_feed_test_count": 0,
                "source_records_observed": "ESC2 reports 41 ISDs and 7 charter schools in its regional service area.",
                "source_file": esc2_snapshot_path.as_posix(),
                "source_vintage": "ESC2 official employment scope statement reviewed 2026-11-05",
                "access_or_coverage_limit": "Aggregate regional service scope only; CBATS participation and job-board completeness are separate and unknown for 2026-2027.",
            })

    esc1_snapshot_path = data / "source-snapshots/texas_esc1_employment_access_gate_2026-11-05.json"
    if esc1_snapshot_path.exists():
        esc1 = json.loads(esc1_snapshot_path.read_text(encoding="utf-8"))
        for route in esc1["routes"]:
            output.append({
                "frame_id": route["source_id"],
                "frame_type": route["source_type"],
                "denominator_unit": "one Region One employment route candidate; participating employers unknown",
                "source_record_count": 1,
                "distinct_source_identifier_count": 1,
                "in_scope_denominator_count": "",
                "denominator_relationship": "Lead only; login gate and test-path status prevent current public coverage confirmation.",
                "homepage_candidate_or_path_count": 1 if route["board_url"] else 0,
                "first_party_homepage_count": 0,
                "career_path_count": 0,
                "automated_feed_test_count": 0,
                "source_records_observed": route["coverage"],
                "source_file": esc1_snapshot_path.as_posix(),
                "source_vintage": "TEA and Region One ESC source/access review 2026-11-05",
                "access_or_coverage_limit": "apps.esc1.net robots returned HTTP 404 and no access permission was inferred. No login-gated or test page requested; no production route or participant denominator confirmed.",
            })

    esc11_snapshot_path = data / "source-snapshots/texas_esc11_career_routes_2026-11-05.json"
    if esc11_snapshot_path.exists():
        esc11 = json.loads(esc11_snapshot_path.read_text(encoding="utf-8"))
        for route in esc11["routes"]:
            is_directory = route["source_id"] == "texas_esc11_nonparticipant_career_directory"
            output.append({
                "frame_id": route["source_id"],
                "frame_type": route["source_type"],
                "denominator_unit": "unique school-like label/URL pairs in ESC11 nonparticipant directory" if is_directory else "one official ESC11 career-board route lead",
                "source_record_count": esc11["school_like_unique_anchor_label_count"] if is_directory else 1,
                "distinct_source_identifier_count": esc11["distinct_external_url_count_for_school_like_labels"] if is_directory else 1,
                "in_scope_denominator_count": "",
                "denominator_relationship": "Directory link-frame count only; mixed public/private, not a legal-employer or board-participant denominator." if is_directory else "One official route only; participating districts/charters unknown.",
                "homepage_candidate_or_path_count": esc11["distinct_external_url_count_for_school_like_labels"] if is_directory else 1,
                "first_party_homepage_count": 1,
                "career_path_count": esc11["distinct_external_url_count_for_school_like_labels"] if is_directory else 1,
                "automated_feed_test_count": 0,
                "source_records_observed": route["coverage"],
                "source_file": esc11_snapshot_path.as_posix(),
                "source_vintage": "TEA and ESC11 official route/directory review 2026-11-05",
                "access_or_coverage_limit": "No external career destination or job page requested. The directory mixes public and private school links; board participation and content reuse authorization are unresolved.",
            })
        for label, unit, count in [
            ("district", "public school districts in Region 11 reported service scope", esc11["reported_region_service_scope"]["public_school_districts"]),
            ("charter", "public charter schools in Region 11 reported service scope", esc11["reported_region_service_scope"]["public_charter_schools"]),
        ]:
            output.append({
                "frame_id": f"texas_esc11_reported_{label}_service_scope_2026-11-05",
                "frame_type": "regional_education_service_scope",
                "denominator_unit": unit,
                "source_record_count": count,
                "distinct_source_identifier_count": "",
                "in_scope_denominator_count": count,
                "denominator_relationship": "Publisher-reported regional service scope, not consortium membership or job-board participation; keep school-system classes separate.",
                "homepage_candidate_or_path_count": "",
                "first_party_homepage_count": 1,
                "career_path_count": 0,
                "automated_feed_test_count": 0,
                "source_records_observed": "ESC11 reports 76 public school districts and 17 public charter schools in the region.",
                "source_file": esc11_snapshot_path.as_posix(),
                "source_vintage": "ESC11 official About page reviewed 2026-11-05",
                "access_or_coverage_limit": "Publisher-reported scope only; board member participation and the public/private composition of the nonparticipant directory are separate and unresolved.",
            })

    esc13_snapshot_path = data / "source-snapshots/texas_esc13_job_board_scopes_2026-11-05.json"
    if esc13_snapshot_path.exists():
        esc13 = json.loads(esc13_snapshot_path.read_text(encoding="utf-8"))
        for route in esc13["routes"]:
            is_esc_route = route["source_id"] == "texas_esc13_esc_careers"
            output.append({
                "frame_id": route["source_id"],
                "frame_type": route["source_type"],
                "denominator_unit": "one ESC13 employer career route" if is_esc_route else "one Region 13 branded regional job-board lead; participants unknown",
                "source_record_count": 1,
                "distinct_source_identifier_count": 1,
                "in_scope_denominator_count": 1 if is_esc_route else "",
                "denominator_relationship": "One ESC employer path, separate from the regional job board." if is_esc_route else "Route only; participating district/charter employers and completeness are unknown.",
                "homepage_candidate_or_path_count": 1,
                "first_party_homepage_count": 1,
                "career_path_count": 1,
                "automated_feed_test_count": 0,
                "source_records_observed": route["coverage"],
                "source_file": esc13_snapshot_path.as_posix(),
                "source_vintage": "TEA and ESC13 official route/scope review 2026-11-05",
                "access_or_coverage_limit": "No board or application page requested. Public robots paths are allowed, but content reuse authorization remains unresolved; TEA's www4 host relation is unknown.",
            })
        for label, unit, count in [
            ("district", "public school districts in Region 13 publisher-reported service scope", esc13["reported_regional_service_scope"]["public_school_districts"]),
            ("charter", "charter schools in Region 13 publisher-reported service scope", esc13["reported_regional_service_scope"]["charter_schools"]),
        ]:
            output.append({
                "frame_id": f"texas_esc13_reported_{label}_service_scope_2026-11-05",
                "frame_type": "regional_education_service_scope",
                "denominator_unit": unit,
                "source_record_count": count,
                "distinct_source_identifier_count": "",
                "in_scope_denominator_count": count,
                "denominator_relationship": "Publisher-reported regional service scope, not current board participant or active-job denominator; preserve district and charter classes separately.",
                "homepage_candidate_or_path_count": "",
                "first_party_homepage_count": 1,
                "career_path_count": 0,
                "automated_feed_test_count": 0,
                "source_records_observed": f"ESC13 reports {count} {unit.split(' in ')[0]} in its Region 13 area.",
                "source_file": esc13_snapshot_path.as_posix(),
                "source_vintage": "ESC13 official Who We Serve page reviewed 2026-11-05",
                "access_or_coverage_limit": "Aggregate publisher statement only; public board participation and completeness are separate and unknown.",
            })

    esc15_snapshot_path = data / "source-snapshots/texas_esc15_current_job_routes_2026-11-05.json"
    if esc15_snapshot_path.exists():
        esc15 = json.loads(esc15_snapshot_path.read_text(encoding="utf-8"))
        for route in esc15["routes"]:
            is_esc = route["source_id"] == "texas_esc15_esc_ascender_career_portal"
            output.append({
                "frame_id": route["source_id"],
                "frame_type": route["source_type"],
                "denominator_unit": "one ESC15 employer career route" if is_esc else "one ESC15 district pooled-board route; participants unknown",
                "source_record_count": 1,
                "distinct_source_identifier_count": 1,
                "in_scope_denominator_count": 1 if is_esc else "",
                "denominator_relationship": "One ESC15 employer path, separate from the district pooled system." if is_esc else "Route only; no current participating-district roster or count established.",
                "homepage_candidate_or_path_count": 1,
                "first_party_homepage_count": 1,
                "career_path_count": 1,
                "automated_feed_test_count": 0,
                "source_records_observed": route["coverage"],
                "source_file": esc15_snapshot_path.as_posix(),
                "source_vintage": "TEA and ESC15 official route/access review 2026-11-05",
                "access_or_coverage_limit": "Both destination robots endpoints returned HTTP 404; no access permission inferred. The former jobs.esc15.net result is stale and not treated as current.",
            })

    esc18_snapshot_path = data / "source-snapshots/texas_esc18_schoolspring_routes_2026-11-05.json"
    if esc18_snapshot_path.exists():
        esc18 = json.loads(esc18_snapshot_path.read_text(encoding="utf-8"))
        for route in esc18["routes"]:
            is_esc = route["source_id"] == "texas_esc18_esc_schoolspring_board"
            output.append({
                "frame_id": route["source_id"],
                "frame_type": route["source_type"],
                "denominator_unit": "one Region 18 ESC employer route" if is_esc else "one consortium board route; member and nonmember cohorts unknown",
                "source_record_count": 1,
                "distinct_source_identifier_count": 1,
                "in_scope_denominator_count": 1 if is_esc else "",
                "denominator_relationship": "One ESC employer route, separate from the consortium tenant." if is_esc else "Route lead only; the board includes some member and nonmember employers but publishes no participant denominator in reviewed evidence.",
                "homepage_candidate_or_path_count": 1,
                "first_party_homepage_count": 1,
                "career_path_count": 1,
                "automated_feed_test_count": 0,
                "source_records_observed": route["coverage"],
                "source_file": esc18_snapshot_path.as_posix(),
                "source_vintage": "TEA and ESC18 official route/access review 2026-11-05",
                "access_or_coverage_limit": "SchoolSpring robots allows wildcard paths, but reuse permission is unresolved. No board page or posting payload requested; ESC18 site requires a five-second delay for later authorized requests.",
            })

    esc20_snapshot_path = data / "source-snapshots/texas_esc20_career_route_split_2026-11-05.json"
    if esc20_snapshot_path.exists():
        esc20 = json.loads(esc20_snapshot_path.read_text(encoding="utf-8"))
        for route in esc20["routes"]:
            is_esc = route["source_id"] == "texas_esc20_esc_ukg_career_site"
            is_service = route["source_id"] == "texas_esc20_hcs_job_posting_board_service"
            output.append({
                "frame_id": route["source_id"],
                "frame_type": route["source_type"],
                "denominator_unit": "one ESC20 employer career route" if is_esc else "one HCS job-board service lead; public endpoint and member cohort unknown" if is_service else "one district/charter career-site route lead",
                "source_record_count": 1,
                "distinct_source_identifier_count": 1,
                "in_scope_denominator_count": 1 if is_esc else "",
                "denominator_relationship": "One ESC20 employer route." if is_esc else "Service lead only; do not count separately from Red Rover until route identity is established." if is_service else "Route only; no current participant roster or denominator established.",
                "homepage_candidate_or_path_count": 1 if not is_service else 0,
                "first_party_homepage_count": 1,
                "career_path_count": 1 if not is_service else 0,
                "automated_feed_test_count": 0,
                "source_records_observed": route["coverage"],
                "source_file": esc20_snapshot_path.as_posix(),
                "source_vintage": "TEA and ESC20 official route/access review 2026-11-05",
                "access_or_coverage_limit": "UKG wildcard robots disallows the ESC route; Red Rover robots returned 404; HCS board endpoint unresolved. No external career/board page or job payload requested.",
            })

    tasa_snapshot_path = data / "source-snapshots/texas_tasa_job_platforms_2026-11-05.json"
    if tasa_snapshot_path.exists():
        tasa = json.loads(tasa_snapshot_path.read_text(encoding="utf-8"))
        for route in tasa["routes"]:
            output.append({
                "frame_id": route["source_id"],
                "frame_type": route["source_type"],
                "denominator_unit": "one statewide TASA Career Center platform; participating employers unknown" if route["source_id"] == "texas_tasa_career_center" else "one statewide TASA superintendent-search platform; participating employers unknown",
                "source_record_count": 1,
                "distinct_source_identifier_count": 1,
                "in_scope_denominator_count": "",
                "denominator_relationship": "Separate TASA platform route. Career Center covers broad non-superintendent education roles; Super Search covers superintendent openings. Platform count is not an employer denominator and counts are not additive to TEA's ESC links.",
                "homepage_candidate_or_path_count": 1,
                "first_party_homepage_count": 1,
                "career_path_count": 1,
                "automated_feed_test_count": 0,
                "source_records_observed": route["access"],
                "source_file": tasa_snapshot_path.as_posix(),
                "source_vintage": "TASA official Job Search and robots review 2026-11-05",
                "access_or_coverage_limit": "TASA Career Center robots allows all paths; Super Search robots returned 404. No listing page or job payload requested. No employer denominator, board terms, or reuse permission established.",
            })

    tx_county_candidate_path = data / "source-snapshots/texas_county_homepage_candidate_cohort_2026-11-05.json"
    if tx_county_candidate_path.exists():
        tx_candidates = json.loads(tx_county_candidate_path.read_text(encoding="utf-8"))
        candidate_rows = tx_candidates["candidate_urls"]
        output.append({
            "frame_id": "texas_comptroller_county_homepage_candidate_cohort_2026-11-05",
            "frame_type": "official_state_directory_homepage_candidate_cohort",
            "denominator_unit": "selected Texas Census county units with state-directory homepage links",
            "source_record_count": len(candidate_rows),
            "distinct_source_identifier_count": len({row["census_unit_id"] for row in candidate_rows}),
            "in_scope_denominator_count": len(candidate_rows),
            "denominator_relationship": "Four selected missing-homepage county records only; this is a review cohort, not a complete Comptroller directory or Texas county denominator.",
            "homepage_candidate_or_path_count": len(candidate_rows),
            "first_party_homepage_count": 0,
            "career_path_count": 0,
            "automated_feed_test_count": 0,
            "source_records_observed": "Four county website links in official Texas Comptroller directory pages; all target robots endpoints returned HTTP 404; county sites were not requested.",
            "source_file": tx_county_candidate_path.as_posix(),
            "source_vintage": "Texas Comptroller county-directory cohort review 2026-11-05",
            "access_or_coverage_limit": "Candidate links only; no county homepage identity, employer, career page, or board verified. HTTP 404 robots responses do not grant access permission. No posting data retained.",
        })

    jurisdictions_path = data / "public_sector_jurisdiction_discovery.csv"
    jurisdictions = read_csv(jurisdictions_path)
    included = [r for r in jurisdictions if r.get("scope_status") == "in_scope_us_public_employer"]
    output.append({
        "frame_id": "state_dc_territory_career_paths",
        "frame_type": "jurisdiction_path_index",
        "denominator_unit": "in-scope state, DC, and U.S. territory jurisdiction rows",
        "source_record_count": len(jurisdictions),
        "distinct_source_identifier_count": len({r["jurisdiction_id"] for r in jurisdictions}),
        "in_scope_denominator_count": len(included),
        "denominator_relationship": "56 in-scope jurisdiction rows; three freely associated states are explicitly outside this U.S. jurisdiction scope.",
        "homepage_candidate_or_path_count": sum(has(r.get("official_entity_homepage")) for r in included),
        "first_party_homepage_count": sum(has(r.get("homepage_evidence_url")) for r in included),
        "career_path_count": sum(has(r.get("official_careers_url")) for r in included),
        "automated_feed_test_count": 0,
        "source_records_observed": "",
        "source_file": jurisdictions_path.as_posix(),
        "source_vintage": "Jurisdiction discovery ledger reviewed through 2026-11-05",
        "access_or_coverage_limit": "One state/DC/territory career-path lead per jurisdiction does not cover all agencies, branches, authorities, local governments, or boards; paths are not feed authorization.",
    })

    # Source registries and catalogs provide candidate-frame sizes, not canonical employer totals.
    candidate_frames = [
        ("usagov_federal_agency_directory", "federal_agency_directory_leads", "directory entries", "public_sector_federal_agency_discovery.csv", "directory_node_id", "official_website_candidate", "official_careers_url", "Candidate agency links; 597 directory entries collapse to 431 distinct node IDs. A review-only crosswalk has exact-name and one-to-one exact-host candidates but no accepted employer matches; legal identity, parentage, and career-path reconciliation remain incomplete."),
        ("federal_register_agency_directory", "federal_agency_directory_leads", "Federal Register agency records", "public_sector_federal_register_agency_discovery.csv", "federal_register_agency_id", "official_website_candidate", "official_careers_url", "Agency parent/child hierarchy and legal-employer status remain unreconciled; a Federal Register agency record is not necessarily a hiring organization. Review-only exact-name and hostname candidates do not establish shared hiring identity."),
        ("us_courts_website_directory", "federal_court_and_related_site_leads", "court/defender directory records", "public_sector_federal_court_discovery.csv", "discovery_id", "official_website_candidate", "official_careers_url", "The frame mixes courts and defender organizations; directory records are not confirmed employers. A category-level candidate crosswalk to the central Judiciary board's published scope does not establish any individual employer match or board coverage; employer relationships and career paths remain unverified."),
        ("texas_tea_educator_job_sites", "state_education_job_source_links", "TEA-listed educator job-site link records", "texas_tea_educator_job_site_leads_2026-11-05.csv", "lead_id", "visible_target_host", "exact_target_url", "TEA lists educator employment links for TASA and the 20 ESC regions. The lead file preserves 23 published links including one duplicate consortium target; exact destination paths and participating districts are unresolved. Do not add link totals to employer denominators."),
    ]
    for frame_id, frame_type, unit, filename, id_field, homepage_field, careers_field, limit in candidate_frames:
        path = data / filename
        records = read_csv(path)
        observed = ""
        if frame_id in {"usagov_federal_agency_directory", "federal_register_agency_directory"}:
            host_summary_path = data / "source-snapshots/federal_agency_host_overlap_review_2026-11-05.json"
            exact_path = data / "public_sector_federal_agency_crosswalk_candidates.csv"
            if host_summary_path.exists():
                host_summary = json.loads(host_summary_path.read_text(encoding="utf-8"))
                exact_count = len(read_csv(exact_path)) if exact_path.exists() else 0
                observed = (
                    f"{exact_count} exact-name candidates; "
                    f"{host_summary['one_to_one_hostname_candidate_count']} one-to-one host-overlap candidates "
                    f"({host_summary['one_to_one_hostname_candidates_also_in_exact_name_file']} pairs also have exact-name matches); "
                    f"{host_summary['unique_candidate_pairs_across_exact_name_and_hostname_methods']} unique candidate pairs; "
                    f"{host_summary['directory_site_lead_concordances']} directory metadata concordances (exact name plus URL path or one-to-one hostname); "
                    f"{host_summary['unique_pairs_remaining_for_manual_review']} unique pairs remain for manual review; "
                    "accepted employer matches=0; merged records=0."
                )
        elif frame_id == "us_courts_website_directory":
            crosswalk_path = data / "source-snapshots/uscourts_judiciary_board_scope_crosswalk_2026-11-05.json"
            if crosswalk_path.exists():
                crosswalk = json.loads(crosswalk_path.read_text(encoding="utf-8"))
                observed = (
                    "Category-level candidate crosswalk: "
                    + "; ".join(f"{name}={count}" for name, count in sorted(crosswalk["category_counts"].items()))
                    + "; exact employer matches=0; individual board coverage verified=0."
                )
        distinct_count = len({r.get(id_field, "") for r in records})
        if frame_id == "texas_tea_educator_job_sites":
            distinct_count = sum(not has(r.get("duplicate_of")) for r in records)
        output.append({
            "frame_id": frame_id,
            "frame_type": frame_type,
            "denominator_unit": unit,
            "source_record_count": len(records),
            "distinct_source_identifier_count": distinct_count,
            "in_scope_denominator_count": "",
            "denominator_relationship": "Candidate-source frame only; do not add to Census or other directory counts until entity crosswalk and parentage are reconciled.",
            "homepage_candidate_or_path_count": sum(has(r.get(homepage_field)) for r in records),
            "first_party_homepage_count": 0,
            "career_path_count": (
                distinct_count if frame_id == "texas_tea_educator_job_sites"
                else sum(has(r.get(careers_field)) for r in records)
            ),
            "automated_feed_test_count": 0,
            "source_records_observed": observed,
            "source_file": path.as_posix(),
            "source_vintage": records[0].get("source_vintage", "") if records else "",
            "access_or_coverage_limit": limit,
        })

    ncsc_review_path = data / "source-snapshots/ncsc_state_court_jobs_review_2026-11-05.json"
    if ncsc_review_path.exists():
        output.append({
            "frame_id": "ncsc_state_court_job_postings",
            "frame_type": "central_court_job_postings_index",
            "denominator_unit": "one NCSC state court job-postings page; court-employer denominator not exposed",
            "source_record_count": 1,
            "distinct_source_identifier_count": 1,
            "in_scope_denominator_count": "",
            "denominator_relationship": "Central discovery path for court-community vacancies; not additive to state or local court employer frames.",
            "homepage_candidate_or_path_count": 1,
            "first_party_homepage_count": 0,
            "career_path_count": 1,
            "automated_feed_test_count": 0,
            "source_records_observed": "Page states employers email a posting URL; no fee; announcement within 48 hours; removal at the stated closing date or after 30 days. No listing records were retained.",
            "source_file": ncsc_review_path.as_posix(),
            "source_vintage": "NCSC State Court Job Postings page reviewed 2026-11-05",
            "access_or_coverage_limit": "This is an NCSC-operated, employer-submitted directory, not a complete court-employer denominator. Robots allows the page path and specifies a 10-second crawl delay; no query or interactive map/API was requested. Terms or reuse permission for job listings remain unestablished; no automated collection or ingestion.",
        })

    cora_review_path = data / "source-snapshots/ncsc_cora_access_review_2026-11-05.json"
    if cora_review_path.exists():
        output.append({
            "frame_id": "ncsc_cora_clerkship_portal",
            "frame_type": "court_clerkship_application_portal",
            "denominator_unit": "one NCSC CORA portal; participating court-employer denominator not exposed",
            "source_record_count": 1,
            "distinct_source_identifier_count": 1,
            "in_scope_denominator_count": "",
            "denominator_relationship": "Separate clerkship/internship/externship opportunity path; not additive to the NCSC general court-job page or court employer frames.",
            "homepage_candidate_or_path_count": 1,
            "first_party_homepage_count": 0,
            "career_path_count": 1,
            "automated_feed_test_count": 0,
            "source_records_observed": "NCSC referral identifies CORA as a separate student opportunity portal; terms preview prohibits scraping at scale and copying/distribution outside intended use. No listing records were accessed.",
            "source_file": cora_review_path.as_posix(),
            "source_vintage": "Official NCSC referral and CORA terms review 2026-11-05",
            "access_or_coverage_limit": "Portal was not fetched. Its robots endpoint returned HTML rather than rules, so no access rules are inferred. Terms prohibit scraping at scale and copying/distribution outside intended use; no automated collection or ingestion.",
        })

    tribal_path = data / "public_sector_tribal_recognition_seed_2026.csv"
    tribal = read_csv(tribal_path)
    tribal_included = [r for r in tribal if r.get("official_count_treatment") == "included_in_official_count"]
    output.append({
        "frame_id": "federal_register_tribal_recognition_2026",
        "frame_type": "recognized_tribal_government_inventory",
        "denominator_unit": "federally recognized tribal entities included in the official notice count",
        "source_record_count": len(tribal),
        "distinct_source_identifier_count": len({r["source_entry_id"] for r in tribal}),
        "in_scope_denominator_count": len(tribal_included),
        "denominator_relationship": "577 notice rows include 575 count-included entities and two authorized representative rows not counted separately.",
        "homepage_candidate_or_path_count": sum(has(r.get("tribal_government_homepage")) for r in tribal),
        "first_party_homepage_count": 0,
        "career_path_count": sum(has(r.get("official_careers_url")) for r in tribal),
        "automated_feed_test_count": 0,
        "source_records_observed": "",
        "source_file": tribal_path.as_posix(),
        "source_vintage": "Federal Register recognition notice 2026-01899; 2026-01-30",
        "access_or_coverage_limit": "The official notice count is a government denominator, not proof of a current hiring organization or career board. Preserve referenced communities and representation/parentage relationships.",
    })

    dotgov_path = data / "public_sector_dotgov_domain_seed.csv"
    dotgov = read_csv(dotgov_path)
    output.append({
        "frame_id": "cisa_dotgov_registry_leads",
        "frame_type": "non_employer_domain_lead_frame",
        "denominator_unit": "registered .gov domain records",
        "source_record_count": len(dotgov),
        "distinct_source_identifier_count": len({r.get("domain_name", "") for r in dotgov}),
        "in_scope_denominator_count": "",
        "denominator_relationship": "Non-employer domain lead frame; never use its domain count as a public-employer denominator.",
        "homepage_candidate_or_path_count": 0,
        "first_party_homepage_count": 0,
        "career_path_count": 0,
        "automated_feed_test_count": 0,
        "source_records_observed": "",
        "source_file": dotgov_path.as_posix(),
        "source_vintage": "CISA .gov registry snapshot 2026-11-04",
        "access_or_coverage_limit": "A domain registration does not establish an active site, public employer identity, hiring authority, career page, or permission to reuse content.",
    })

    nyc_summary_path = data / "source-snapshots/nyc_jobs_adapter_summary_2026-11-05.json"
    nyc = json.loads(nyc_summary_path.read_text(encoding="utf-8"))
    output.append({
        "frame_id": nyc["source_id"],
        "frame_type": "public_job_feed_test",
        "denominator_unit": "municipal open-data job dataset; employer denominator not exposed by this dataset row count",
        "source_record_count": 1,
        "distinct_source_identifier_count": 1,
        "in_scope_denominator_count": "",
        "denominator_relationship": "One tested NYC public dataset; not additive to entity inventories.",
        "homepage_candidate_or_path_count": 0,
        "first_party_homepage_count": 0,
        "career_path_count": 1,
        "automated_feed_test_count": 1,
        "source_records_observed": nyc["records_written"],
        "source_file": nyc_summary_path.as_posix(),
        "source_vintage": "Local bounded adapter run retrieved 2026-11-05",
        "access_or_coverage_limit": "NYC Open Data public-use terms and allowed API path were reviewed; 2,546 observations were retrieved. This is not a completeness denominator; record-specific application URLs and requisition identity remain unresolved; no ingestion.",
    })

    courts_review_path = data / "source-snapshots/uscourts_judiciary_jobs_review_2026-11-05.json"
    courts_review = json.loads(courts_review_path.read_text(encoding="utf-8"))
    output.append({
        "frame_id": courts_review["source_id"],
        "frame_type": "central_federal_judiciary_career_board_discovery",
        "denominator_unit": "one central career-search page; no hiring-employer denominator established",
        "source_record_count": 1,
        "distinct_source_identifier_count": 1,
        "in_scope_denominator_count": "",
        "denominator_relationship": "Potential shared source for a subset of federal court/defender leads; no record-level crosswalk to the 307 U.S. Courts directory records.",
        "homepage_candidate_or_path_count": 0,
        "first_party_homepage_count": 0,
        "career_path_count": 1,
        "automated_feed_test_count": 0,
        "source_records_observed": f"Publisher reports {courts_review['published_vacancy_total']} vacancies as of {courts_review['page_last_updated']}; individual posting records were not extracted.",
        "source_file": courts_review_path.as_posix(),
        "source_vintage": "Manual official-page review 2026-11-05",
        "access_or_coverage_limit": "Robots allows the careers path, but automated read/reuse permission is unresolved. The source directs law-clerk and appellate staff-attorney applicants to OSCAR. Do not count the displayed vacancy total as a unique-employer or complete-board denominator.",
    })

    cuyahoga_path = data.parent / "public-sector-coverage/staging/cuyahoga_local_hr_directory_crosswalk_2026-11-05.csv"
    if cuyahoga_path.exists():
        cuyahoga_rows = read_csv(cuyahoga_path)
        noncounty_rows = [row for row in cuyahoga_rows if row["census_entity_type"] != "COUNTY"]
        municipality_rows = [row for row in noncounty_rows if row["census_entity_type"] == "MUNICIPAL"]
        township_rows = [row for row in noncounty_rows if row["census_entity_type"] == "TOWNSHIP"]
        census_ids = {row["census_unit_id"] for row in cuyahoga_rows}
        if (len(cuyahoga_rows), len(noncounty_rows), len(municipality_rows), len(township_rows), len(census_ids)) != (60, 59, 57, 2, 60):
            raise RuntimeError("Cuyahoga directory source frame counts or Census crosswalk changed; review before publishing")
        robots_review_path = data / "source-snapshots/cuyahoga_destination_robots_review_2026-11-05.json"
        robots_summary = "Destination robots-only review not yet recorded."
        if robots_review_path.exists():
            robots_review = json.loads(robots_review_path.read_text(encoding="utf-8"))
            host_results = robots_review["host_results"]
            allowed = sum(host["access_for_target_path"] == "allowed_by_robots" for host in host_results)
            disallowed = sum(host["access_for_target_path"] == "disallowed_by_robots" for host in host_results)
            parseable = sum(str(host["rule_status"]).startswith("parseable_http_200") for host in host_results)
            unavailable = sum(host["rule_status"] == "robots_unavailable_http_error" for host in host_results)
            html_errors = sum(host["rule_status"] == "html_error_or_nonrobots_body" for host in host_results)
            delays = sum(host["crawl_delay_seconds"] is not None for host in host_results)
            skipped_neogov = int(robots_review["robots_requests_skipped_for_neogov_terms"])
            robots_summary = (
                f" Robots-only review: {len(host_results)} hosts checked, {parseable} parseable ({allowed} allowed, "
                f"{disallowed} disallowed), {unavailable} HTTP-unavailable, {html_errors} HTML/non-robots responses, "
                f"{skipped_neogov} NEOGOV host skipped by terms, crawl delays on {delays} hosts."
            )
        terms_review_path = data / "source-snapshots/cuyahoga_destination_terms_review_2026-11-05.json"
        terms_summary = "Destination terms search not yet recorded."
        if terms_review_path.exists():
            terms_review = json.loads(terms_review_path.read_text(encoding="utf-8"))
            terms_summary = (
                f" Policy search reviewed {terms_review['rows_updated']} destination rows; "
                "explicit content-reuse holds: Gates Mills, Middleburg Heights, and Parma; "
                "NEOGOV remains held under provider terms. Ten other noncounty paths are disallowed, unavailable, or returned an HTML error."
            )
        output.append({
            "frame_id": "cuyahoga_county_local_hr_directory",
            "frame_type": "county_published_local_career_route_directory",
            "denominator_unit": "published link rows: local-unit HR-site leads plus one county HR route; no current board-participant denominator",
            "source_record_count": len(cuyahoga_rows),
            "distinct_source_identifier_count": len(census_ids),
            "in_scope_denominator_count": len(noncounty_rows),
            "denominator_relationship": "The 59 noncounty entries crosswalk to 57 Census municipalities and two Census townships. The remaining county HR link repeats a separately verified county route. Non-additive to Ohio Census identity frames; the page's use of '59 municipalities' spans two Census township rows.",
            "homepage_candidate_or_path_count": len(noncounty_rows),
            "first_party_homepage_count": 0,
            "career_path_count": 0,
            "secondary_directory_link_count": len(noncounty_rows),
            "secondary_directory_link_overlap_count": len(noncounty_rows),
            "automated_feed_test_count": 0,
            "source_records_observed": "60 published rows: 59 noncounty local-unit links (57 municipalities, two townships) and one duplicate county HR link; exact Census ID crosswalk for all 60 rows." + robots_summary + terms_summary,
            "source_file": cuyahoga_path.as_posix(),
            "source_vintage": "Cuyahoga County directory, destination robots review, and terms-policy search review 2026-11-05",
            "access_or_coverage_limit": "The County says not all cities maintain a dedicated hiring site and some use a city homepage. Destination links remain unverified route leads; robots does not establish employer authorization, board participation, or posting freshness. The terms pass used official-domain search and was not an exhaustive site inspection. Privacy/public-records/disclaimer policies are not reuse permission. Explicit holds require appropriate permission before content reuse. No destination, career, job, or application page was requested.",
        })

    columns = [
        "frame_id", "frame_type", "denominator_unit", "source_record_count",
        "distinct_source_identifier_count", "in_scope_denominator_count", "denominator_relationship",
        "homepage_candidate_or_path_count", "first_party_homepage_count", "career_path_count",
        "secondary_directory_link_count", "secondary_directory_link_overlap_count", "automated_feed_test_count",
        "source_records_observed", "source_file", "source_vintage", "access_or_coverage_limit",
    ]
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("w", encoding="utf-8-sig", newline="") as target:
        writer = csv.DictWriter(target, fieldnames=columns)
        writer.writeheader()
        writer.writerows(output)
    print(f"output={args.output}")
    print(f"source_frames={len(output)}")
    print(f"census_active_records={len(active_seed)}")
    print(f"census_county_records={len(county_rows)}")
    print("counts_are_additive_across_frames=false")


if __name__ == "__main__":
    main()
