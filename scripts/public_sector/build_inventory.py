#!/usr/bin/env python3
"""Build a reproducible public-employer inventory seed from Census 2026 GUL."""

from __future__ import annotations

import argparse
import csv
import hashlib
import io
import urllib.request
import zipfile
from collections import Counter
from datetime import date
from pathlib import Path

from openpyxl import load_workbook


SOURCE_URL = "https://www2.census.gov/programs-surveys/gus/datasets/2026/gov_units_2026.zip"
SOURCE_PAGE = "https://www.census.gov/data/datasets/2026/econ/gus/public-use-files.html"
SOURCE_VINTAGE = "2026 Government Units Listing, released 2026-09-24"
SHEETS = {
    "General Purpose": "general_purpose_government",
    "Special District": "special_district_government",
    "School District": "school_district_or_education_service_agency",
    "DEP School Dist": "dependent_school_system",
    "Public Pension Sys": "public_pension_system",
}
OUTPUT_FIELDS = [
    "inventory_row_id", "census_unit_id", "source_sheet", "source_category",
    "entity_name", "entity_type_code", "entity_type_label", "function_code",
    "function_label", "parent_census_unit_id", "parent_name", "active_in_source",
    "official_homepage_candidate", "careers_url", "board_vendor", "board_tenant",
    "board_status", "fetch_status", "parse_status", "payload_evidence_status",
    "crawl_rules_status", "schedule_viability_status", "state", "fips_state",
    "fips_county", "fips_place", "county_area_name", "city", "zip", "address1",
    "address2", "source_vintage", "inventory_source_id", "retrieved_on",
]


def load_xlsx(source_path: Path | None) -> bytes:
    if source_path:
        return source_path.read_bytes()
    request = urllib.request.Request(SOURCE_URL, headers={"User-Agent": "TalentOS public-sector inventory research/1.0"})
    with urllib.request.urlopen(request, timeout=45) as response:
        return response.read()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source-xlsx", type=Path, help="Use a previously downloaded Census workbook")
    parser.add_argument("--output", type=Path, default=Path("data/public-sector/public_employer_inventory_seed_2026.csv"))
    args = parser.parse_args()

    payload = load_xlsx(args.source_xlsx)
    digest = hashlib.sha256(payload).hexdigest()
    with zipfile.ZipFile(io.BytesIO(payload)) as archive:
        xlsx_name = next((name for name in archive.namelist() if name.lower().endswith(".xlsx")), None)
        workbook_bytes = payload if "xl/workbook.xml" in archive.namelist() else archive.read(xlsx_name) if xlsx_name else None
        if not workbook_bytes:
            raise RuntimeError("Census archive did not contain an .xlsx workbook")
    workbook = load_workbook(io.BytesIO(workbook_bytes), read_only=True, data_only=True)
    missing = set(SHEETS) - set(workbook.sheetnames)
    if missing:
        raise RuntimeError(f"Expected Census sheets are missing: {sorted(missing)}")

    args.output.parent.mkdir(parents=True, exist_ok=True)
    counts: Counter[str] = Counter()
    active_counts: Counter[str] = Counter()
    ids: Counter[str] = Counter()
    retrieved = date.today().isoformat()
    with args.output.open("w", newline="", encoding="utf-8-sig") as output_file:
        writer = csv.DictWriter(output_file, fieldnames=OUTPUT_FIELDS, extrasaction="ignore")
        writer.writeheader()
        for sheet_name, category in SHEETS.items():
            sheet = workbook[sheet_name]
            rows = sheet.iter_rows(values_only=True)
            headers = [str(value).strip() if value is not None else "" for value in next(rows)]
            for row in rows:
                record = dict(zip(headers, row))
                census_id = str(record.get("CENSUS_ID_PID6") or "").strip()
                if not census_id:
                    continue
                ids[census_id] += 1
                counts[category] += 1
                active = str(record.get("ACTIVE") or "").strip().upper()
                if active == "Y":
                    active_counts[category] += 1
                unit_type = str(record.get("UNIT_TYPE") or "")
                unit_code, _, unit_label = unit_type.partition(" - ")
                function = str(record.get("FUNCTION_NAME") or record.get("ACTIVITY_NAME") or "")
                function_code, _, function_label = function.partition(" - ")
                row_id = f"census-gul-2026:{category}:{census_id}"
                writer.writerow({
                    "inventory_row_id": row_id,
                    "census_unit_id": census_id,
                    "source_sheet": sheet_name,
                    "source_category": category,
                    "entity_name": record.get("UNIT_NAME"),
                    "entity_type_code": unit_code,
                    "entity_type_label": unit_label,
                    "function_code": function_code,
                    "function_label": function_label,
                    "parent_census_unit_id": record.get("PARENT_CENSUS_ID_PID6"),
                    "parent_name": record.get("PARENT_UNIT_NAME"),
                    "active_in_source": active or None,
                    "official_homepage_candidate": record.get("WEB_ADDRESS"),
                    "careers_url": "",
                    "board_vendor": "",
                    "board_tenant": "",
                    "board_status": "not_reviewed",
                    "fetch_status": "not_tested",
                    "parse_status": "not_tested",
                    "payload_evidence_status": "not_observed",
                    "crawl_rules_status": "not_reviewed",
                    "schedule_viability_status": "not_tested",
                    "state": record.get("STATE"),
                    "fips_state": record.get("FIPS_STATE"),
                    "fips_county": record.get("FIPS_COUNTY"),
                    "fips_place": record.get("FIPS_PLACE"),
                    "county_area_name": record.get("COUNTY_AREA_NAME"),
                    "city": record.get("CITY"),
                    "zip": record.get("ZIP"),
                    "address1": record.get("ADDRESS1"),
                    "address2": record.get("ADDRESS2"),
                    "source_vintage": SOURCE_VINTAGE,
                    "inventory_source_id": "census_gul_2026",
                    "retrieved_on": retrieved,
                })

    print(f"output={args.output}")
    print(f"source_sha256={digest}")
    print(f"rows={sum(counts.values())}")
    print(f"unique_census_ids={len(ids)}")
    print(f"ids_repeated_across_source_sheets={sum(1 for count in ids.values() if count > 1)}")
    for category in SHEETS.values():
        print(f"{category}: rows={counts[category]} active={active_counts[category]}")


if __name__ == "__main__":
    main()
