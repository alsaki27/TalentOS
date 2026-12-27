#!/usr/bin/env python3
"""Build an official .gov domain lead set and conservative Census name candidates."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import time
import urllib.error
import urllib.request
import urllib.robotparser
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = ROOT / "data/public-sector"
DATA_URL = "https://raw.githubusercontent.com/cisagov/dotgov-data/main/current-full.csv"
DATA_PAGE = "https://get.gov/about/data/"
GETGOV_ROBOTS = "https://get.gov/robots.txt"
RAW_ROBOTS = "https://raw.githubusercontent.com/robots.txt"
GITHUB_ROBOTS = "https://github.com/robots.txt"
REGISTRY = DATA_DIR / "public_sector_source_registry.csv"
USER_AGENT = "TalentOSPublicSectorInventory/1.0 (source discovery; contact: public data project)"


def fetch(url: str, accept: str = "*/*") -> tuple[bytes, dict[str, str]]:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": accept})
    with urllib.request.urlopen(request, timeout=60) as response:
        if response.status != 200:
            raise RuntimeError(f"Unexpected HTTP {response.status} from {url}")
        return response.read(), {k.lower(): v for k, v in response.headers.items()}


def read_robots(url: str) -> tuple[int, str]:
    try:
        body, _ = fetch(url, "text/plain")
        return 200, body.decode("utf-8", "replace")
    except urllib.error.HTTPError as exc:
        if exc.code in (404, 410):
            return exc.code, ""
        raise


def allowed(robots_url: str, target_url: str, status: int, body: str) -> bool:
    if status in (404, 410):
        return True
    parser = urllib.robotparser.RobotFileParser()
    parser.set_url(robots_url)
    parser.parse(body.splitlines())
    return parser.can_fetch(USER_AGENT, target_url)


def normalized_name(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", value.casefold()).strip()


def write_csv(path: Path, fields: list[str], rows: list[dict[str, str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)


def update_registry(record: dict[str, str]) -> None:
    with REGISTRY.open(newline="", encoding="utf-8-sig") as stream:
        rows = list(csv.DictReader(stream))
        fields = list(rows[0])
    for row in rows:
        if row["source_id"] == record["source_id"]:
            row.update(record)
            break
    else:
        rows.append(record)
    with REGISTRY.open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output-suffix", default=date.today().isoformat())
    args = parser.parse_args()

    getgov_status, getgov_robots = read_robots(GETGOV_ROBOTS)
    raw_status, raw_robots = read_robots(RAW_ROBOTS)
    github_status, github_robots = read_robots(GITHUB_ROBOTS)
    if not allowed(GETGOV_ROBOTS, DATA_PAGE, getgov_status, getgov_robots):
        raise RuntimeError("get.gov robots policy disallows its documented domain-data page")
    if not allowed(RAW_ROBOTS, DATA_URL, raw_status, raw_robots):
        raise RuntimeError("raw.githubusercontent.com robots policy disallows the linked CSV")

    # GitHub documents a one-second crawl delay for its web host. Keep the same
    # courtesy interval before the single CSV request even though the linked
    # data file is served from raw.githubusercontent.com.
    if github_status == 200 and "crawl-delay: 1" in github_robots.lower():
        time.sleep(1.1)
    body, headers = fetch(DATA_URL, "text/csv")
    source_hash = hashlib.sha256(body).hexdigest()
    retrieved_at = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    retrieved_on = date.today().isoformat()

    text = body.decode("utf-8-sig")
    reader = csv.DictReader(text.splitlines())
    required = {"Domain name", "Domain type", "Organization name", "Suborganization name", "City", "State", "Security contact email"}
    if set(reader.fieldnames or []) != required:
        raise RuntimeError(f"Unexpected .gov CSV schema: {reader.fieldnames}")

    fields = [
        "domain_record_id", "domain_name", "domain_type", "organization_name",
        "suborganization_name", "city", "state", "source_id", "source_vintage",
        "source_url", "source_data_sha256", "retrieved_on", "domain_status",
        "employer_identity_status", "career_path_status", "job_feed_status",
    ]
    domain_rows = []
    seen = set()
    for row in reader:
        domain = row["Domain name"].strip().lower().rstrip(".")
        if not domain or not domain.endswith(".gov") or domain in seen:
            raise RuntimeError(f"Invalid or duplicate domain in official CSV: {domain!r}")
        seen.add(domain)
        domain_rows.append({
            "domain_record_id": f"dotgov:{domain}",
            "domain_name": domain,
            "domain_type": row["Domain type"].strip(),
            "organization_name": row["Organization name"].strip(),
            "suborganization_name": row["Suborganization name"].strip(),
            "city": row["City"].strip(),
            "state": row["State"].strip(),
            "source_id": "cisa_dotgov_domain_registry",
            "source_vintage": f"CISA .gov registry current-full.csv; retrieved {retrieved_on}",
            "source_url": DATA_URL,
            "source_data_sha256": source_hash,
            "retrieved_on": retrieved_on,
            "domain_status": "listed_in_official_dotgov_registry",
            "employer_identity_status": "domain_registrant_lead_not_legal_employer_verification",
            "career_path_status": "not_checked",
            "job_feed_status": "not_tested",
        })
    if not domain_rows:
        raise RuntimeError("The official .gov CSV returned no domain rows")

    domain_path = DATA_DIR / "public_sector_dotgov_domain_seed.csv"
    write_csv(domain_path, fields, domain_rows)

    census_path = DATA_DIR / "public_employer_discovery_queue_2026.csv"
    with census_path.open(newline="", encoding="utf-8-sig") as stream:
        census_rows = list(csv.DictReader(stream))
    census_by_key: dict[tuple[str, str], list[dict[str, str]]] = defaultdict(list)
    for unit in census_rows:
        state = (unit.get("state") or "").strip().upper()
        name = normalized_name(unit.get("entity_name_as_listed") or "")
        if state and name:
            census_by_key[(state, name)].append(unit)

    candidate_rows = []
    candidate_fields = [
        "candidate_id", "domain_record_id", "domain_name", "domain_type",
        "organization_name", "suborganization_name", "domain_city", "domain_state",
        "inventory_record_id", "inventory_entity_name", "inventory_source_category",
        "inventory_parent_name", "registrant_city_matches_inventory_city",
        "domain_candidate_count_for_inventory_record", "same_name_state_candidate_count_for_domain",
        "city_aligned_candidate_count_for_domain", "candidate_class_alignment",
        "match_basis", "review_status", "merge_status",
        "domain_source_url", "inventory_source_id",
    ]
    compatible_categories = {
        "City": {"general_purpose_government"},
        "County": {"general_purpose_government"},
        "School district": {"school_district_or_education_service_agency", "dependent_school_system"},
        "Special district": {"special_district_government"},
    }
    for domain in domain_rows:
        if domain["domain_type"].casefold() == "federal":
            continue
        key = (domain["state"].strip().upper(), normalized_name(domain["organization_name"]))
        if not key[0] or not key[1]:
            continue
        units = census_by_key.get(key, [])
        city_aligned = [
            unit for unit in units
            if normalized_name(domain["city"])
            and normalized_name(domain["city"]) == normalized_name(unit.get("city", ""))
        ]
        for unit in units:
            domain_type_categories = compatible_categories.get(domain["domain_type"], set())
            if not domain_type_categories:
                class_alignment = "no_direct_census_class_mapping"
            elif unit["source_category"] in domain_type_categories:
                class_alignment = "domain_type_consistent_with_census_class"
            else:
                class_alignment = "domain_type_differs_from_census_class"
            candidate_rows.append({
                "candidate_id": f"{domain['domain_record_id']}__{unit['discovery_entity_id']}",
                "domain_record_id": domain["domain_record_id"],
                "domain_name": domain["domain_name"],
                "domain_type": domain["domain_type"],
                "organization_name": domain["organization_name"],
                "suborganization_name": domain["suborganization_name"],
                "domain_city": domain["city"],
                "domain_state": domain["state"],
                "inventory_record_id": unit["discovery_entity_id"],
                "inventory_entity_name": unit["entity_name_as_listed"],
                "inventory_source_category": unit["source_category"],
                "inventory_parent_name": unit["parent_name"],
                "registrant_city_matches_inventory_city": str(
                    bool(normalized_name(domain["city"]))
                    and normalized_name(domain["city"]) == normalized_name(unit.get("city", ""))
                ).lower(),
                "domain_candidate_count_for_inventory_record": "",
                "same_name_state_candidate_count_for_domain": str(len(units)),
                "city_aligned_candidate_count_for_domain": str(len(city_aligned)),
                "candidate_class_alignment": class_alignment,
                "match_basis": "exact_normalized_organization_name_and_state",
                "review_status": (
                    "unreviewed_single_name_state_candidate"
                    if len(units) == 1 else
                    "unreviewed_name_state_collision_city_supports_one"
                    if len(city_aligned) == 1 and unit in city_aligned else
                    "unreviewed_name_state_collision"
                ),
                "merge_status": "not_merged",
                "domain_source_url": DATA_URL,
                "inventory_source_id": unit["source_id"],
            })
    unit_domain_counts = Counter(row["inventory_record_id"] for row in candidate_rows)
    for row in candidate_rows:
        row["domain_candidate_count_for_inventory_record"] = str(unit_domain_counts[row["inventory_record_id"]])
    crosswalk_path = DATA_DIR / "public_sector_dotgov_census_crosswalk_candidates.csv"
    write_csv(crosswalk_path, candidate_fields, candidate_rows)

    federal_names: dict[str, list[tuple[str, str, str, str, str]]] = defaultdict(list)
    usagov_path = DATA_DIR / "public_sector_federal_agency_node_seed.csv"
    with usagov_path.open(newline="", encoding="utf-8-sig") as stream:
        for row in csv.DictReader(stream):
            for name in json.loads(row["agency_name_candidates_json"]):
                key = normalized_name(name)
                if key:
                    federal_names[key].append(("usagov_federal_agency_node", row["source_node_id"], name, "", row["source_id"]))
    fr_path = DATA_DIR / "public_sector_federal_register_agency_discovery.csv"
    with fr_path.open(newline="", encoding="utf-8-sig") as stream:
        for row in csv.DictReader(stream):
            for name in (row["name_as_listed"], row["short_name"]):
                key = normalized_name(name)
                if key:
                    federal_names[key].append(("federal_register_agency_record", row["source_record_id"], name, row["slug"], row["source_id"]))
    federal_candidates = []
    federal_candidate_fields = [
        "candidate_id", "domain_record_id", "domain_name", "domain_type",
        "organization_name", "suborganization_name", "domain_city", "domain_state",
        "inventory_source_type", "inventory_record_id", "inventory_entity_name",
        "inventory_slug", "match_basis", "review_status", "merge_status",
        "domain_source_url", "inventory_source_id",
    ]
    for domain in domain_rows:
        if not domain["domain_type"].casefold().startswith("federal"):
            continue
        organization_names = {
            normalized_name(domain["organization_name"]),
            normalized_name(domain["suborganization_name"]),
        } - {""}
        for name_key in organization_names:
            for source_type, record_id, entity_name, slug, source_id in federal_names.get(name_key, []):
                federal_candidates.append({
                    "candidate_id": f"{domain['domain_record_id']}__{source_type}:{record_id}__{name_key}",
                    "domain_record_id": domain["domain_record_id"],
                    "domain_name": domain["domain_name"],
                    "domain_type": domain["domain_type"],
                    "organization_name": domain["organization_name"],
                    "suborganization_name": domain["suborganization_name"],
                    "domain_city": domain["city"],
                    "domain_state": domain["state"],
                    "inventory_source_type": source_type,
                    "inventory_record_id": record_id,
                    "inventory_entity_name": entity_name,
                    "inventory_slug": slug,
                    "match_basis": "exact_normalized_name_only",
                    "review_status": "candidate_unreviewed",
                    "merge_status": "not_merged",
                    "domain_source_url": DATA_URL,
                    "inventory_source_id": source_id,
                })
    federal_crosswalk_path = DATA_DIR / "public_sector_dotgov_federal_crosswalk_candidates.csv"
    write_csv(federal_crosswalk_path, federal_candidate_fields, federal_candidates)

    type_counts = Counter(row["domain_type"] for row in domain_rows)
    match_counts = Counter(row["domain_type"] for row in candidate_rows)
    census_unit_domains: dict[str, set[str]] = defaultdict(set)
    domain_census_units: dict[str, set[str]] = defaultdict(set)
    census_domain_groups: dict[str, list[dict[str, str]]] = defaultdict(list)
    for candidate in candidate_rows:
        census_unit_domains[candidate["inventory_record_id"]].add(candidate["domain_record_id"])
        domain_census_units[candidate["domain_record_id"]].add(candidate["inventory_record_id"])
        census_domain_groups[candidate["domain_record_id"]].append(candidate)
    city_supported_collision_groups = sum(
        len(rows) > 1 and sum(row["registrant_city_matches_inventory_city"] == "true" for row in rows) == 1
        for rows in census_domain_groups.values()
    )
    summary = {
        "source_id": "cisa_dotgov_domain_registry",
        "official_publisher": "Cybersecurity and Infrastructure Security Agency (.gov registry)",
        "official_data_page": DATA_PAGE,
        "source_url": DATA_URL,
        "retrieved_at_utc": retrieved_at,
        "source_data_sha256": source_hash,
        "http_etag": headers.get("etag", ""),
        "http_last_modified": headers.get("last-modified", ""),
        "http_content_length": headers.get("content-length", ""),
        "robots": {
            "get_gov_status": getgov_status,
            "data_page_allowed": True,
            "raw_githubusercontent_status": raw_status,
            "raw_csv_allowed": True,
            "github_com_status": github_status,
            "github_crawl_delay_observed_seconds": 1.1 if github_status == 200 and "crawl-delay: 1" in github_robots.lower() else 0,
        },
        "domain_count": len(domain_rows),
        "domain_type_counts": dict(sorted(type_counts.items())),
        "security_contact_email_retained": False,
        "census_active_queue_rows": len(census_rows),
        "exact_name_state_candidates": len(candidate_rows),
        "distinct_census_units_with_candidates": len({row["inventory_record_id"] for row in candidate_rows}),
        "distinct_domains_with_census_candidates": len({row["domain_record_id"] for row in candidate_rows}),
        "census_units_with_multiple_domain_candidates": sum(len(domains) > 1 for domains in census_unit_domains.values()),
        "domains_matching_multiple_census_units": sum(len(units) > 1 for units in domain_census_units.values()),
        "name_state_collision_groups_with_one_city_aligned_candidate": city_supported_collision_groups,
        "candidate_class_alignment_counts": dict(sorted(Counter(row["candidate_class_alignment"] for row in candidate_rows).items())),
        "candidates_by_domain_type": dict(sorted(match_counts.items())),
        "federal_exact_name_candidates": len(federal_candidates),
        "federal_candidates_by_domain_type": dict(sorted(Counter(row["domain_type"] for row in federal_candidates).items())),
        "distinct_federal_inventory_records_with_candidates": len({row["inventory_source_type"] + ":" + row["inventory_record_id"] for row in federal_candidates}),
        "candidate_semantics": "Exact normalized registrant organization name and state only; all rows are review candidates, not identity merges or career/feed verification.",
        "federal_candidate_semantics": "Exact normalized domain registrant organization or suborganization name only; all rows are review candidates, not identity merges or career/feed verification.",
        "outputs": [str(domain_path.relative_to(ROOT)), str(crosswalk_path.relative_to(ROOT)), str(federal_crosswalk_path.relative_to(ROOT))],
    }
    summary_path = DATA_DIR / "source-snapshots" / f"dotgov_domains_{args.output_suffix}.json"
    summary_path.parent.mkdir(parents=True, exist_ok=True)
    summary_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")

    update_registry({
        "source_id": "cisa_dotgov_domain_registry",
        "scope": "national_public_employer_official_domain_discovery",
        "source_type": "official_domain_registry",
        "official_source_url": DATA_PAGE,
        "source_vintage": f"CISA .gov registry daily CSV retrieved {retrieved_on}; SHA-256 {source_hash}",
        "source_key_or_identifier": "Registered second-level .gov domain; not every hostname or service",
        "coverage_and_use": f"Official registrant-domain leads across federal, interstate, state/territory, tribal, county, city, special district and school district types; {len(domain_rows)} rows in this snapshot. Domain registration is not proof of current website availability, legal employer identity, careers URL, or job feed.",
        "official_employer": "CISA .gov registry; registrant organizations vary",
        "official_career_url": "",
        "final_url": DATA_URL,
        "vendor_or_tenant": "CISA .gov registry / cisagov/dotgov-data",
        "fetch_status": "official get.gov data page and linked CC0 CSV reviewed; robots checked; one CSV request HTTP 200",
        "parse_status": f"{len(domain_rows)} unique .gov domains parsed; schema verified; security contact email omitted; {len(candidate_rows)} exact name-and-state Census candidates generated",
        "payload_evidence_status": "official_domain_registrant_metadata_confirmed; no job payload requested",
        "crawl_rules_status": f"get.gov robots HTTP {getgov_status} allowed documented data page; raw.githubusercontent.com robots HTTP {raw_status}; GitHub robots HTTP {github_status}; 1.1s courtesy delay before one CSV request; CISA-linked repository publishes the CSV under CC0",
        "schedule_viability_status": "CISA says CSV is updated daily when there is activity; one snapshot captured; change-detection schedule not implemented",
        "board_verification_status": "official_domain_discovery_only; no careers pages or job feeds tested",
        "provenance_or_caveat": f"Snapshot summary: {summary_path.relative_to(ROOT)}. The CISA source lists second-level registered domains, not all hostnames; some domains may not serve a website. Exact-name/state crosswalk candidates are unreviewed and unmerged. Public security contact emails are excluded from retained data.",
    })

    print(f"domains={len(domain_rows)} types={dict(sorted(type_counts.items()))}")
    print(f"exact_name_state_candidates={len(candidate_rows)} by_type={dict(sorted(match_counts.items()))}")
    print(f"distinct_census_units={len({row['inventory_record_id'] for row in candidate_rows})} distinct_domains={len({row['domain_record_id'] for row in candidate_rows})}")
    print(f"federal_exact_name_candidates={len(federal_candidates)} distinct_inventory_records={len({row['inventory_source_type'] + ':' + row['inventory_record_id'] for row in federal_candidates})}")
    print(f"source_sha256={source_hash}")
    print(f"summary={summary_path}")


if __name__ == "__main__":
    main()
