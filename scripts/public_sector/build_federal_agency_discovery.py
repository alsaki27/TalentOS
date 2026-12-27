#!/usr/bin/env python3
"""Build a source-faithful lead list from USAGov's federal agency index."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import shutil
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date
from html.parser import HTMLParser
from pathlib import Path
from urllib.robotparser import RobotFileParser


SOURCE_URL = "https://www.usa.gov/agency-index/"
ROBOTS_URL = "https://www.usa.gov/robots.txt"
USER_AGENT = "TalentOSPublicSectorInventory/1.0"


class AgencyIndexParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.rows: list[dict[str, str]] = []
        self._current: dict[str, str] | None = None
        self._pending: dict[str, str] | None = None
        self._button_depth = 0
        self._button_text: list[str] = []
        self._content_depth = 0
        self._website_field_depth = 0
        self._anchor_href: str | None = None
        self._anchor_text: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attributes = dict(attrs)
        if tag == "button" and attributes.get("data-agency-name"):
            self._pending = {
                "directory_node_id": attributes.get("data-node-id", ""),
                "directory_key": attributes.get("data-agency-name", ""),
                "agency_name_from_directory": "",
                "official_website_candidate": "",
                "website_link_label": "",
            }
            self._button_depth = 1
            self._button_text = []
        elif self._button_depth and tag == "button":
            self._button_depth += 1

        if (
            tag == "div"
            and self._pending is not None
            and attributes.get("id") == self._pending["directory_key"]
        ):
            self._current = self._pending
            self._pending = None
            self._content_depth = 1
        elif tag == "div" and self._content_depth:
            self._content_depth += 1

        if tag == "p" and "field--name-field-website" in attributes.get("class", "").split():
            self._website_field_depth += 1
        if self._website_field_depth and tag == "a":
            self._anchor_href = attributes.get("href")
            self._anchor_text = []

    def handle_data(self, data: str) -> None:
        if self._button_depth:
            self._button_text.append(data)
        if self._anchor_href is not None:
            self._anchor_text.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self._anchor_href is not None:
            if self._current is not None and not self._current["official_website_candidate"]:
                self._current["official_website_candidate"] = urllib.parse.urljoin(SOURCE_URL, self._anchor_href)
                self._current["website_link_label"] = " ".join(" ".join(self._anchor_text).split())
            self._anchor_href = None
            self._anchor_text = []
        elif tag == "p" and self._website_field_depth:
            self._website_field_depth -= 1

        if tag == "div" and self._content_depth:
            self._content_depth -= 1
            if self._content_depth == 0 and self._current is not None:
                self.rows.append(self._current)
                self._current = None

        if tag == "button" and self._button_depth:
            self._button_depth -= 1
            if self._button_depth == 0 and self._pending is not None:
                self._pending["agency_name_from_directory"] = " ".join(" ".join(self._button_text).split())
                self._button_text = []


class LetterLinksParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.letters: dict[str, str] = {}

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag != "a":
            return
        href = dict(attrs).get("href", "") or ""
        match = re.fullmatch(r"/agency-index/([a-z])#([A-Z])", href)
        if match:
            self.letters[match.group(2)] = urllib.parse.urljoin(SOURCE_URL, f"{match.group(1)}")


def get(url: str) -> bytes:
    curl = shutil.which("curl.exe") or shutil.which("curl")
    if curl:
        result = subprocess.run(
            [curl, "--silent", "--show-error", "--fail", "--location", "--max-time", "30", "--user-agent", USER_AGENT, url],
            check=False,
            capture_output=True,
        )
        if result.returncode == 0:
            return result.stdout
        last_error: Exception | None = RuntimeError(result.stderr.decode("utf-8", "replace").strip())
    else:
        last_error = None
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                if response.status != 200:
                    raise RuntimeError(f"Unexpected HTTP status {response.status} for {url}")
                return response.read()
        except urllib.error.URLError as error:
            last_error = error
            if attempt < 2:
                time.sleep(2 ** attempt)
    raise RuntimeError(f"Could not retrieve {url}: {last_error}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("data/public-sector/public_sector_federal_agency_discovery.csv"),
    )
    parser.add_argument(
        "--node-output",
        type=Path,
        default=Path("data/public-sector/public_sector_federal_agency_node_seed.csv"),
    )
    parser.add_argument("--robots-cache", type=Path)
    parser.add_argument("--snapshot-date", default=date.today().isoformat())
    parser.add_argument(
        "--snapshot-dir",
        type=Path,
        default=Path("data/public-sector/source-snapshots"),
    )
    args = parser.parse_args()

    robots_bytes = args.robots_cache.read_bytes() if args.robots_cache else get(ROBOTS_URL)
    robots_text = robots_bytes.decode("utf-8", "replace")
    robot_parser = RobotFileParser()
    robot_parser.set_url(ROBOTS_URL)
    robot_parser.parse(robots_text.splitlines())
    if not robot_parser.can_fetch(USER_AGENT, SOURCE_URL):
        raise RuntimeError("Robots policy disallows the published USA.gov agency-index URL")
    crawl_delay = robot_parser.crawl_delay(USER_AGENT) or robot_parser.crawl_delay("*") or 0
    args.snapshot_dir.mkdir(parents=True, exist_ok=True)
    request_time: float | None = None

    def load_page(url: str, key: str) -> bytes:
        nonlocal request_time
        snapshot = args.snapshot_dir / f"usa_gov_agency_index_{key}_{args.snapshot_date}.html"
        if snapshot.exists():
            return snapshot.read_bytes()
        if request_time is not None and crawl_delay:
            remaining = crawl_delay - (time.monotonic() - request_time)
            if remaining > 0:
                time.sleep(remaining)
        page_bytes = get(url)
        request_time = time.monotonic()
        snapshot.write_bytes(page_bytes)
        return page_bytes

    root_page = load_page(SOURCE_URL, "a")
    if request_time is None and crawl_delay:
        # The root page is a cached snapshot, so treat it as the most recent fetch.
        request_time = time.monotonic()
    letters_parser = LetterLinksParser()
    letters_parser.feed(root_page.decode("utf-8", "replace"))
    pages = [("A", SOURCE_URL, root_page)]
    for letter, url in sorted(letters_parser.letters.items()):
        pages.append((letter, url, load_page(url, letter.lower())))

    digest_builder = hashlib.sha256()
    combined_rows: list[dict[str, str]] = []
    for letter, url, page_bytes in pages:
        digest_builder.update(url.encode("utf-8"))
        digest_builder.update(b"\0")
        digest_builder.update(page_bytes)
        index = AgencyIndexParser()
        index.feed(page_bytes.decode("utf-8", "replace"))
        for row in index.rows:
            row["directory_letter"] = letter
        combined_rows.extend(index.rows)
    digest = digest_builder.hexdigest()

    fields = [
        "discovery_id", "directory_letter", "directory_node_id", "directory_key", "agency_name_from_directory",
        "entity_type_candidate", "official_website_candidate", "website_link_label",
        "official_careers_url", "source_id", "source_vintage", "retrieved_on",
        "directory_response_sha256", "employer_status", "parentage_status",
        "career_board_status", "verification_note",
    ]
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("w", newline="", encoding="utf-8-sig") as output_file:
        writer = csv.DictWriter(output_file, fieldnames=fields)
        writer.writeheader()
        for row_number, row in enumerate(combined_rows, 1):
            writer.writerow({
                **row,
                "discovery_id": f"usagov-agency-{row['directory_node_id']}-{row['directory_letter']}-{row_number:03d}",
                "entity_type_candidate": "unclassified_federal_agency_directory_lead",
                "official_careers_url": "",
                "source_id": "usagov_federal_agency_index",
                "source_vintage": f"USAGov A-Z index page fetched {args.snapshot_date}",
                "retrieved_on": date.today().isoformat(),
                "directory_response_sha256": digest,
                "employer_status": "unresolved_directory_lead",
                "parentage_status": "unresolved",
                "career_board_status": "not_discovered",
                "verification_note": (
                    "Directory lead only. USAGov's index includes departments, agencies, corporations, "
                    "instrumentalities, and government-sponsored enterprises. Confirm legal employer, "
                    "operating status, parentage, official site, and career path before treating as an employer. "
                    "No linked agency or job-board page was fetched."
                ),
            })

    grouped: dict[str, list[dict[str, str]]] = {}
    for row in combined_rows:
        grouped.setdefault(row["directory_node_id"], []).append(row)
    node_fields = [
        "source_node_id", "agency_name_candidates_json", "directory_letters", "source_entry_count",
        "homepage_candidates_json", "homepage_candidate_status", "official_careers_url",
        "source_id", "source_vintage", "directory_snapshot_sha256", "employer_status",
        "parentage_status", "career_board_status", "verification_note",
    ]
    args.node_output.parent.mkdir(parents=True, exist_ok=True)
    with args.node_output.open("w", newline="", encoding="utf-8-sig") as output_file:
        writer = csv.DictWriter(output_file, fieldnames=node_fields)
        writer.writeheader()
        for node_id, entries in sorted(grouped.items(), key=lambda item: int(item[0])):
            names = sorted({entry["agency_name_from_directory"] for entry in entries}, key=str.casefold)
            letters = sorted({entry["directory_letter"] for entry in entries})
            homepages = sorted({entry["official_website_candidate"] for entry in entries if entry["official_website_candidate"]})
            writer.writerow({
                "source_node_id": node_id,
                "agency_name_candidates_json": json.dumps(names, ensure_ascii=False),
                "directory_letters": ",".join(letters),
                "source_entry_count": len(entries),
                "homepage_candidates_json": json.dumps(homepages, ensure_ascii=False),
                "homepage_candidate_status": "single_shared_candidate_across_directory_aliases" if len(homepages) == 1 else "conflicting_or_missing_homepage_candidates",
                "official_careers_url": "",
                "source_id": "usagov_federal_agency_index",
                "source_vintage": f"USAGov A-Z index page fetched {args.snapshot_date}",
                "directory_snapshot_sha256": digest,
                "employer_status": "unresolved_directory_lead",
                "parentage_status": "unresolved",
                "career_board_status": "not_discovered",
                "verification_note": (
                    "Source-node rollup only. All alternate directory names and homepage candidates are retained. "
                    "A shared directory node ID is a source grouping, not proof of one legal employer or hiring unit. "
                    "Confirm employer status, parentage, official site, and career path before treating as an employer."
                ),
            })

    print(f"output={args.output}")
    print(f"node_output={args.node_output}")
    print(f"directory_sha256={digest}")
    print(f"letter_pages={len(pages)}")
    print(f"agency_directory_leads={len(combined_rows)}")
    print(f"unique_source_node_ids={len(grouped)}")
    print(f"crawl_delay_seconds={crawl_delay}")


if __name__ == "__main__":
    main()
