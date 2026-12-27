#!/usr/bin/env python3
"""Build a source-faithful tribal recognition seed from the 2026 Federal Register notice."""

from __future__ import annotations

import argparse
import csv
import json
import urllib.request
import xml.etree.ElementTree as ET
from datetime import date
from pathlib import Path
from urllib.robotparser import RobotFileParser


NOTICE_ID = "2026-01899"
API_URL = f"https://www.federalregister.gov/api/v1/documents/{NOTICE_ID}.json"
ROBOTS_URL = "https://www.federalregister.gov/robots.txt"
USER_AGENT = "TalentOSPublicSectorInventory/1.0"
PDF_URL = "https://www.govinfo.gov/content/pkg/FR-2026-01-30/pdf/2026-01899.pdf"
REFERENCE_TARGETS = {
    355: 534,
    359: 504,
    538: 534,
    573: 504,
}
REPRESENTATIVE_ENTRY_IDS = {504, 534}


def get(url: str, accept: str = "*/*") -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": accept})
    with urllib.request.urlopen(request, timeout=30) as response:
        if response.status != 200:
            raise RuntimeError(f"Unexpected HTTP status {response.status} for {url}")
        return response.read()


def local_name(tag: str) -> str:
    return tag.split("}")[-1]


def flatten(element: ET.Element) -> str:
    return " ".join("".join(element.itertext()).split())


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=Path("data/public-sector/public_sector_tribal_recognition_seed_2026.csv"))
    args = parser.parse_args()

    robots = get(ROBOTS_URL).decode("utf-8", "replace")
    robot_parser = RobotFileParser()
    robot_parser.set_url(ROBOTS_URL)
    robot_parser.parse(robots.splitlines())
    if not robot_parser.can_fetch(USER_AGENT, API_URL):
        raise RuntimeError("Robots policy disallows the Federal Register document API")

    metadata_bytes = get(API_URL, "application/json")
    metadata = json.loads(metadata_bytes)
    if metadata.get("document_number") != NOTICE_ID or metadata.get("publication_date") != "2026-01-30":
        raise RuntimeError("Federal Register API response did not match the expected 2026 tribal notice")
    xml_url = metadata.get("full_text_xml_url")
    if not xml_url or not robot_parser.can_fetch(USER_AGENT, xml_url):
        raise RuntimeError("Missing or disallowed Federal Register XML URL")
    root = ET.fromstring(get(xml_url, "application/xml,text/xml"))

    section = ""
    entries: list[tuple[str, str]] = []
    for element in root.iter():
        tag = local_name(element.tag)
        text = flatten(element)
        if tag == "HD" and "Recognized by and Eligible To Receive Services From the United States Bureau of Indian Affairs" in text:
            if text.startswith("Indian Tribal Entities Within"):
                section = "contiguous_48_states"
            elif text.startswith("Native Entities Within the State of Alaska"):
                section = "alaska"
            else:
                section = ""
        elif tag == "FP" and section and text:
            entries.append((section, text))

    if len(entries) != 577:
        raise RuntimeError(f"Expected 577 source list entries from 2026 notice; parsed {len(entries)}")
    if "This notice publishes the current list of 575 Tribal entities" not in metadata.get("abstract", ""):
        # The API abstract is normally present. The official PDF remains the authoritative count.
        raise RuntimeError("The expected 575-entity notice abstract was not present in the API metadata")

    args.output.parent.mkdir(parents=True, exist_ok=True)
    fields = [
        "source_entry_id", "source_name_as_listed", "region_section", "notice_entry_kind",
        "federal_recognition_status", "recognition_notice_entity_count", "official_count_treatment", "source_vintage",
        "source_id", "official_register_html_url", "official_pdf_url", "xml_source_url",
        "retrieved_on", "tribal_government_homepage", "official_careers_url", "board_vendor",
        "board_tenant", "board_status", "fetch_status", "parse_status",
        "job_payload_evidence_status", "crawl_rules_status", "schedule_viability_status",
        "dedup_or_parentage_note",
    ]
    with args.output.open("w", newline="", encoding="utf-8-sig") as output_file:
        writer = csv.DictWriter(output_file, fieldnames=fields)
        writer.writeheader()
        for index, (region, name) in enumerate(entries, 1):
            is_reference = index in REFERENCE_TARGETS
            is_representative = index in REPRESENTATIVE_ENTRY_IDS
            if is_representative:
                entry_kind = "authorized_representative_entity"
                recognition_status = "listed_representative_entity_not_counted_as_separate_tribe"
                count_treatment = "listed_not_counted_separately"
                note = "The 2023 BIA notice says this authorized representative entity is listed but not included as a separate Tribe in the official count; it acts on behalf of separately listed, count-included recognized communities. Preserve this representative record separately from those communities."
            elif is_reference:
                target_id = REFERENCE_TARGETS[index]
                entry_kind = "recognized_entity_with_authorized_representation_reference"
                recognition_status = "listed_and_included_in_official_count"
                count_treatment = "included_in_official_count"
                note = f"This separately listed recognized community is included in the official count. Its See reference points to authorized representative entry FR-2026-01899-{target_id:03d}; retain this community as a separate counted entity."
            elif name.startswith("Lumbee Tribe of North Carolina"):
                entry_kind = "recognized_entity_with_service_conditions_in_notice"
                recognition_status = "listed_and_included_in_official_count"
                count_treatment = "included_in_official_count"
                note = "Counted recognition entity; the notice states service eligibility conditions and timing. Preserve the source caveat."
            else:
                entry_kind = "recognized_entity_entry"
                recognition_status = "listed_and_included_in_official_count"
                count_treatment = "included_in_official_count"
                note = "Separately listed recognized entity included in the official count; preserve the exact source name."
            writer.writerow({
                "source_entry_id": f"FR-2026-01899-{index:03d}",
                "source_name_as_listed": name,
                "region_section": region,
                "notice_entry_kind": entry_kind,
                "federal_recognition_status": recognition_status,
                "recognition_notice_entity_count": 575,
                "official_count_treatment": count_treatment,
                "source_vintage": "Federal Register notice 2026-01899; 91 FR 4102; published 2026-01-30",
                "source_id": "federal_register_tribes_2026_01899",
                "official_register_html_url": metadata.get("html_url"),
                "official_pdf_url": PDF_URL,
                "xml_source_url": xml_url,
                "retrieved_on": date.today().isoformat(),
                "tribal_government_homepage": "",
                "official_careers_url": "",
                "board_vendor": "",
                "board_tenant": "",
                "board_status": "not_discovered",
                "fetch_status": "api_and_xml_200",
                "parse_status": "entry_extracted",
                "job_payload_evidence_status": "not_tested_no_job_payload",
                "crawl_rules_status": "robots_allowed_for_api_and_xml",
                "schedule_viability_status": "not_applicable_inventory_only",
                "dedup_or_parentage_note": note,
            })
    print(f"output={args.output}")
    print(f"entries={len(entries)}")
    section_counts = {
        "contiguous_48_states": sum(1 for section, _ in entries if section == "contiguous_48_states"),
        "alaska": sum(1 for section, _ in entries if section == "alaska"),
    }
    print(f"sections={section_counts}")
    print(f"see_reference_candidates={sum(1 for _, n in entries if '(See Pribilof Islands' in n or '(See Native Village of Venetie' in n)}")


if __name__ == "__main__":
    main()
