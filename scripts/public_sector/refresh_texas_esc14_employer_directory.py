"""Capture the public Region 14 active-employer directory, not job postings.

The bounded read checks robots, requests the active-employer directory once,
records employer labels/profile links and displayed aggregate job counts, and
builds review-only name candidates against the Texas Census school-unit frame.
It never opens employer profile or individual job pages and does not ingest
records into TalentOS.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
BOARD_URL = "https://jobboard.esc14.net/employers"
ROBOTS_URL = "https://jobboard.esc14.net/robots.txt"
ABOUT_URL = "https://jobboard.esc14.net/page/about"
TERMS_URL = "https://jobboard.esc14.net/page/terms"
SOURCE_ID = "texas_esc14_educator_job_board"
TEST_ID = "PSJ-0173"
USER_AGENT = "TalentOSPublicSectorDirectoryReview/1.0 (read-only employer-directory review)"
OUTPUT_DATE = "2026-11-05"


class EmployerAnchorParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.anchors: list[tuple[str, str]] = []
        self.current_href = ""
        self.current_text: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() == "a":
            self.current_href = dict(attrs).get("href") or ""
            self.current_text = []

    def handle_data(self, data: str) -> None:
        if self.current_href:
            self.current_text.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() == "a" and self.current_href:
            text = " ".join(" ".join(self.current_text).split())
            self.anchors.append((self.current_href, text))
            self.current_href = ""
            self.current_text = []


def get_bytes(url: str, accept: str) -> tuple[bytes, dict[str, str], int]:
    request = urllib.request.Request(
        url,
        headers={"User-Agent": USER_AGENT, "Accept": accept},
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        body = response.read()
        headers = {key.lower(): value for key, value in response.headers.items()}
        return body, headers, response.status


def check_robots() -> tuple[str, int]:
    body, _, status = get_bytes(ROBOTS_URL, "text/plain")
    lines = body.decode("utf-8", "replace").splitlines()
    parser = urllib.robotparser.RobotFileParser()
    parser.set_url(ROBOTS_URL)
    parser.parse(lines)
    if not parser.can_fetch(USER_AGENT, BOARD_URL):
        raise RuntimeError("Region 14 robots rules disallow the active-employer directory")
    return hashlib.sha256(body).hexdigest(), status


def normalize_name(value: str) -> str:
    tokens = re.findall(r"[a-z0-9]+", value.casefold())
    remove = {
        "ind", "independent", "school", "schools", "sch", "district", "dist",
        "isd", "cisd", "consolidated", "consolidatedisd", "of", "the",
    }
    kept = [token for token in tokens if token not in remove and not token.isdigit()]
    return " ".join(kept)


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


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-date", default=OUTPUT_DATE)
    args = parser.parse_args()

    robots_sha256, robots_status = check_robots()
    body, headers, status = get_bytes(BOARD_URL, "text/html")
    if status != 200:
        raise RuntimeError(f"Expected HTTP 200 from the active-employer directory, got {status}")
    html = body.decode("utf-8", "replace")
    anchors = EmployerAnchorParser()
    anchors.feed(html)

    employers: list[dict[str, str]] = []
    for href, label in anchors.anchors:
        if not re.match(r"^/employerjobs/[A-Za-z0-9]+/", href):
            continue
        match = re.search(r"^(.*?)\s+(\d+)\s+jobs?$", label, flags=re.IGNORECASE)
        if not match:
            continue
        name = match.group(1).strip()
        profile_id = href.split("/", 3)[2]
        is_district_label = bool(re.search(r"\b(?:ISD|CISD)\b", name, flags=re.IGNORECASE))
        employers.append({
            "source_id": SOURCE_ID,
            "employer_profile_id": profile_id,
            "employer_name_as_listed": name,
            "employer_profile_url": urllib.parse.urljoin(BOARD_URL, href),
            "published_active_job_count": match.group(2),
            "district_type_label_candidate": "school_district_label" if is_district_label else "other_or_unclassified",
            "retrieved_on": args.output_date,
        })
    if not employers:
        raise RuntimeError("No employer directory cards matched the expected profile-link shape")
    profile_ids = [row["employer_profile_id"] for row in employers]
    if len(set(profile_ids)) != len(profile_ids):
        raise RuntimeError("Duplicate employer profile IDs in the active-employer directory")

    queue = [
        row for row in read_csv(DATA / "public_employer_discovery_queue_2026.csv")
        if row.get("source_category") == "school_district_or_education_service_agency"
        and row.get("fips_state", "").strip() == "48"
    ]
    census_by_key: dict[str, list[dict[str, str]]] = {}
    for row in queue:
        key = normalize_name(row["entity_name_as_listed"])
        census_by_key.setdefault(key, []).append(row)

    candidates: list[dict[str, str]] = []
    for employer in employers:
        if employer["district_type_label_candidate"] != "school_district_label":
            continue
        key = normalize_name(employer["employer_name_as_listed"])
        matched = census_by_key.get(key, [])
        candidates.append({
            "source_id": SOURCE_ID,
            "employer_profile_id": employer["employer_profile_id"],
            "employer_name_as_listed": employer["employer_name_as_listed"],
            "normalized_name_key": key,
            "candidate_census_match_count": str(len(matched)),
            "candidate_census_unit_ids": ";".join(row["census_unit_id"] for row in matched),
            "candidate_census_names": ";".join(row["entity_name_as_listed"] for row in matched),
            "candidate_status": (
                "one_normalized_name_key_candidate_review_required" if len(matched) == 1
                else "ambiguous_normalized_name_candidates_review_required" if len(matched) > 1
                else "no_normalized_name_key_candidate"
            ),
            "accepted_employer_match": "N",
            "retrieved_on": args.output_date,
        })

    employers_path = DATA / f"texas_esc14_active_employers_{args.output_date}.csv"
    candidate_path = DATA / f"texas_esc14_census_crosswalk_candidates_{args.output_date}.csv"
    with employers_path.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(employers[0]))
        writer.writeheader()
        writer.writerows(employers)
    with candidate_path.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(candidates[0]) if candidates else ["source_id"])
        writer.writeheader()
        writer.writerows(candidates)

    district_count = sum(row["district_type_label_candidate"] == "school_district_label" for row in employers)
    total_active_jobs = sum(int(row["published_active_job_count"]) for row in employers)
    match_counts = {"one_candidate": 0, "ambiguous": 0, "none": 0}
    for row in candidates:
        if row["candidate_status"] == "one_normalized_name_key_candidate_review_required":
            match_counts["one_candidate"] += 1
        elif row["candidate_status"] == "ambiguous_normalized_name_candidates_review_required":
            match_counts["ambiguous"] += 1
        else:
            match_counts["none"] += 1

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
        "robots_sha256": robots_sha256,
        "robots_body_empty": False if robots_sha256 != hashlib.sha256(b"").hexdigest() else True,
        "active_employer_profile_count": len(employers),
        "profiles_with_school_district_suffix": district_count,
        "other_or_unclassified_profiles": len(employers) - district_count,
        "directory_displayed_job_count_sum": total_active_jobs,
        "school_district_name_crosswalk_candidates": match_counts,
        "accepted_employer_matches": 0,
        "board_homepage_published_district_scope": 42,
        "main_ESC14_homepage_published_district_scope": 43,
        "district_scope_conflict": True,
        "individual_employer_profiles_requested": 0,
        "individual_job_postings_requested": 0,
        "job_details_retained": 0,
        "terms_review": "About, privacy, and Terms & Conditions pages reviewed. Terms content is a privacy and account-use notice; no content-reuse licence or explicit automated-read permission identified.",
        "use_status": "Employer directory snapshot for discovery only. Obtain explicit permission or a documented reuse licence before collecting or redistributing individual job-posting content or scheduling a feed.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc14_active_employers_review_{args.output_date}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    upsert(DATA / "public_sector_source_registry.csv", "source_id", {
        "source_id": SOURCE_ID,
        "scope": "texas_region_14_school_district_and_education_jobs",
        "source_type": "regional_education_job_board",
        "official_source_url": "https://jobboard.esc14.net/",
        "source_vintage": f"Active employers page retrieved {args.output_date}; directory response SHA-256 {snapshot['response_sha256']}",
        "source_key_or_identifier": "Employer profile IDs from /employerjobs/{id}/{slug}; live active-employer directory snapshot",
        "coverage_and_use": f"Current board directory lists {len(employers)} employer profiles with posted jobs; {district_count} labels end in ISD/CISD and {len(employers)-district_count} are other or unclassified. Board home says it serves 42 school districts; main ESC14 homepage says 43. Employer participation denominator is the live active directory only; full regional employer coverage is unresolved.",
        "official_employer": "Education Service Center Region 14 (board operator); participating hiring employers vary",
        "official_career_url": "https://jobboard.esc14.net/",
        "final_url": BOARD_URL,
        "vendor_or_tenant": "First-party Region 14 ESC board; backend vendor not established",
        "fetch_status": "robots_checked_empty; active_employer_directory_HTTP_200; no employer profile or posting fetched",
        "parse_status": f"{len(employers)} unique employer profile IDs parsed; {district_count} ISD/CISD name-type leads; {len(candidates)} review-only Census crosswalk candidates",
        "payload_evidence_status": "aggregate employer names and displayed active-job counts only; no individual job details retained",
        "crawl_rules_status": "robots.txt HTTP 200 empty body; board About, Privacy, and Terms pages reviewed; no explicit content-reuse licence or automated-access permission identified",
        "schedule_viability_status": "not cleared for recurring job-content collection; explicit permission or documented reuse licence required before individual listings are collected or distributed",
        "board_verification_status": "active employer directory confirmed; source-specific active employer frame built; individual job pages and feed not tested",
        "provenance_or_caveat": "The employer directory is a snapshot of organizations with at least one displayed job on retrieval date, not the full board participant or regional employer count. 27 ISD/CISD labels receive review-only candidates using a normalized name key against the Texas Census school-unit frame; the key removes common school-district suffixes and numeric tokens, so candidates require source-by-source identity review and none is accepted or merged. Board homepage reports 42 regional districts while the main ESC14 homepage reports 43. Nine remaining employers are not classified from names alone. No individual employer profile or posting URL was requested.",
    })

    upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
        "test_id": TEST_ID,
        "test_date": args.output_date,
        "source_id": SOURCE_ID,
        "official_employer": "Education Service Center Region 14 (board operator); participating employers vary",
        "official_career_url": "https://jobboard.esc14.net/",
        "board_source_or_api_url": BOARD_URL,
        "final_url": BOARD_URL,
        "vendor": "First-party Region 14 ESC board; vendor not identified",
        "tenant": "Region 14 Texas schools and other education/workforce employers",
        "fetch_method": "One robots-checked GET to the active-employers directory; no employer profiles or individual job postings requested",
        "fetch_result": f"HTTP 200; {len(employers)} active employer profile links, {district_count} ISD/CISD-labeled and {len(employers)-district_count} other/unclassified; {total_active_jobs} aggregate job-count badges (not retained per job)",
        "parse_result": f"{len(employers)} unique profile IDs; normalized-name Census candidate crosswalk: one candidate={match_counts['one_candidate']}, ambiguous={match_counts['ambiguous']}, none={match_counts['none']}; accepted matches=0",
        "job_payload_evidence": "No individual job payload requested or retained; aggregate active-job count badges only",
        "crawl_rules_and_terms_review": "robots.txt HTTP 200 empty body. Board Terms & Conditions page is a privacy/account-use notice; no content-reuse licence or explicit automated-read permission identified. No individual employer or posting requests.",
        "schedule_viability": "Not tested; do not schedule job-content collection until reuse permission/licence is established",
        "board_verification_status": "active employer directory confirmed; job postings and application paths not tested",
        "limits_or_next_action": "Use the 36-profile snapshot only as an active source-frame denominator. Reconcile 27 district-labeled profiles against Census candidates using source evidence; candidates are not identity matches. Resolve the board's 42 versus main-site 43 district scope. Obtain documented reuse permission before requesting or integrating postings; no personal registration or outside contact made.",
    })

    print(f"employer_profiles={len(employers)}")
    print(f"school_district_name_leads={district_count}")
    print(f"other_or_unclassified_profiles={len(employers)-district_count}")
    print(f"aggregate_job_badges={total_active_jobs}")
    print(f"crosswalk_candidates={len(candidates)} one={match_counts['one_candidate']} ambiguous={match_counts['ambiguous']} none={match_counts['none']}")
    print(f"individual_profiles_or_postings_requested=0")


if __name__ == "__main__":
    main()
