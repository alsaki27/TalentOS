"""Capture Cuyahoga County's public local-government HR-link directory.

The script checks robots.txt before requesting the single directory page. It
retains only the table's unit labels and link URLs, crosswalked to the local
2026 Census queue. It never visits destination sites or retrieves job data.
"""

from __future__ import annotations

import csv
import hashlib
import json
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin
from urllib.request import Request, urlopen
from urllib.robotparser import RobotFileParser


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
STAGING = ROOT / "data/public-sector-coverage/staging"
DATE = "2026-11-05"
SOURCE_ID = "cuyahoga_local_hr_directory"
SOURCE_URL = "https://www.cuyahogacounty.gov/psjs/careers/local-job-postings"
ROBOTS_URL = "https://www.cuyahogacounty.gov/robots.txt"
USER_AGENT = "TalentOSCoverageDiscovery/1.0"
SNAPSHOT_PATH = DATA / f"source-snapshots/{SOURCE_ID}_{DATE}.json"
ROWS_PATH = STAGING / f"cuyahoga_local_hr_directory_crosswalk_{DATE}.csv"


class DirectoryTableParser(HTMLParser):
    """Read the two-column municipality / HR website table only."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.table_depth = 0
        self.in_row = False
        self.in_cell = False
        self.in_anchor = False
        self.cell_text: list[str] = []
        self.anchor_href = ""
        self.current_row: list[dict[str, str]] = []
        self.rows: list[list[dict[str, str]]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attrs_map = dict(attrs)
        if tag == "table":
            self.table_depth += 1
        elif self.table_depth and tag == "tr":
            self.in_row = True
            self.current_row = []
        elif self.in_row and tag in {"td", "th"}:
            self.in_cell = True
            self.cell_text = []
            self.anchor_href = ""
        elif self.in_cell and tag == "a":
            self.in_anchor = True
            self.anchor_href = attrs_map.get("href") or ""

    def handle_data(self, data: str) -> None:
        if self.in_cell:
            self.cell_text.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "a":
            self.in_anchor = False
        elif self.in_row and tag in {"td", "th"}:
            value = " ".join("".join(self.cell_text).split())
            self.current_row.append({"text": value, "href": self.anchor_href})
            self.in_cell = False
            self.cell_text = []
            self.anchor_href = ""
        elif tag == "tr" and self.in_row:
            if self.current_row:
                self.rows.append(self.current_row)
            self.current_row = []
            self.in_row = False
        elif tag == "table" and self.table_depth:
            self.table_depth -= 1

    def directory_rows(self) -> list[tuple[str, str]]:
        for index, row in enumerate(self.rows):
            cells = [cell["text"].casefold() for cell in row]
            if cells[:2] == ["municipality", "human resource website"]:
                data_rows = self.rows[index + 1 :]
                break
        else:
            raise ValueError("Expected Cuyahoga directory table header was not found")

        result: list[tuple[str, str]] = []
        for row in data_rows:
            if len(row) < 2 or not row[0]["text"]:
                continue
            label, href = row[0]["text"], row[1]["href"]
            if not href:
                raise ValueError(f"Directory row has no target URL: {label}")
            result.append((label, urljoin(SOURCE_URL, href)))
        return result


def get_text(url: str) -> tuple[int, str, str, bytes]:
    request = Request(url, headers={"User-Agent": USER_AGENT})
    with urlopen(request, timeout=30) as response:
        return response.status, response.geturl(), response.headers.get("Content-Type", ""), response.read()


def census_label_candidates(label: str, records: list[dict[str, str]]) -> list[dict[str, str]]:
    name = " ".join(label.upper().split())
    if name == "CUYAHOGA COUNTY":
        expected_type, candidates = "COUNTY", ["COUNTY OF CUYAHOGA"]
    elif name.endswith(" TOWNSHIP"):
        expected_type, candidates = "TOWNSHIP", [f"TOWNSHIP OF {name[:-9].strip()}"]
    else:
        expected_type = "MUNICIPAL"
        candidates = [f"CITY OF {name}", f"VILLAGE OF {name}"]
        if name.endswith(" VILLAGE"):
            candidates.append(f"VILLAGE OF {name[:-8].strip()}")
    return [
        row for row in records
        if row["entity_type_label"] == expected_type
        and row["entity_name_as_listed"].strip().upper() in candidates
        and row["fips_state"] == "39"
        and row["fips_county"] == "035"
    ]


def load_queue() -> list[dict[str, str]]:
    with (DATA / "public_employer_discovery_queue_2026.csv").open(
        newline="", encoding="utf-8-sig"
    ) as stream:
        return list(csv.DictReader(stream))


def update_registry(snapshot: dict[str, object]) -> None:
    path = DATA / "public_sector_source_registry.csv"
    with path.open(newline="", encoding="utf-8-sig") as stream:
        rows = list(csv.DictReader(stream))
        fields = list(rows[0])
    record = {
        "source_id": SOURCE_ID,
        "scope": "cuyahoga_county_local_government_career_route_discovery",
        "source_type": "official_government_career_route_directory",
        "official_source_url": SOURCE_URL,
        "source_vintage": f"Cuyahoga County Local Job Postings directory reviewed {DATE}",
        "source_key_or_identifier": "Directory row label and published HR website URL",
        "coverage_and_use": "Publisher says the page lists HR websites for 59 local units plus the county; the observed 59 non-county rows crosswalk to 57 Census municipalities and two Census townships. Links are discovery leads, not verified live boards or complete career paths.",
        "official_employer": "Cuyahoga County, Ohio (directory publisher)",
        "official_career_url": "",
        "final_url": str(snapshot["source_final_url"]),
        "vendor_or_tenant": "Mixed independently maintained local government destinations",
        "fetch_status": "directory_page_fetched_http_200_robots_allowed",
        "parse_status": "60_link_rows_parsed; 59_noncounty_exact_census_crosswalks",
        "payload_evidence_status": "no_job_payload_requested_or_retained",
        "crawl_rules_status": f"{ROBOTS_URL} returned HTTP 200; wildcard group has blank Disallow (path allowed); body SHA-256 {snapshot['robots_body_sha256']}; no crawl delay specified",
        "schedule_viability_status": "not_tested_directory_discovery_only",
        "board_verification_status": "directory_links_observed_destinations_unverified",
        "provenance_or_caveat": "One official directory page requested after robots review; only the table's unit labels and target URLs were retained. County disclaimer calls the site a public service and says external sites are not controlled by the County; no automated-use/reuse grant was identified. Destination robots/terms were not reviewed and no destination or job page was requested.",
    }
    replaced = False
    for row in rows:
        if row["source_id"] == SOURCE_ID:
            row.update(record)
            replaced = True
            break
    if not replaced:
        rows.append(record)
    with path.open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def update_test_ledger(snapshot: dict[str, object]) -> None:
    path = DATA / "public_sector_board_test_ledger.csv"
    with path.open(newline="", encoding="utf-8-sig") as stream:
        rows = list(csv.DictReader(stream))
        fields = list(rows[0])
    record = {
        "test_id": "PSJ-0222",
        "test_date": DATE,
        "source_id": SOURCE_ID,
        "official_employer": "Cuyahoga County, Ohio (directory publisher)",
        "official_career_url": SOURCE_URL,
        "board_source_or_api_url": SOURCE_URL,
        "final_url": SOURCE_URL,
        "vendor": "Official county-hosted discovery directory",
        "tenant": "59 noncounty local-unit links and one county HR link",
        "fetch_method": "Fetched robots.txt first; requested one official directory page and retained only unit labels and published URLs; did not visit destinations",
        "fetch_result": "directory_page_fetched_http_200",
        "parse_result": "60_link_rows_parsed; 59_noncounty_rows_exactly_crosswalked_to_57_municipalities_and_2_townships; one_county_route",
        "job_payload_evidence": "no job payload requested or retained",
        "crawl_rules_and_terms_review": f"Wildcard robots group has blank Disallow for this path; body SHA-256 {snapshot['robots_body_sha256']}; no crawl delay. Official site disclaimer reviewed; no explicit automated reuse grant or prohibition identified.",
        "schedule_viability": "not_tested_directory_discovery_only",
        "board_verification_status": "official_directory_route_leads_observed_destinations_unverified",
        "limits_or_next_action": "The publisher says not all listed cities maintain dedicated hiring sites and some use their homepage. Destination control, route semantics, robots, terms, authorization, participant status, vacancy freshness, posting identifiers and apply paths remain unreviewed. Do not request any target or job page until its own access and reuse conditions are reviewed.",
    }
    updated = False
    for row in rows:
        if row["test_id"] == record["test_id"]:
            row.update(record)
            updated = True
            break
    if not updated:
        rows.append(record)
    with path.open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def main() -> None:
    robots_status, robots_final_url, robots_type, robots_body = get_text(ROBOTS_URL)
    if robots_status != 200:
        raise RuntimeError(f"robots.txt returned HTTP {robots_status}; directory request stopped")
    parser = RobotFileParser(ROBOTS_URL)
    parser.parse(robots_body.decode("utf-8", "replace").splitlines())
    if not parser.can_fetch(USER_AGENT, SOURCE_URL):
        raise RuntimeError("robots.txt disallows directory path; directory request stopped")

    page_status, page_final_url, page_type, page_body = get_text(SOURCE_URL)
    if page_status != 200:
        raise RuntimeError(f"directory page returned HTTP {page_status}")
    html = page_body.decode("utf-8", "replace")
    table = DirectoryTableParser()
    table.feed(html)
    published_rows = table.directory_rows()
    if len(published_rows) != 60:
        raise ValueError(f"Expected 60 observed table links, found {len(published_rows)}")

    queue = load_queue()
    rows: list[dict[str, str]] = []
    for position, (label, target_url) in enumerate(published_rows, start=1):
        matches = census_label_candidates(label, queue)
        if len(matches) != 1:
            raise ValueError(f"Expected one Census crosswalk for {label}; found {len(matches)}")
        census = matches[0]
        is_county = census["entity_type_label"] == "COUNTY"
        if "police.garfieldhts.org" in target_url:
            scope = "department_specific_police_route_lead"
        elif "sevenhillsohio.org/fire-department" in target_url:
            scope = "department_specific_fire_route_lead"
        elif is_county:
            scope = "county_route_repeated_from_existing_official_hr_page"
        else:
            scope = "local_government_hr_route_lead_destination_unverified"
        rows.append({
            "directory_row_number": str(position),
            "directory_label": label,
            "census_unit_id": census["census_unit_id"],
            "census_entity_name": census["entity_name_as_listed"],
            "census_entity_type": census["entity_type_label"],
            "county_area_name": census["county_area_name"],
            "published_hr_website_url": target_url,
            "route_lead_scope": scope,
            "destination_review_status": "not_requested",
            "destination_robots_status": "not_checked",
            "destination_terms_status": "not_reviewed",
            "automated_access_authorization": "not_established",
            "job_posting_fetch_status": "not_fetched",
        })

    noncounty = [row for row in rows if row["census_entity_type"] != "COUNTY"]
    counts = {
        "directory_link_rows": len(rows),
        "county_self_route_rows": len(rows) - len(noncounty),
        "noncounty_local_unit_rows": len(noncounty),
        "noncounty_municipality_rows": sum(row["census_entity_type"] == "MUNICIPAL" for row in noncounty),
        "noncounty_township_rows": sum(row["census_entity_type"] == "TOWNSHIP" for row in noncounty),
        "exact_census_crosswalks": len(rows),
    }
    if counts != {
        "directory_link_rows": 60,
        "county_self_route_rows": 1,
        "noncounty_local_unit_rows": 59,
        "noncounty_municipality_rows": 57,
        "noncounty_township_rows": 2,
        "exact_census_crosswalks": 60,
    }:
        raise ValueError(f"Unexpected source frame counts: {counts}")

    STAGING.mkdir(parents=True, exist_ok=True)
    with ROWS_PATH.open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)

    snapshot = {
        "review_date": DATE,
        "reviewed_at_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "source_id": SOURCE_ID,
        "source_url": SOURCE_URL,
        "source_final_url": page_final_url,
        "source_http_status": page_status,
        "source_content_type": page_type,
        "source_body_bytes": len(page_body),
        "source_body_sha256": hashlib.sha256(page_body).hexdigest(),
        "publisher_scope_statement": "The county page says it lists HR sites for 59 municipalities within Cuyahoga County and the county itself; it notes that not all cities have dedicated hiring websites and some may post jobs on their homepages.",
        "robots_url": ROBOTS_URL,
        "robots_final_url": robots_final_url,
        "robots_http_status": robots_status,
        "robots_content_type": robots_type,
        "robots_body_sha256": hashlib.sha256(robots_body).hexdigest(),
        "robots_policy_summary": "User-agent: * has blank Disallow; the directory path is allowed. No crawl delay specified.",
        "disclaimer_url": "https://cuyahogacounty.gov/disclaimer",
        "disclaimer_review": "Official disclaimer describes the site as a public service and says external sites are not owned or maintained by the County; no explicit automated reuse grant or prohibition was identified. Destination policies remain separate.",
        "observed_counts": counts,
        "crosswalk_method": "Label and Census entity-type match within Ohio FIPS county 035; one county, 57 municipal, and two township rows matched uniquely by Census unit ID.",
        "target_urls_requested": False,
        "job_pages_or_payloads_requested": False,
        "automated_collection_authorized": False,
        "retained_fields": ["directory row number", "published unit label", "Census unit ID/name/type", "county area", "published HR website URL", "route scope/status"],
        "personal_data_retained": False,
        "csv_path": ROWS_PATH.relative_to(ROOT).as_posix(),
    }
    SNAPSHOT_PATH.parent.mkdir(parents=True, exist_ok=True)
    SNAPSHOT_PATH.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")
    update_registry(snapshot)
    update_test_ledger(snapshot)
    print(f"source_rows={len(rows)} noncounty={len(noncounty)} municipalities=57 townships=2 county_route=1")
    print(f"source_sha256={snapshot['source_body_sha256']}")
    print(f"wrote={ROWS_PATH.relative_to(ROOT)}")
    print(f"wrote={SNAPSHOT_PATH.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
