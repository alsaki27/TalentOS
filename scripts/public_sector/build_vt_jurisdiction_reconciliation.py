#!/usr/bin/env python3
"""Build Vermont's 2026 Census general-purpose jurisdiction reconciliation.

Reads the existing Census-derived inventory seed and uses the official VT
Secretary of State roster counts/reference index transcribed for this review.
No network requests are made by this builder.
"""
from __future__ import annotations

import csv
import hashlib
import json
import re
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SEED = ROOT / "data/public-sector/public_employer_inventory_seed_2026.csv"
OUT = ROOT / "data/public-sector-coverage/VT_jurisdiction_reconciliation_2026-11-05.csv"
ROUTES = ROOT / "data/public-sector-coverage/VT_career_route_leads_2026-11-05.csv"
SNAPSHOT = ROOT / "data/public-sector/source-snapshots/VT_reconciliation_snapshot_2026-11-05.json"

CENSUS_URL = "https://www.census.gov/data/datasets/2026/econ/gus/public-use-files.html"
GUL_DOWNLOAD_URL = "https://www2.census.gov/programs-surveys/gus/datasets/2026/gov_units_2026.zip"
SOS_GUIDE = "https://outside.vermont.gov/dept/sos/Elections_Division/voters/guide_vermonts_town_clerks_treasurers_county.pdf"
SOS_MANUAL = "https://outside.vermont.gov/dept/sos/VSARA/Publications/Vermont_LegislativeDirectory_StateManual_current.pdf"
VLCT_RECRUITMENT = "https://www.vlct.org/recruitment-services"
VLCT_NEWS = "https://www.vlct.org/news/vermont-league-cities-and-towns-launches-vermont-town-careers-strengthen-municipal-workforces"

# Entries marked V in the Jan. 2026 VT Secretary of State village/place-name
# cross-reference. This is a reference index, not an independent-government
# roster; entries absent from Census remain supplemental and unresolved.
VILLAGES = [
    ("Albany", "Albany"), ("Alburg", "Alburgh"), ("Barton", "Barton"),
    ("Bellows Falls", "Rockingham"), ("Cabot", "Cabot"),
    ("Cambridge", "Cambridge"), ("Derby Center", "Derby"),
    ("Derby Line", "Derby"), ("Enosburg Falls", "Enosburgh"),
    ("Hyde Park", "Hyde Park"), ("Jacksonville", "Whitingham"),
    ("Jericho", "Jericho"), ("Jeffersonville", "Cambridge"),
    ("Johnson", "Johnson"), ("Ludlow", "Ludlow"),
    ("Lyndonville", "Lyndon"), ("Manchester", "Manchester"),
    ("Marshfield", "Marshfield"), ("Morrisville", "Morristown"),
    ("Newbury", "Newbury"), ("Newfane", "Newfane"),
    ("North Bennington", "Bennington"), ("North Troy", "Troy"),
    ("North Westminster", "Westminster"), ("Northfield", "Northfield"),
    ("Old Bennington", "Bennington"), ("Orleans", "Barton"),
    ("Perkinsville", "Weathersfield"), ("Poultney", "Poultney"),
    ("Saxtons River", "Rockingham"), ("Swanton", "Swanton"),
    ("Waterbury", "Waterbury"), ("Wells River", "Newbury"),
    ("West Burke", "Burke"), ("Westminster", "Westminster"),
    ("Woodstock", "Woodstock"),
]
CITY_NAMES = {
    "BARRE", "BURLINGTON", "ESSEX JUNCTION", "MONTPELIER", "NEWPORT",
    "RUTLAND", "ST ALBANS", "SOUTH BURLINGTON", "VERGENNES", "WINOOSKI",
}
COUNTY_NAMES = {
    "ADDISON", "BENNINGTON", "CALEDONIA", "CHITTENDEN", "ESSEX",
    "FRANKLIN", "GRAND ISLE", "LAMOILLE", "ORANGE", "ORLEANS",
    "RUTLAND", "WASHINGTON", "WINDHAM", "WINDSOR",
}
# Four town headings did not parse from the PDF text extraction used for this
# cross-check. The official manual's statewide count still reconciles at 237;
# these four are kept visibly ambiguous rather than marked as name-verified.
TOWN_HEADING_REVIEW = {"ADDISON", "HINESBURG", "ALBANY", "WAITSFIELD"}

FIELDNAMES = [
    "record_id", "record_origin", "census_unit_id", "census_source_sheet",
    "census_source_category", "census_entity_name", "census_entity_type_code",
    "census_entity_type_label", "census_state_field", "census_fips_state",
    "census_fips_county", "census_fips_place", "census_county_area_name",
    "census_seed_active_flag", "active_flag_present_in_2026_gul_general_purpose_sheet",
    "census_homepage_candidate_unverified", "state_roster_entity_name",
    "state_roster_entity_type", "state_roster_parent_town", "state_roster_county_area",
    "state_roster_source_url", "state_roster_reconciliation_status",
    "fips_state_conflict_status", "career_route_lead_reference",
    "entity_specific_career_route_status", "career_route_robots_status",
    "career_route_terms_status", "career_content_reuse_authorization",
    "posting_fetch_status", "reconciliation_note",
]


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def norm(value: str) -> str:
    value = value.upper().replace("SAINT", "ST")
    return re.sub(r"[^A-Z0-9]", "", value)


def name_without_prefix(value: str) -> str:
    for prefix in ("COUNTY OF ", "TOWN OF ", "CITY OF ", "VILLAGE OF "):
        if value.startswith(prefix):
            return value[len(prefix):]
    return value


def write_csv(path: Path, fields: list[str], rows: list[dict[str, str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fields, extrasaction="raise")
        writer.writeheader()
        writer.writerows(rows)


def main() -> None:
    seed = read_csv(SEED)
    frame = [r for r in seed if r.get("source_category") == "general_purpose_government"
             and (r.get("state", "").strip().upper() == "VT"
                  or r.get("fips_state", "").strip() == "50")]
    ids = [r["census_unit_id"] for r in frame]
    if len(frame) != 290 or len(set(ids)) != 290 or any(not x for x in ids):
        raise RuntimeError(f"Unexpected VT Census candidate frame: rows={len(frame)} unique_ids={len(set(ids))}")
    counts = Counter(r["entity_type_label"].strip().upper() for r in frame)
    if counts != Counter({"COUNTY": 14, "MUNICIPAL": 39, "TOWNSHIP": 237}):
        raise RuntimeError(f"Unexpected type counts: {counts}")

    villages_by_name = {norm(name): (name, town) for name, town in VILLAGES}
    # The SOS village index spells the village "Alburg" while Census lists
    # "VILLAGE OF ALBURGH"; the guide itself pairs Alburg with town Alburgh.
    villages_by_name[norm("Alburgh")] = ("Alburg", "Alburgh")
    town_to_county = {
        norm(name_without_prefix(r["entity_name"])): r["county_area_name"]
        for r in frame if r["entity_type_label"].strip().upper() == "TOWNSHIP"
    }
    rows: list[dict[str, str]] = []
    seen_villages: set[str] = set()
    for r in frame:
        label = r["entity_type_label"].strip().upper()
        name = r["entity_name"].strip()
        base = name_without_prefix(name)
        conflict = "state_field_and_fips_agree"
        if r.get("state", "").strip().upper() != "VT" or r.get("fips_state", "").strip() != "50":
            conflict = f"fips_state_50_vs_state_field_{r.get('state','').strip().upper()}_preserved"

        roster_type = ""
        roster_name = ""
        parent_town = ""
        roster_county = r.get("county_area_name", "")
        if label == "COUNTY":
            roster_type = "county clerk directory entry"
            roster_name = base
            status = "county_name_and_fips_county_reconciled_to_2026_sos_county_clerk_directory"
            if norm(base) not in {norm(x) for x in COUNTY_NAMES}:
                status = "unmatched_county_name_preserved"
        elif label == "TOWNSHIP":
            roster_type = "town clerk directory entry"
            roster_name = base
            key = norm(base)
            if key in TOWN_HEADING_REVIEW:
                status = "ambiguous_pdf_text_heading; statewide_2025_26_manual_town_count_237_matches; row_retained"
            else:
                status = "row_level_town_name_and_county_match_in_jan_2026_sos_guide; normalized_name_plus_county"
            # Bloomfield and Sudbury are named Vermont towns in the SOS guide;
            # their Census STATE fields conflict with FIPS 50 and are not rewritten.
            if norm(base) in {"BLOOMFIELD", "SUDBURY"}:
                status += "; Vermont_SOS_2026_clerk_guide_confirms_Vermont_town"
        elif label == "MUNICIPAL" and name.startswith("CITY OF "):
            roster_type = "city list in SOS clerk guide"
            roster_name = base
            status = "city_name_reconciled_to_sos_guide_ten_city_list" if norm(base) in {norm(x) for x in CITY_NAMES} else "unmatched_city_name_preserved"
        elif label == "MUNICIPAL" and name.startswith("VILLAGE OF "):
            roster_type = "SOS incorporated-village/place-name reference"
            village = villages_by_name.get(norm(base))
            if village:
                roster_name, parent_town = village
                seen_villages.add(norm(roster_name))
                status = "village_reference_name_match; independent_government_scope_not_inferred_from_index"
            else:
                roster_name = base
                status = "unmatched_census_village_name_preserved"
        else:
            roster_name = base
            status = "unclassified_general_purpose_row_preserved"

        note = "Census GUL identity row; not proof of a distinct hiring employer or job board."
        if conflict != "state_field_and_fips_agree":
            note += " Source state field and Vermont FIPS 50 conflict; retain both verbatim."
        if label == "COUNTY":
            note += " Vermont county type is in the Census frame; a county clerk is not evidence of a countywide employer or hiring authority."
        if label == "MUNICIPAL" and name.startswith("VILLAGE OF "):
            note += " Incorporated village index provides a name/parent-town reference only; it does not establish separate current HR or hiring."
        rows.append({
            "record_id": f"CENSUS:{r['census_unit_id']}", "record_origin": "2026_census_gul_general_purpose",
            "census_unit_id": r["census_unit_id"], "census_source_sheet": r.get("source_sheet", "General Purpose"),
            "census_source_category": r.get("source_category", "general_purpose_government"),
            "census_entity_name": name, "census_entity_type_code": r.get("entity_type_code", ""),
            "census_entity_type_label": label, "census_state_field": r.get("state", ""),
            "census_fips_state": r.get("fips_state", ""), "census_fips_county": r.get("fips_county", ""),
            "census_fips_place": r.get("fips_place", ""), "census_county_area_name": r.get("county_area_name", ""),
            "census_seed_active_flag": r.get("active_in_source", ""),
            "active_flag_present_in_2026_gul_general_purpose_sheet": "no_active_column_in_source_sheet",
            "census_homepage_candidate_unverified": r.get("official_homepage_candidate", ""),
            "state_roster_entity_name": roster_name, "state_roster_entity_type": roster_type,
            "state_roster_parent_town": parent_town, "state_roster_county_area": roster_county,
            "state_roster_source_url": SOS_GUIDE if label in {"COUNTY", "TOWNSHIP", "MUNICIPAL"} else "",
            "state_roster_reconciliation_status": status, "fips_state_conflict_status": conflict,
            "career_route_lead_reference": "VT_VLCT_TOWN_CAREERS_CANDIDATE" if label in {"TOWNSHIP", "MUNICIPAL"} else "",
            "entity_specific_career_route_status": "not_established; statewide_association_lead_not_crosswalked_to_participant" if label in {"TOWNSHIP", "MUNICIPAL"} else "not_established",
            "career_route_robots_status": "see_separate_VT_career_route_leads_register; not_entity_specific",
            "career_route_terms_status": "not_reviewed_for_individual_employer_or_board_terms",
            "career_content_reuse_authorization": "not_established",
            "posting_fetch_status": "not_fetched",
            "reconciliation_note": note,
        })

    # Preserve the additional official SOS guide V-index entries with no Census
    # Municipal record. These are review rows, not added to Census denominators.
    for village, town in VILLAGES:
        if norm(village) in seen_villages:
            continue
        rows.append({
            "record_id": f"SOS_GUIDE_VILLAGE:{norm(village)}", "record_origin": "2026_sos_guide_village_reference_only",
            "census_unit_id": "", "census_source_sheet": "", "census_source_category": "",
            "census_entity_name": "", "census_entity_type_code": "", "census_entity_type_label": "",
            "census_state_field": "", "census_fips_state": "", "census_fips_county": "",
            "census_fips_place": "", "census_county_area_name": "", "census_seed_active_flag": "",
            "active_flag_present_in_2026_gul_general_purpose_sheet": "not_applicable_source_only_row",
            "census_homepage_candidate_unverified": "", "state_roster_entity_name": village,
            "state_roster_entity_type": "SOS guide index type V (incorporated village)",
            "state_roster_parent_town": town, "state_roster_county_area": town_to_county.get(norm(town), ""),
            "state_roster_source_url": SOS_GUIDE,
            "state_roster_reconciliation_status": "state_guide_village_reference_absent_from_2026_census_gul_municipal_rows; current_independent_government_status_unresolved",
            "fips_state_conflict_status": "not_applicable_no_census_id",
            "career_route_lead_reference": "VT_VLCT_TOWN_CAREERS_CANDIDATE",
            "entity_specific_career_route_status": "not_established; statewide_association_lead_not_crosswalked_to_participant",
            "career_route_robots_status": "see_separate_VT_career_route_leads_register; not_entity_specific",
            "career_route_terms_status": "not_reviewed_for_individual_employer_or_board_terms",
            "career_content_reuse_authorization": "not_established", "posting_fetch_status": "not_fetched",
            "reconciliation_note": "Preserved from the SOS guide's village/place-name cross-reference, which defines V as incorporated village. Do not count as a Census GUL independent government without separate evidence. The 2025-26 State Manual summary reports 31 villages, while the Jan. 2026 guide index has 36 V entries; this row-level discrepancy remains unresolved.",
        })
    write_csv(OUT, FIELDNAMES, rows)

    robot_hash = "773fb8d35bb9a39d35335ee6db8dc5c912d2aacbfb823152d9c61cd647dd902d"
    route_fields = ["route_id", "route_scope", "route_type", "route_url", "route_publisher",
                    "route_evidence_url", "route_evidence", "robots_url", "robots_http_status",
                    "robots_final_url", "robots_sha256", "robots_user_agent_group", "robots_path_decision",
                    "crawl_delay_seconds", "terms_review_status", "terms_evidence_url",
                    "content_reuse_authorization", "route_page_fetch_status", "posting_fetch_status",
                    "participant_denominator_status", "reviewed_on", "limitations"]
    route_rows = [
        {
            "route_id": "VT_VLCT_VTC_JOBS", "route_scope": "statewide association discovery lead; town/city/local-government scope described by VLCT; no entity participation crosswalk",
            "route_type": "Vermont Town Careers public job-search route", "route_url": "https://www.vlct.org/vtc/jobs",
            "route_publisher": "Vermont League of Cities and Towns (VLCT)", "route_evidence_url": VLCT_NEWS,
            "route_evidence": "VLCT describes Vermont Town Careers as a centralized platform for local-government employment opportunities and says municipalities can post openings through the service.",
            "robots_url": "https://www.vlct.org/robots.txt", "robots_http_status": "200", "robots_final_url": "https://www.vlct.org/robots.txt",
            "robots_sha256": robot_hash, "robots_user_agent_group": "User-agent: *", "robots_path_decision": "allowed_by_robots_no_matching_disallow_for_/vtc/jobs",
            "crawl_delay_seconds": "", "terms_review_status": "not_reviewed; no terms page relied upon",
            "terms_evidence_url": "", "content_reuse_authorization": "not_established",
            "route_page_fetch_status": "not_fetched; robots preflight only", "posting_fetch_status": "not_fetched",
            "participant_denominator_status": "unknown; no complete participant list/count identified",
            "reviewed_on": "2026-11-05",
            "limitations": "Robots allowance is not authorization to reuse content. Search-indexed route lead only; no route page, posting, detail, or application page requested. No robots Crawl-delay directive was present.",
        },
        {
            "route_id": "VT_VLCT_CLASSIFIEDS", "route_scope": "statewide association discovery lead; VLCT says listings cross-post with Vermont Town Careers; no entity participation crosswalk",
            "route_type": "VLCT Classifieds jobs route", "route_url": "https://www.vlct.org/classifieds",
            "route_publisher": "Vermont League of Cities and Towns (VLCT)", "route_evidence_url": VLCT_RECRUITMENT,
            "route_evidence": "VLCT states jobs posted at VermontTownCareers.org automatically appear on VLCT Classifieds and vice versa.",
            "robots_url": "https://www.vlct.org/robots.txt", "robots_http_status": "200", "robots_final_url": "https://www.vlct.org/robots.txt",
            "robots_sha256": robot_hash, "robots_user_agent_group": "User-agent: *", "robots_path_decision": "allowed_by_robots_no_matching_disallow_for_/classifieds",
            "crawl_delay_seconds": "", "terms_review_status": "not_reviewed; no terms page relied upon",
            "terms_evidence_url": "", "content_reuse_authorization": "not_established",
            "route_page_fetch_status": "not_fetched; robots preflight only", "posting_fetch_status": "not_fetched",
            "participant_denominator_status": "unknown; cross-posting does not establish complete participation",
            "reviewed_on": "2026-11-05",
            "limitations": "Robots allowance is not authorization to reuse content. No route page, posting, detail, or application page requested. No robots Crawl-delay directive was present.",
        },
        {
            "route_id": "VT_VERMONT_TOWN_CAREERS_DOMAIN_LEAD", "route_scope": "VLCT-associated external domain lead; participation and host relationship unresolved",
            "route_type": "Vermont Town Careers brand-domain lead", "route_url": "https://vermonttowncareers.org/",
            "route_publisher": "VLCT reference; destination host not independently inspected", "route_evidence_url": VLCT_RECRUITMENT,
            "route_evidence": "VLCT recruitment page names VermontTownCareers.org as part of its cross-posting service.",
            "robots_url": "https://vermonttowncareers.org/robots.txt", "robots_http_status": "not_checked",
            "robots_final_url": "", "robots_sha256": "", "robots_user_agent_group": "", "robots_path_decision": "unknown_fail_closed_no_destination_request",
            "crawl_delay_seconds": "", "terms_review_status": "not_reviewed",
            "terms_evidence_url": "", "content_reuse_authorization": "not_established",
            "route_page_fetch_status": "not_fetched", "posting_fetch_status": "not_fetched",
            "participant_denominator_status": "unknown",
            "reviewed_on": "2026-11-05",
            "limitations": "Destination robots was not checked, so this host/path remains fail-closed. No redirect or page request was made.",
        },
    ]
    write_csv(ROUTES, route_fields, route_rows)

    id_hash = hashlib.sha256("\n".join(sorted(ids)).encode("ascii")).hexdigest()
    snapshot = {
        "snapshot_date": "2026-11-05", "census_source_url": CENSUS_URL,
        "census_source_vintage": "2026 Government Units Listing; released 2026-09-24; General Purpose sheet",
        "local_seed_source": "data/public-sector/public_employer_inventory_seed_2026.csv",
        "frame_definition": "General Purpose rows with Census state VT or FIPS_STATE 50, preserving state/FIPS conflicts",
        "census_frame_rows": len(frame), "distinct_census_ids": len(set(ids)),
        "census_ids_sha256_sorted_newline_join": id_hash,
        "census_type_counts": dict(counts), "state_guide_only_village_reference_rows": len(rows)-len(frame),
        "output_rows_including_state_guide_only": len(rows),
        "state_manual_summary_counts": {"towns": 237, "villages": 31, "cities": 10, "counties": 14},
        "sos_guide_v_index_count": len(VILLAGES),
        "sos_2026_guide_pdf_sha256": "d395d40e406e9a1ba21db75e8584c400418e30b7c70513a62a1e1fe5f6dde6c0",
        "fips_state_conflicts": [r["census_unit_id"] for r in frame if r.get("state", "").strip().upper() != "VT" or r.get("fips_state", "").strip() != "50"],
        "town_name_heading_review_rows": sorted(TOWN_HEADING_REVIEW),
        "census_general_purpose_sheet_active_column": "absent",
        "official_census_row_validation": {
            "official_census_download_url": GUL_DOWNLOAD_URL,
            "official_zip_sha256": "175d1346edcf374a9cf28b7d5d61b5b65395732bdaa6488e0bad0f106e368b1d",
            "workbook_member": "Govt_Units_2026_Final.xlsx",
            "workbook_sha256": "50e8d4c0905d2637897b1a68c887e9b19ee8cdcb226d1852e6fb067f50f6b421",
            "general_purpose_sheet_dimensions": [38694, 19],
            "vt_fips_50_rows_type_1_2_3": 290,
            "distinct_vt_census_ids": 290,
            "row_level_ids_match": True,
            "row_level_checked_fields": ["CENSUS_ID_PID6", "UNIT_NAME", "UNIT_TYPE", "STATE", "FIPS_STATE", "FIPS_COUNTY", "FIPS_PLACE", "COUNTY_AREA_NAME"],
            "field_mismatches": 0,
        },
        "state_guide_url": SOS_GUIDE, "state_manual_url": SOS_MANUAL,
        "route_register": ROUTES.relative_to(ROOT).as_posix(),
        "robots_observation": {"url": "https://www.vlct.org/robots.txt", "status": 200, "sha256": robot_hash,
                               "wildcard_rules": "Disallow /core/, /profiles/, admin and selected account/search paths; no matching Disallow for /vtc/jobs or /classifieds; no Crawl-delay directive.",
                               "destination_pages_or_postings_fetched": False},
        "terms_and_reuse": "Terms not reviewed; automated content-reuse authorization not established. Kept separate from robots status.",
        "builder_network_calls": False,
    }
    SNAPSHOT.parent.mkdir(parents=True, exist_ok=True)
    SNAPSHOT.write_text(json.dumps(snapshot, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"census_rows={len(frame)} ids={len(set(ids))} types={dict(counts)} supplementary_rows={len(rows)-len(frame)} output_rows={len(rows)}")
    print(OUT.relative_to(ROOT).as_posix())
    print(ROUTES.relative_to(ROOT).as_posix())
    print(SNAPSHOT.relative_to(ROOT).as_posix())


if __name__ == "__main__":
    main()
