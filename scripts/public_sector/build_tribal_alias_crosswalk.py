"""Build a source-text crosswalk for explicit See references in the BIA notice."""
import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "data/public-sector/public_sector_tribal_recognition_seed_2026.csv"
OUTPUT = ROOT / "data/public-sector/public_sector_tribal_reference_crosswalk_2026.csv"

TARGETS = {
    "FR-2026-01899-355": "FR-2026-01899-534",
    "FR-2026-01899-359": "FR-2026-01899-504",
    "FR-2026-01899-538": "FR-2026-01899-534",
    "FR-2026-01899-573": "FR-2026-01899-504",
}

with SOURCE.open(newline="", encoding="utf-8-sig") as stream:
    rows = list(csv.DictReader(stream))
by_id = {row["source_entry_id"]: row for row in rows}
output = []
for source_id, target_id in TARGETS.items():
    source = by_id[source_id]
    target = by_id[target_id]
    if source["notice_entry_kind"] != "recognized_entity_with_authorized_representation_reference":
        raise ValueError(f"Expected a counted recognized community with a See reference: {source_id}")
    if target["notice_entry_kind"] != "authorized_representative_entity":
        raise ValueError(f"Reference target is not an authorized representative entry: {target_id}")
    if f"(See {target['source_name_as_listed'].split(' (')[0]}" not in source["source_name_as_listed"]:
        raise ValueError(f"Target name is not present in source reference: {source_id} -> {target_id}")
    output.append({
        "crosswalk_id": f"{source_id}_to_{target_id}",
        "source_entry_id": source_id,
        "source_name_as_listed": source["source_name_as_listed"],
        "target_entry_id": target_id,
        "target_name_as_listed": target["source_name_as_listed"],
        "source_region": source["region_section"],
        "target_region": target["region_section"],
        "relationship_type": "counted_recognized_community_represented_by_listed_entity",
        "evidence_basis": "The 2026 notice's See text names the authorized representative; the target entry lists the represented communities in parentheses. The 2023 BIA notice explains that the representatives act for those communities and are not counted as separate Tribes.",
        "historical_bia_context": "The 2023 BIA notice withdrew an earlier clarification that had removed the two Alaska representative entities from the list, returned them to the list, and clarified the count treatment.",
        "historical_notice_url": "https://www.govinfo.gov/content/pkg/FR-2023-08-11/pdf/2023-17195.pdf",
        "source_count_treatment": source["official_count_treatment"],
        "target_count_treatment": target["official_count_treatment"],
        "notice_level_resolution": "reference target confirmed; represented community remains a separate counted source entry",
        "canonical_legal_identity_status": "distinct_counted_community_and_authorized_representative; no merge",
        "count_reconciliation_status": "reconciled: 577 listed rows minus 2 representative rows not counted separately equals 575 recognized entities",
        "source_notice_url": source["official_pdf_url"],
    })

fields = list(output[0]) if output else []
with OUTPUT.open("w", newline="", encoding="utf-8-sig") as stream:
    writer = csv.DictWriter(stream, fieldnames=fields)
    writer.writeheader()
    writer.writerows(output)
print(f"crosswalk_rows={len(output)} distinct_targets={len({row['target_entry_id'] for row in output})} output={OUTPUT}")
