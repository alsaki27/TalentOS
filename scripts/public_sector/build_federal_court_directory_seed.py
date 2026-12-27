#!/usr/bin/env python3
"""Capture federal court website leads from the US Courts' published directory."""

from __future__ import annotations

import argparse
import csv
import hashlib
import re
import urllib.error
import urllib.parse
import urllib.request
from datetime import date
from html.parser import HTMLParser
from pathlib import Path
from urllib.robotparser import RobotFileParser


SOURCE_URL = "https://www.uscourts.gov/about-federal-courts/court-role-and-structure/court-website-links"
ROBOTS_URL = "https://www.uscourts.gov/robots.txt"
USER_AGENT = "TalentOSPublicSectorInventory/1.0"


class LinkParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.anchors: list[tuple[str, str]] = []
        self._href: str | None = None
        self._parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() == "a":
            self._href = dict(attrs).get("href")
            self._parts = []

    def handle_data(self, data: str) -> None:
        if self._href is not None:
            self._parts.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() == "a" and self._href is not None:
            self.anchors.append((" ".join(" ".join(self._parts).split()), self._href))
            self._href = None
            self._parts = []


def get(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=30) as response:
        if response.status != 200:
            raise RuntimeError(f"Unexpected HTTP status {response.status} for {url}")
        return response.read()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=Path("data/public-sector/public_sector_federal_court_discovery.csv"))
    args = parser.parse_args()

    robots_text = get(ROBOTS_URL).decode("utf-8", "replace")
    robot_parser = RobotFileParser()
    robot_parser.set_url(ROBOTS_URL)
    robot_parser.parse(robots_text.splitlines())
    if not robot_parser.can_fetch(USER_AGENT, SOURCE_URL):
        raise RuntimeError("Robots policy disallows the published court-directory URL")

    html = get(SOURCE_URL)
    digest = hashlib.sha256(html).hexdigest()
    links = LinkParser()
    links.feed(html.decode("utf-8", "replace"))
    found: dict[str, str] = {}
    for label, href in links.anchors:
        absolute = urllib.parse.urljoin(SOURCE_URL, href)
        host = (urllib.parse.urlparse(absolute).hostname or "").lower()
        if host == "www.uscourts.gov":
            continue
        if not (host.endswith(".uscourts.gov") or host == "supremecourtus.gov" or host.endswith(".fd.org")):
            continue
        if label and absolute != SOURCE_URL:
            found.setdefault(absolute, label)

    args.output.parent.mkdir(parents=True, exist_ok=True)
    fields = [
        "discovery_id", "entity_name_from_directory", "entity_type_candidate", "state_or_region",
        "official_website_candidate", "official_careers_url", "source_id", "source_vintage",
        "retrieved_on", "directory_response_sha256", "board_vendor", "board_tenant",
        "fetch_status", "parse_status", "job_payload_evidence_status", "crawl_rules_status",
        "terms_status", "schedule_viability_status", "verification_note",
    ]
    with args.output.open("w", newline="", encoding="utf-8-sig") as output_file:
        writer = csv.DictWriter(output_file, fieldnames=fields)
        writer.writeheader()
        for index, (url, label) in enumerate(sorted(found.items(), key=lambda item: item[1].casefold()), 1):
            lower = label.casefold()
            if "bankruptcy" in lower:
                kind = "bankruptcy_court_or_combined_court_site"
            elif "district" in lower:
                kind = "district_court_or_defender"
            elif "circuit" in lower or "appeal" in lower:
                kind = "court_of_appeals"
            elif "defender" in lower:
                kind = "federal_defender_organization"
            else:
                kind = "federal_court_or_related_judiciary_site"
            writer.writerow({
                "discovery_id": f"uscourts-link-{index:04d}",
                "entity_name_from_directory": label,
                "entity_type_candidate": kind,
                "state_or_region": "",
                "official_website_candidate": url,
                "official_careers_url": "",
                "source_id": "uscourts_court_directory",
                "source_vintage": "US Courts Court Website Links page fetched 2026-11-04",
                "retrieved_on": date.today().isoformat(),
                "directory_response_sha256": digest,
                "board_vendor": "",
                "board_tenant": "",
                "fetch_status": "directory_html_200",
                "parse_status": "directory_link_extracted",
                "job_payload_evidence_status": "not_tested_no_job_payload",
                "crawl_rules_status": "robots_allowed_for_directory_page_only",
                "terms_status": "no_bulk_job_board_use_inferred",
                "schedule_viability_status": "not_applicable_directory_only",
                "verification_note": "Official directory lead only. No linked court or defender website was fetched. Parentage/employer and career URL require confirmation.",
            })
    print(f"output={args.output}")
    print(f"directory_sha256={digest}")
    print(f"court_website_links={len(found)}")


if __name__ == "__main__":
    main()
