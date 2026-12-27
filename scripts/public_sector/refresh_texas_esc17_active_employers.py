"""Capture ESC17's public active-employer directory without opening profiles."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import urllib.parse
import urllib.request
import urllib.robotparser
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
BOARD_URL = "https://jobboardhq.esc17.net/employers"
ROBOTS_URL = "https://jobboardhq.esc17.net/robots.txt"
SOURCE_ID = "texas_esc17_regional_district_job_board"
TEST_ID = "PSJ-0176"
USER_AGENT = "TalentOSPublicSectorDirectoryReview/1.0 (read-only employer-directory review)"
OUTPUT_DATE = "2026-11-05"


class AnchorParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.anchors: list[tuple[str, str]] = []
        self.href = ""
        self.parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() == "a":
            self.href = dict(attrs).get("href") or ""
            self.parts = []

    def handle_data(self, data: str) -> None:
        if self.href:
            self.parts.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() == "a" and self.href:
            self.anchors.append((self.href, " ".join(" ".join(self.parts).split())))
            self.href = ""
            self.parts = []


def get(url: str, accept: str) -> tuple[bytes, dict[str, str], int]:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": accept})
    with urllib.request.urlopen(req, timeout=30) as res:
        return res.read(), {k.lower(): v for k, v in res.headers.items()}, res.status


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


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


def normalize_name(value: str) -> str:
    tokens = re.findall(r"[a-z0-9]+", value.casefold())
    remove = {"ind", "independent", "school", "schools", "sch", "district", "dist", "isd", "cisd", "consolidated", "of", "the"}
    return " ".join(token for token in tokens if token not in remove and not token.isdigit())


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-date", default=OUTPUT_DATE)
    args = parser.parse_args()

    robots, _, robots_status = get(ROBOTS_URL, "text/plain")
    rp = urllib.robotparser.RobotFileParser()
    rp.set_url(ROBOTS_URL)
    rp.parse(robots.decode("utf-8", "replace").splitlines())
    if not rp.can_fetch(USER_AGENT, BOARD_URL):
        raise RuntimeError("ESC17 robots rules disallow the public active-employer directory")

    body, headers, status = get(BOARD_URL, "text/html")
    if status != 200:
        raise RuntimeError(f"Expected HTTP 200 from active-employer directory, got {status}")
    parser_html = AnchorParser()
    parser_html.feed(body.decode("utf-8", "replace"))
    employers: list[dict[str, str]] = []
    for href, label in parser_html.anchors:
        if not re.match(r"^/employerjobs/[A-Za-z0-9]+/", href):
            continue
        match = re.search(r"^(.*?)\s+(\d+)\s+jobs?$", label, re.I)
        if not match:
            continue
        name = match.group(1).strip()
        employers.append({
            "source_id": SOURCE_ID,
            "employer_profile_id": href.split("/", 3)[2],
            "employer_name_as_listed": name,
            "employer_profile_url": urllib.parse.urljoin(BOARD_URL, href),
            "published_active_job_count": match.group(2),
            "district_type_label_candidate": "school_district_label" if re.search(r"\b(?:ISD|CISD)\b", name, re.I) else "other_or_unclassified",
            "retrieved_on": args.output_date,
        })
    if not employers:
        raise RuntimeError("No active employer directory links matched the expected profile-link shape")
    if len({row["employer_profile_id"] for row in employers}) != len(employers):
        raise RuntimeError("Duplicate employer profile IDs in the active directory")

    texas_school_units = [
        row for row in read_csv(DATA / "public_employer_discovery_queue_2026.csv")
        if row.get("source_category") == "school_district_or_education_service_agency"
        and row.get("fips_state", "").strip() == "48"
    ]
    census_by_key: dict[str, list[dict[str, str]]] = {}
    for row in texas_school_units:
        census_by_key.setdefault(normalize_name(row["entity_name_as_listed"]), []).append(row)
    crosswalk = []
    for row in employers:
        if row["district_type_label_candidate"] != "school_district_label":
            continue
        key = normalize_name(row["employer_name_as_listed"])
        matched = census_by_key.get(key, [])
        crosswalk.append({
            "source_id": SOURCE_ID,
            "employer_profile_id": row["employer_profile_id"],
            "employer_name_as_listed": row["employer_name_as_listed"],
            "normalized_name_key": key,
            "candidate_census_match_count": str(len(matched)),
            "candidate_census_unit_ids": ";".join(x["census_unit_id"] for x in matched),
            "candidate_census_names": ";".join(x["entity_name_as_listed"] for x in matched),
            "candidate_status": "one_normalized_name_key_candidate_review_required" if len(matched) == 1 else "ambiguous_normalized_name_candidates_review_required" if len(matched) > 1 else "no_normalized_name_key_candidate",
            "accepted_employer_match": "N",
            "retrieved_on": args.output_date,
        })

    out = DATA / f"texas_esc17_active_employers_{args.output_date}.csv"
    crosswalk_out = DATA / f"texas_esc17_census_crosswalk_candidates_{args.output_date}.csv"
    for path, rows in [(out, employers), (crosswalk_out, crosswalk)]:
        with path.open("w", encoding="utf-8-sig", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=list(rows[0]) if rows else ["source_id"])
            writer.writeheader()
            writer.writerows(rows)

    district_count = sum(row["district_type_label_candidate"] == "school_district_label" for row in employers)
    job_badges = sum(int(row["published_active_job_count"]) for row in employers)
    statuses = {
        "one_candidate": sum(row["candidate_status"] == "one_normalized_name_key_candidate_review_required" for row in crosswalk),
        "ambiguous": sum(row["candidate_status"] == "ambiguous_normalized_name_candidates_review_required" for row in crosswalk),
        "none": sum(row["candidate_status"] == "no_normalized_name_key_candidate" for row in crosswalk),
    }
    snapshot = {
        "source_id": SOURCE_ID,
        "retrieved_at_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "directory_url": BOARD_URL,
        "http_status": status,
        "response_bytes": len(body),
        "response_sha256": hashlib.sha256(body).hexdigest(),
        "last_modified": headers.get("last-modified", ""),
        "etag": headers.get("etag", ""),
        "robots_url": ROBOTS_URL,
        "robots_http_status": robots_status,
        "robots_sha256": hashlib.sha256(robots).hexdigest(),
        "robots_body_empty": len(robots) == 0,
        "active_employer_profile_count": len(employers),
        "profiles_with_school_district_suffix": district_count,
        "other_or_unclassified_profiles": len(employers) - district_count,
        "directory_displayed_job_count_sum": job_badges,
        "school_district_name_crosswalk_candidates": statuses,
        "accepted_employer_matches": 0,
        "terms_review": "Board /page/terms is a privacy and account-use notice; no content-reuse licence or explicit automated-read permission identified. /page/privacy reviewed. No job details requested.",
        "official_directory_lead": "ESC17's official Region 17 Employment Opportunities page describes a directory of job-posting sites for ESC Region 17 and member school districts. The JobBoardHQ subdomain is branded Region 17 ESC.",
        "job_details_retained": 0,
        "individual_employer_profiles_requested": 0,
        "individual_job_postings_requested": 0,
        "use_status": "One active-employer directory snapshot for source discovery only. No individual profile or posting content collected; recurring job-content collection or redistribution requires a documented reuse basis.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc17_active_employers_review_{args.output_date}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    upsert(DATA / "public_sector_source_registry.csv", "source_id", {
        "source_id": SOURCE_ID,
        "scope": "texas_region_17_school_district_and_education_jobs",
        "source_type": "regional_education_job_board",
        "official_source_url": "https://wtfsc.esc17.net/page/jobs",
        "source_vintage": f"ESC17 active employers directory retrieved {args.output_date}; SHA-256 {snapshot['response_sha256']}",
        "source_key_or_identifier": "Employer profile IDs from /employerjobs/{id}/{slug}; current active-directory snapshot",
        "coverage_and_use": f"Directory lists {len(employers)} employer profiles with at least one posted job; {district_count} labels end in ISD/CISD and {len(employers)-district_count} are other/unclassified. This is the active directory only, not total Region 17 participation or service scope.",
        "official_employer": "Education Service Center Region 17 (board operator); participating hiring employers vary",
        "official_career_url": "https://jobboardhq.esc17.net/",
        "final_url": BOARD_URL,
        "vendor_or_tenant": "Region 17 JobBoardHQ branded board; backend vendor not established",
        "fetch_status": "robots_checked_empty; active_employer_directory_HTTP_200; no employer profile or posting fetched",
        "parse_status": f"{len(employers)} unique employer profile IDs parsed; {district_count} ISD/CISD name-type leads; {len(crosswalk)} review-only Census candidate records",
        "payload_evidence_status": "aggregate employer names and displayed active-job counts only; no individual job details retained",
        "crawl_rules_status": "robots.txt HTTP 200 empty body; no crawl rules or access permission inferred. Board /page/terms and /page/privacy are privacy/account-use notices; no explicit content-reuse licence identified.",
        "schedule_viability_status": "not cleared for recurring job-content collection or redistribution; obtain a documented reuse basis before collecting individual postings",
        "board_verification_status": "active employer directory confirmed; source-specific active employer frame built; individual job pages/feed not tested",
        "provenance_or_caveat": "ESC17's official employment-opportunities page describes a directory of job-posting sites for Region 17 and member districts; the JobBoardHQ host is branded Region 17 ESC. Active directory count is a snapshot, not the full board participant or regional employer count. District suffix candidates remain review-only; none are accepted or merged. No profile or posting was requested.",
    })
    upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
        "test_id": TEST_ID,
        "test_date": args.output_date,
        "source_id": SOURCE_ID,
        "official_employer": "Education Service Center Region 17 (board operator); participating employers vary",
        "official_career_url": "https://wtfsc.esc17.net/page/jobs",
        "board_source_or_api_url": BOARD_URL,
        "final_url": BOARD_URL,
        "vendor": "Region 17 JobBoardHQ branded board; backend vendor not established",
        "tenant": "Region 17 Texas schools and other education employers; participant denominator unknown",
        "fetch_method": "One robots-checked GET to active-employer directory; no employer profiles or individual job postings requested",
        "fetch_result": f"HTTP 200; {len(employers)} active employer profile links, {district_count} ISD/CISD-labeled and {len(employers)-district_count} other/unclassified; {job_badges} aggregate job-count badges",
        "parse_result": f"{len(employers)} unique profile IDs; normalized-name Census candidate crosswalk: one candidate={statuses['one_candidate']}, ambiguous={statuses['ambiguous']}, none={statuses['none']}; accepted matches=0",
        "job_payload_evidence": "No individual job payload requested or retained; aggregate active-job count badges only",
        "crawl_rules_and_terms_review": "robots.txt HTTP 200 empty body. Board Terms and Privacy pages are privacy/account-use notices; no content-reuse licence or explicit automated-read permission identified. No individual employer or posting requests.",
        "schedule_viability": "Not tested; do not schedule job-content collection until reuse basis is established",
        "board_verification_status": "Active employer directory confirmed; job postings and application paths not tested",
        "limits_or_next_action": "Use the active profile snapshot only as a source-specific active-employer frame. Do not treat suffix-based Census candidates as accepted identities. Resolve full Region 17 board participation and establish reuse permission before collecting or distributing individual job content.",
    })

    print(f"employer_profiles={len(employers)}")
    print(f"school_district_name_leads={district_count}")
    print(f"other_or_unclassified_profiles={len(employers)-district_count}")
    print(f"aggregate_job_badges={job_badges}")
    print(f"crosswalk_candidates={len(crosswalk)} one={statuses['one_candidate']} ambiguous={statuses['ambiguous']} none={statuses['none']}")
    print("individual_profiles_or_postings_requested=0")


if __name__ == "__main__":
    main()
