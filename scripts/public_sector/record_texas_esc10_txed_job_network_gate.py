"""Record ESC10's Teacher Job Network/TXED Job Network route and robots gate."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
SOURCE_ID = "texas_esc10_txed_job_network"
TEST_ID = "PSJ-0187"
TEA_INDEX = "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites"
TEA_LISTED_HOST = "https://www.teacherjobnet.org/"
ESC10_NETWORK_PAGE = "https://www.region10.org/o/r10esc/page/txed-job-network-overview"
ESC10_HELP_PAGE = "https://www.region10.org/page/help"
PORTAL_CANDIDATE = "https://app.txedjobnetwork.org/ords/r/vai/recruit-ai-applicants/job-search-landing-page"
PORTAL_ROBOTS = "https://app.txedjobnetwork.org/robots.txt"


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
    snapshot = {
        "reviewed_at_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "official_tea_index_url": TEA_INDEX,
        "tea_listed_program_name": "Teacher Job Network",
        "tea_listed_candidate_host": TEA_LISTED_HOST,
        "region10_official_program_name": "TXED Job Network",
        "region10_official_program_overview_url": ESC10_NETWORK_PAGE,
        "region10_official_help_url": ESC10_HELP_PAGE,
        "current_job_search_host_candidate": PORTAL_CANDIDATE,
        "portal_robots_url": PORTAL_ROBOTS,
        "portal_robots_http_status": 200,
        "portal_robots_rules": [
            {"user_agent": "*", "disallow": "/"},
            {"user_agent": "Googlebot", "allow": "/"},
        ],
        "legacy_host_robots_url": "https://www.teacherjobnet.org/robots.txt",
        "legacy_host_robots_result": "TLS connection failed; no rules or access permission inferred",
        "portal_terms_or_reuse_policy": "No applicable portal terms or data-reuse permission located during this review. The portal was not opened because its robots file disallows all paths for wildcard user agents; Googlebot-specific permission does not authorize this reviewer's access.",
        "official_program_scope": "ESC Region 10 and TEA identify a Region 10 educator job-network route. The TEA source lead names Teacher Job Network and teacherjobnet.org; Region 10's current official pages use the TXED Job Network name. The destination-host relationship, participating employers, job families, and completeness are unresolved.",
        "participant_count": None,
        "portal_page_requested": False,
        "job_search_or_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "personal_registration_or_contact": False,
        "source_frame_limit": "One candidate network route is not an employer denominator. Region 10 homepage statistics of 81 ISDs and 42 charter schools are not represented as board participation or an audited employer denominator.",
        "access_status": "Hold portal access and all job collection. Resolve the official outbound destination and obtain a permission basis compatible with the portal robots rule and applicable terms before any portal request.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc10_txed_job_network_gate_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    upsert(DATA / "public_sector_source_registry.csv", "source_id", {
        "source_id": SOURCE_ID,
        "scope": "texas_region_10_education_job_network_candidate",
        "source_type": "official_regional_education_job_board_lead",
        "official_source_url": ESC10_NETWORK_PAGE,
        "source_vintage": f"TEA and ESC10 career-route review {DATE}",
        "source_key_or_identifier": "TEA-listed Teacher Job Network; Region 10 calls the program TXED Job Network",
        "coverage_and_use": snapshot["official_program_scope"],
        "official_employer": "Education Service Center Region 10; participating hiring employers not identified",
        "official_career_url": ESC10_NETWORK_PAGE,
        "final_url": "",
        "vendor_or_tenant": "Oracle APEX-style public portal host candidate app.txedjobnetwork.org; vendor not confirmed",
        "fetch_status": "Official Region 10 network page and help route confirmed; candidate portal robots HTTP 200 disallows all paths for User-agent: * and allows Googlebot only; portal page not requested",
        "parse_status": "No portal content, participating employers, or job payload reviewed; TEA and Region 10 naming/host correspondence unresolved",
        "payload_evidence_status": "No job payload requested or retained",
        "crawl_rules_status": "app.txedjobnetwork.org/robots.txt: User-agent: * Disallow: /; User-agent: Googlebot Allow: /. TEA-listed teacherjobnet.org robots request failed at TLS; no rule or permission inferred.",
        "schedule_viability_status": "held; robots disallows all portal paths for wildcard user agents and no applicable reuse permission established",
        "board_verification_status": "Official Region 10 network brand and TEA-listed candidate confirmed; destination equivalence, participant scope, and portal access remain unresolved",
        "provenance_or_caveat": "Do not equate TEA's teacherjobnet.org candidate with the indexed app.txedjobnetwork.org portal without an official outbound link or redirect evidence. Region 10's 81-ISD and 42-charter homepage figures are not board-participant counts.",
    })
    upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
        "test_id": TEST_ID,
        "test_date": DATE,
        "source_id": SOURCE_ID,
        "official_employer": "Education Service Center Region 10; participating hiring employers not identified",
        "official_career_url": ESC10_NETWORK_PAGE,
        "board_source_or_api_url": PORTAL_CANDIDATE,
        "final_url": "",
        "vendor": "Unconfirmed; app.txedjobnetwork.org candidate host",
        "tenant": "TXED Job Network candidate",
        "fetch_method": "Reviewed TEA source lead and Region 10 official network/help pages; fetched only robots.txt from the candidate app host and attempted robots.txt on the TEA-listed legacy host. Did not request the portal or any job search/detail route.",
        "fetch_result": "Candidate app robots HTTP 200: wildcard user agents disallowed at /; Googlebot allowed. TEA-listed host robots request failed at TLS. Portal page not requested.",
        "parse_result": "No portal roster, job data, redirect, or source-host equivalence established",
        "job_payload_evidence": "No job posting data requested or retained",
        "crawl_rules_and_terms_review": "app.txedjobnetwork.org/robots.txt disallows all paths for User-agent: * and permits Googlebot only. No applicable portal terms/reuse grant located; portal not opened. teacherjobnet.org robots request had a TLS failure.",
        "schedule_viability": "Do not access portal or schedule a feed absent a permission basis compatible with robots and applicable terms",
        "board_verification_status": "Official Region 10 network brand and TEA candidate confirmed; host equivalence, participants, content, and feed not tested",
        "limits_or_next_action": "Resolve TEA-listed teacherjobnet.org versus Region 10's TXED Job Network portal through an official link/redirect source. Obtain permission before portal access because robots disallows wildcard agents; do not infer 81 ISDs or 42 charter schools are participants.",
    })

    print("esc10_official_network_brand_confirmed=true")
    print("portal_robots_user_agent_star_disallow_root=true")
    print("portal_page_requested=false job_payloads_retained=0")
    print("tea_host_to_current_portal_equivalence=unresolved")


if __name__ == "__main__":
    main()
