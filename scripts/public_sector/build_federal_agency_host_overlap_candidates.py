#!/usr/bin/env python3
"""Generate review-only federal-agency candidates from exact hostname overlap."""

from __future__ import annotations

import argparse
import csv
import difflib
import json
import re
import unicodedata
from collections import defaultdict
from pathlib import Path
from urllib.parse import urlsplit


DATA = Path("data/public-sector")
USAGOV = DATA / "public_sector_federal_agency_node_seed.csv"
FEDERAL_REGISTER = DATA / "public_sector_federal_register_agency_discovery.csv"
OUTPUT = DATA / "public_sector_federal_agency_host_overlap_candidates.csv"
CONCORDANCES = DATA / "public_sector_federal_agency_site_concordance_candidates.csv"
SUMMARY = DATA / "source-snapshots/federal_agency_host_overlap_review_2026-11-05.json"


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8-sig", newline="") as source:
        return list(csv.DictReader(source))


def host(url: str) -> str:
    value = (urlsplit(url or "").hostname or "").casefold().rstrip(".")
    return value[4:] if value.startswith("www.") else value


def normalized_name(value: str) -> str:
    value = unicodedata.normalize("NFKC", value or "").casefold()
    return " ".join(re.findall(r"[a-z0-9]+", value))


def normalized_url_key(value: str) -> str:
    parsed = urlsplit(value or "")
    hostname = (parsed.hostname or "").casefold().removeprefix("www.").rstrip(".")
    if not hostname:
        return ""
    path = parsed.path.rstrip("/") or "/"
    return hostname + path + ("?" + parsed.query if parsed.query else "")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--usagov", type=Path, default=USAGOV)
    parser.add_argument("--federal-register", type=Path, default=FEDERAL_REGISTER)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--summary", type=Path, default=SUMMARY)
    args = parser.parse_args()

    usa = read_csv(args.usagov)
    federal = read_csv(args.federal_register)
    if len({r.get("source_node_id", "") for r in usa}) != len(usa):
        raise RuntimeError("USA.gov node seed has duplicate or blank node IDs")
    if len({r.get("federal_register_agency_id", "") for r in federal}) != len(federal):
        raise RuntimeError("Federal Register seed has duplicate or blank agency IDs")

    usa_by_host: dict[str, dict[str, dict[str, str]]] = defaultdict(dict)
    fr_by_host: dict[str, dict[str, dict[str, str]]] = defaultdict(dict)
    for row in usa:
        for url in json.loads(row.get("homepage_candidates_json", "[]")):
            h = host(url)
            if h:
                usa_by_host[h][row["source_node_id"]] = row
    for row in federal:
        h = host(row.get("official_website_candidate", ""))
        if h:
            fr_by_host[h][row["federal_register_agency_id"]] = row

    shared_hosts = set(usa_by_host) & set(fr_by_host)
    singleton_hosts = [
        h for h in shared_hosts
        if len(usa_by_host[h]) == 1 and len(fr_by_host[h]) == 1
    ]
    fields = [
        "host_overlap_candidate_id", "shared_hostname", "federal_register_agency_id",
        "federal_register_name", "federal_register_parent_agency_id",
        "federal_register_website_candidate", "usagov_directory_node_id",
        "usagov_name_candidates_json", "usagov_homepage_candidates_json",
        "display_name_exact_after_normalization", "max_display_name_similarity",
        "usagov_records_on_host", "federal_register_records_on_host", "match_method",
        "candidate_status", "source_relationship_status", "review_note",
    ]
    candidates: list[dict[str, str]] = []
    for h in sorted(singleton_hosts):
        u = next(iter(usa_by_host[h].values()))
        f = next(iter(fr_by_host[h].values()))
        aliases = json.loads(u.get("agency_name_candidates_json", "[]"))
        fr_name = f.get("name_as_listed", "")
        fr_key = normalized_name(fr_name)
        similarities = [
            difflib.SequenceMatcher(None, fr_key, normalized_name(alias)).ratio()
            for alias in aliases
        ]
        exact = any(normalized_name(alias) == fr_key for alias in aliases)
        cid = f"fr{f['federal_register_agency_id']}_usagov{u['source_node_id']}_host"
        candidates.append({
            "host_overlap_candidate_id": cid,
            "shared_hostname": h,
            "federal_register_agency_id": f.get("federal_register_agency_id", ""),
            "federal_register_name": fr_name,
            "federal_register_parent_agency_id": f.get("source_parent_agency_id", ""),
            "federal_register_website_candidate": f.get("official_website_candidate", ""),
            "usagov_directory_node_id": u.get("source_node_id", ""),
            "usagov_name_candidates_json": u.get("agency_name_candidates_json", "[]"),
            "usagov_homepage_candidates_json": u.get("homepage_candidates_json", "[]"),
            "display_name_exact_after_normalization": str(exact).lower(),
            "max_display_name_similarity": f"{max(similarities, default=0.0):.4f}",
            "usagov_records_on_host": str(len(usa_by_host[h])),
            "federal_register_records_on_host": str(len(fr_by_host[h])),
            "match_method": "one_to_one_exact_hostname_overlap",
            "candidate_status": "candidate_requires_manual_review_do_not_merge",
            "source_relationship_status": "not_established",
            "review_note": (
                "An exact hostname appears in one USA.gov node and one Federal Register record in these snapshots. "
                "Shared web hosting or a parent-agency domain does not prove legal identity, current employer status, "
                "hiring-unit scope, or a unique organization. Display-name similarity is only a sorting aid. "
                "Confirm official identity and parentage before creating an entity crosswalk."
            ),
        })

    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("w", encoding="utf-8-sig", newline="") as target:
        writer = csv.DictWriter(target, fieldnames=fields)
        writer.writeheader()
        writer.writerows(candidates)

    concordant_by_pair: dict[tuple[str, str], dict[str, str]] = {}
    for row in candidates:
        if row["display_name_exact_after_normalization"] != "true":
            continue
        pair = (row["federal_register_agency_id"], row["usagov_directory_node_id"])
        us_urls = json.loads(row["usagov_homepage_candidates_json"])
        exact_url_path = normalized_url_key(row["federal_register_website_candidate"]) in {
            normalized_url_key(url) for url in us_urls
        }
        concordant_by_pair[pair] = {
            **row,
            "exact_normalized_url_path_match": str(exact_url_path).lower(),
            "concordance_basis": (
                "exact normalized name and exact normalized URL path"
                if exact_url_path else "exact normalized name and one-to-one hostname; URL path differs"
            ),
        }

    exact_name_path = DATA / "public_sector_federal_agency_crosswalk_candidates.csv"
    for row in read_csv(exact_name_path):
        fr_url = row.get("federal_register_website_candidate", "")
        us_urls = json.loads(row.get("usagov_homepage_candidates_json", "[]"))
        if not fr_url or normalized_url_key(fr_url) not in {normalized_url_key(url) for url in us_urls}:
            continue
        pair = (row["federal_register_agency_id"], row["usagov_directory_node_id"])
        if pair in concordant_by_pair:
            concordant_by_pair[pair]["exact_normalized_url_path_match"] = "true"
            concordant_by_pair[pair]["concordance_basis"] = "exact normalized name and exact normalized URL path"
            continue
        concordant_by_pair[pair] = {
            "host_overlap_candidate_id": f"fr{pair[0]}_usagov{pair[1]}_path",
            "shared_hostname": normalized_url_key(fr_url).split("/", 1)[0],
            "federal_register_agency_id": pair[0],
            "federal_register_name": row["federal_register_name"],
            "federal_register_parent_agency_id": row["federal_register_source_parent_id"],
            "federal_register_website_candidate": fr_url,
            "usagov_directory_node_id": pair[1],
            "usagov_name_candidates_json": row["usagov_name_candidates_json"],
            "usagov_homepage_candidates_json": row["usagov_homepage_candidates_json"],
            "exact_normalized_url_path_match": "true",
            "concordance_basis": "exact normalized name and exact normalized URL path",
        }
    concordant = list(concordant_by_pair.values())
    concordance_fields = [
        "concordance_candidate_id", "shared_hostname", "federal_register_agency_id",
        "federal_register_name", "federal_register_parent_agency_id",
        "federal_register_website_candidate", "usagov_directory_node_id",
        "usagov_name_candidates_json", "usagov_homepage_candidates_json",
        "exact_normalized_url_path_match", "concordance_basis", "site_lead_concordance_status",
        "legal_employer_match_status", "merge_status", "review_note",
    ]
    concordance_rows = [{
        "concordance_candidate_id": row["host_overlap_candidate_id"],
        "shared_hostname": row["shared_hostname"],
        "federal_register_agency_id": row["federal_register_agency_id"],
        "federal_register_name": row["federal_register_name"],
        "federal_register_parent_agency_id": row["federal_register_parent_agency_id"],
        "federal_register_website_candidate": row["federal_register_website_candidate"],
        "usagov_directory_node_id": row["usagov_directory_node_id"],
        "usagov_name_candidates_json": row["usagov_name_candidates_json"],
        "usagov_homepage_candidates_json": row["usagov_homepage_candidates_json"],
        "exact_normalized_url_path_match": row["exact_normalized_url_path_match"],
        "concordance_basis": row["concordance_basis"],
        "site_lead_concordance_status": "directory_name_and_hostname_concordant",
        "legal_employer_match_status": "not_established",
        "merge_status": "do_not_merge",
        "review_note": (
            "The USA.gov and Federal Register snapshots use the same normalized display name and share a "
            "normalized URL path or one-to-one hostname. This supports concordance of two directory website leads only; it does not establish "
            "legal identity, active employer status, hiring authority, or parentage. No page was fetched."
        ),
    } for row in concordant]
    CONCORDANCES.parent.mkdir(parents=True, exist_ok=True)
    with CONCORDANCES.open("w", encoding="utf-8-sig", newline="") as target:
        writer = csv.DictWriter(target, fieldnames=concordance_fields)
        writer.writeheader()
        writer.writerows(concordance_rows)

    exact_name_pairs = {
        (r["federal_register_agency_id"], r["usagov_directory_node_id"])
        for r in read_csv(DATA / "public_sector_federal_agency_crosswalk_candidates.csv")
    }
    host_pairs = {
        (r["federal_register_agency_id"], r["usagov_directory_node_id"])
        for r in candidates
    }
    summary = {
        "review_date": "2026-11-05",
        "usagov_node_count": len(usa),
        "federal_register_record_count": len(federal),
        "shared_exact_hostname_count_including_ambiguous": len(shared_hosts),
        "one_to_one_hostname_candidate_count": len(candidates),
        "one_to_one_hostname_candidates_also_in_exact_name_file": len(host_pairs & exact_name_pairs),
        "unique_candidate_pairs_across_exact_name_and_hostname_methods": len(host_pairs | exact_name_pairs),
        "one_to_one_hostname_candidates_with_name_difference": sum(
            r["display_name_exact_after_normalization"] == "false" for r in candidates
        ),
        "directory_site_lead_concordances": len(concordance_rows),
        "exact_name_and_url_path_concordances": sum(
            row["exact_normalized_url_path_match"] == "true" for row in concordance_rows
        ),
        "unique_pairs_remaining_for_manual_review": len(host_pairs | exact_name_pairs) - len(concordance_rows),
        "ambiguous_shared_hosts_excluded": len(shared_hosts) - len(singleton_hosts),
        "exact_employer_matches": 0,
        "merged_records": 0,
        "automated_career_access": False,
        "output_file": args.output.as_posix(),
        "site_concordance_file": CONCORDANCES.as_posix(),
        "limits": [
            "URL hostname equality is a candidate-generation signal, not an entity identity assertion.",
            "Federal Register parent/child relationships remain source taxonomy, not hiring authority.",
            "Shared and many-to-many hostnames are excluded from this one-to-one candidate output.",
            "The two directories have different scope and may include agencies, offices, commissions, or historical entities.",
            "No linked agency site or career page was fetched, and no employer or career-board records were merged.",
        ],
    }
    args.summary.parent.mkdir(parents=True, exist_ok=True)
    args.summary.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(f"usagov_nodes={len(usa)} federal_register_records={len(federal)}")
    print(f"shared_hosts={len(shared_hosts)} one_to_one_hostname_candidates={len(candidates)}")
    print(f"directory_site_lead_concordances={len(concordance_rows)} unique_pairs_still_for_review={summary['unique_pairs_remaining_for_manual_review']} exact_employer_matches=0")


if __name__ == "__main__":
    main()
