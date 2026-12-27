"""Record ESC Region 13's publisher-reported scope and the site-use gate."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
SOURCE_ID = "texas_esc13_school_and_charter_job_routes"
TEST_ID = "PSJ-0175"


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


def main() -> None:
    snapshot = {
        "source_id": SOURCE_ID,
        "reviewed_at_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "tea_index_url": "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites",
        "tea_legacy_url_reviewed": "https://legacycms.tea.texas.gov/about-tea/other-services/education-service-centers/texas-educator-job-sites",
        "tea_lists_routes": ["Opportunities at School Districts", "Opportunities at Charter Schools"],
        "official_esc13_routes_resolve_to": "https://esc13.net/careers",
        "official_scope_page": "https://esc13.net/who-we-serve/",
        "publisher_reported_service_scope": {
            "school_districts": 53,
            "charter_schools": 27,
            "higher_education_institutions": 8,
            "private_schools": 18,
        },
        "terms_url": "https://esc13.net/terms-and-conditions/terms",
        "terms_use_limit": "Temporary download of one copy for personal, non-commercial transitory viewing only; prohibits modifying/copying materials, commercial use, public display, and transfer/mirroring.",
        "terms_effect_on_discovery": "Do not extract or retain the entity roster or career-link directory without additional authorization. Aggregate service-area counts are recorded as publisher-reported scope only.",
        "third_party_applitrack_scope": "A shared Frontline/AppliTrack route surfaced in search results with a 15-participant district list, but no current official ESC13 evidence of this as the complete service-area board roster was established; not treated as the board denominator.",
        "third_party_esc13_jobboard_scope": "A separately indexed Region 13-branded board surfaced in search results, but it was not linked from the reviewed official ESC13 pages; not directly queried or treated as an authorized source.",
        "individual_entity_rows_or_job_records_retained": 0,
        "automated_feed_tested": False,
        "access_status": "Official career-discovery route confirmed; systematic roster/link extraction and any job-content reuse held under published site terms pending authorization.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc13_source_scope_gate_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    upsert(DATA / "public_sector_source_registry.csv", "source_id", {
        "source_id": SOURCE_ID,
        "scope": "texas_region_13_district_and_charter_employment_routes",
        "source_type": "official_regional_school_career_route_directory_lead",
        "official_source_url": snapshot["tea_index_url"],
        "source_vintage": f"TEA and ESC13 source/scope/terms pages reviewed {DATE}",
        "source_key_or_identifier": "Publisher-reported aggregate service scope only; no entity IDs retained",
        "coverage_and_use": "TEA links school-district and charter-school opportunities to ESC13. ESC13 reports 53 school districts and 27 charter schools in its assigned region; this is regional scope, not proof that all participate in one job board.",
        "official_employer": "Education Service Center Region 13 and separate district/charter employers",
        "official_career_url": "https://esc13.net/careers",
        "final_url": "https://esc13.net/who-we-serve/",
        "vendor_or_tenant": "Entity-level job routes vary; shared board/tenant coverage unresolved",
        "fetch_status": "Official pages reviewed through web interface; no local roster extraction or job page fetch",
        "parse_status": "Aggregate scope counts and TEA route labels recorded; no entity rows copied",
        "payload_evidence_status": "No job payload requested or retained",
        "crawl_rules_status": "ESC13 Website Terms of Service permit only personal, non-commercial transitory viewing and prohibit copying, public display, transfer, or mirroring. No authorization for systematic roster extraction identified.",
        "schedule_viability_status": "not cleared for systematic entity-link extraction or job-content collection without authorization",
        "board_verification_status": "official TEA-to-ESC13 career-discovery route confirmed; board participation, entity roster, feeds, and coverage remain unresolved",
        "provenance_or_caveat": "Publisher-reported service counts: 53 school districts, 27 charters, 8 higher-education institutions, 18 private schools. Counts are source scope only, not job-board participants. A 15-district AppliTrack cohort and a separate ESC13-branded board appeared in search results but were not treated as complete or authorized source frames. No outside contact or registration.",
    })

    upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
        "test_id": TEST_ID,
        "test_date": DATE,
        "source_id": SOURCE_ID,
        "official_employer": "Education Service Center Region 13 and separate district/charter employers",
        "official_career_url": "https://esc13.net/careers",
        "board_source_or_api_url": "https://esc13.net/who-we-serve/",
        "final_url": "https://esc13.net/who-we-serve/",
        "vendor": "Entity-level hiring platforms vary; no single vendor confirmed for complete coverage",
        "tenant": "ESC Region 13; 53 districts and 27 charters reported in service area",
        "fetch_method": "Reviewed TEA link destinations, ESC13 Who We Serve page, and ESC13 Website Terms of Service through web interface. No roster extraction or posting request.",
        "fetch_result": "TEA provides district and charter career routes through ESC13; ESC13 reports 53 districts, 27 charters, 8 higher-education institutions, and 18 private schools in its service region",
        "parse_result": "Aggregate scope only; no entity-level denominator, participation crosswalk, or board coverage verified",
        "job_payload_evidence": "No job payload requested or retained",
        "crawl_rules_and_terms_review": "ESC13 Website Terms of Service limit use to personal, non-commercial transitory viewing and prohibit copying, public display, transfer, or mirroring. No authorization for systematic roster or posting reuse identified.",
        "schedule_viability": "Not cleared for systematic roster extraction or job-content collection without authorization",
        "board_verification_status": "TEA-to-ESC13 route confirmed; no complete board participant roster or feed validated",
        "limits_or_next_action": "Keep aggregate ESC13 scope counts separate from the Texas Census frame and any board-participant denominator. Seek an authorized published export or permission before extracting the 53-district/27-charter route list. Search-result-only board leads are not treated as complete or authorized.",
    })
    print(f"source_id={SOURCE_ID}")
    print("reported_district_scope=53")
    print("reported_charter_scope=27")
    print("entity_rows_or_job_records_retained=0")
    print("systematic_extraction_status=held_by_published_site_terms")


if __name__ == "__main__":
    main()
