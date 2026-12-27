"""Record ESC7's official SchoolSpring route and the separate TEA host lead."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
TEA_INDEX = "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites"
ESC7_EMPLOYMENT = "https://www.esc7.net/apps/pages/regionalemployment"
ESC7_SCHOOLSPRING = "https://region7.schoolspring.com/"
TEA_HOST_CANDIDATE = "https://jobs.esc7.net/"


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
        "tea_entries": [
            {"lead_id": "TEA-JOBS-07", "label": "ESC Consortium", "target_host": "www.esc6.net", "duplicate_of": "ESC06-CONSORTIUM", "assessment": "TEA's Region 7 row points to a Region 6 host and is marked as a duplicate in the local TEA index. It is not treated as a Region 7 board route."},
            {"lead_id": "TEA-JOBS-08", "label": "ESC Non Consortium", "target_host": "jobs.esc7.net", "assessment": "Distinct TEA-listed Region 7 host candidate; robots request failed TLS, and the destination was not requested."},
        ],
        "official_employment_page_url": ESC7_EMPLOYMENT,
        "official_employment_page_http_status": 200,
        "official_employment_page_sha256": "BD22A60F4525078482D9F2E81AE01B49645BBB13DAC62F897EE49895379A9CAC",
        "employment_page_anchor_evidence": {"text": "School Spring Job Board", "href": ESC7_SCHOOLSPRING},
        "school_spring_target_robots_url": "https://region7.schoolspring.com/robots.txt",
        "school_spring_target_robots_http_status": 200,
        "school_spring_target_robots_body": "User-agent: *\\nDisallow:\\n",
        "tea_candidate_robots_url": "https://jobs.esc7.net/robots.txt",
        "tea_candidate_robots_result": "TLS connection failed; no robots rules or access permission inferred",
        "esc7_robots_url": "https://www.esc7.net/robots.txt",
        "esc7_robots_http_status": 200,
        "esc7_robots_review": "User-agent: * disallows /apps/email/* and specifies Crawl-delay: 5 seconds.",
        "schoolspring_terms_review": "A SchoolSpring Terms of Use page is publicly indexed. The tenant's terms route returned a JavaScript-only shell in this review. No explicit automated collection or redistribution authorization was established; robots allowance is not a reuse grant.",
        "route_identity_status": "ESC Region 7's official employment page links the region7.schoolspring.com tenant. TEA separately lists jobs.esc7.net as a non-consortium lead. No redirect or official link establishes that the two hosts are equivalent or that either page represents the other's employer cohort.",
        "participant_scope": "No participating employer roster or count confirmed. No job listings, employer listings, vacancies, or detail pages requested.",
        "job_board_pages_requested": False,
        "job_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "personal_registration_or_contact": False,
        "source_frame_limit": "The SchoolSpring tenant is one confirmed route, not a participating-employer denominator. The TEA jobs.esc7.net host is a separate unverified lead. TEA's Region 7 consortium entry points to the Region 6 host and is locally marked duplicate; it is not a verified Region 7 route.",
        "access_status": "No job board or posting page requested. No automated listing collection or redistribution until applicable terms or explicit permission establish a compatible basis; resolve the separate TEA host before considering it a distinct source.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc7_job_board_routes_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    common = {
        "source_vintage": f"TEA and ESC7 official route/access review {DATE}",
        "official_employer": "Education Service Center Region 7; regional district-board participants not identified",
        "final_url": "",
        "vendor_or_tenant": "",
        "payload_evidence_status": "No job payload requested or retained",
    }
    upsert(DATA / "public_sector_source_registry.csv", "source_id", {
        **common,
        "source_id": "texas_esc7_official_schoolspring_board",
        "scope": "texas_region_7_regional_school_job_board",
        "source_type": "official_regional_public_school_job_board_lead",
        "official_source_url": ESC7_EMPLOYMENT,
        "source_key_or_identifier": "Official Region 7 employment page link text: School Spring Job Board",
        "coverage_and_use": "The official ESC7 regional employment page links the region7.schoolspring.com tenant. It says applicants can view job openings and submit employment applications at one location. Participating employer count, names, and completeness are not stated.",
        "official_career_url": ESC7_EMPLOYMENT,
        "final_url": ESC7_SCHOOLSPRING,
        "vendor_or_tenant": "SchoolSpring tenant region7.schoolspring.com, linked by official ESC7 page",
        "fetch_status": "Official overview HTTP 200; tenant robots HTTP 200 allows wildcard paths; job board itself not requested",
        "parse_status": "Official anchor text and target extracted; no board roster or job content reviewed",
        "crawl_rules_status": "ESC7 robots specifies five-second crawl delay and disallows /apps/email/*. Region7 SchoolSpring robots: User-agent: * Disallow: (empty). Vendor terms are published, but no automated reuse authorization established.",
        "schedule_viability_status": "No feed tested; held pending terms/permission review",
        "board_verification_status": "Official Region 7 regional job-board route linked to a SchoolSpring tenant; participants unknown",
        "provenance_or_caveat": "No participating employer denominator. The TEA jobs.esc7.net host is recorded separately and has not been tied to this tenant.",
    })
    upsert(DATA / "public_sector_source_registry.csv", "source_id", {
        **common,
        "source_id": "texas_esc7_tea_nonconsortium_host_candidate",
        "scope": "texas_region_7_nonconsortium_job_host_candidate",
        "source_type": "state_indexed_regional_job_board_host_candidate",
        "official_source_url": TEA_INDEX,
        "source_key_or_identifier": "TEA-JOBS-08; ESC Non Consortium; visible host jobs.esc7.net",
        "coverage_and_use": "TEA lists a separate ESC Non Consortium source for Region 7 and displays jobs.esc7.net as the target host. No destination, participant roster, or job content was reviewed.",
        "official_career_url": "",
        "final_url": "",
        "vendor_or_tenant": "Unknown host candidate; relationship to region7.schoolspring.com not established",
        "fetch_status": "TEA index lead confirmed; robots request to jobs.esc7.net failed TLS; candidate host not requested",
        "parse_status": "No redirect, route, participant coverage, or job data established",
        "crawl_rules_status": "https://jobs.esc7.net/robots.txt TLS failure; no rules or access permission inferred",
        "schedule_viability_status": "Held; do not access absent successful robots/terms review and route identity evidence",
        "board_verification_status": "State-indexed candidate host only; no board verification",
        "provenance_or_caveat": "Do not merge with ESC7's separately confirmed region7.schoolspring.com tenant without official redirect or link evidence. TEA's consortium entry for Region 7 points to the ESC6 host and is marked duplicate in the local TEA source index.",
    })

    ledger_common = {
        "test_date": DATE,
        "official_employer": "Education Service Center Region 7; regional district-board participants not identified",
        "final_url": "",
        "job_payload_evidence": "No job posting data requested or retained",
    }
    upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
        **ledger_common,
        "test_id": "PSJ-0192",
        "source_id": "texas_esc7_official_schoolspring_board",
        "official_career_url": ESC7_EMPLOYMENT,
        "board_source_or_api_url": ESC7_SCHOOLSPRING,
        "vendor": "SchoolSpring",
        "tenant": "region7.schoolspring.com",
        "fetch_method": "Reviewed TEA index lead; fetched only Region 7's official regional employment overview and robots.txt; extracted the School Spring Job Board anchor; fetched only the linked tenant robots.txt and reviewed vendor terms metadata. Did not request the job-board page or any listing/detail route.",
        "fetch_result": "Official overview HTTP 200 links region7.schoolspring.com; ESC7 robots specifies five-second crawl delay; tenant robots HTTP 200 allows all wildcard paths.",
        "parse_result": "Route link confirmed; no employer roster, job family scope, board listing, or completeness evidence",
        "crawl_rules_and_terms_review": "Region7 SchoolSpring robots permits wildcard paths. A published vendor terms page exists, but the tenant terms URL returned a JavaScript shell and no automated-use permission was established. ESC7 robots: crawl-delay 5 sec; /apps/email/* disallowed.",
        "schedule_viability": "Do not schedule listing collection absent applicable content-reuse terms or explicit permission.",
        "board_verification_status": "Official Region 7 route confirmed; participating employers and board completeness unknown",
        "limits_or_next_action": "No participant denominator; no job page or payload requested. Review applicable contract/public reuse terms before collection.",
    })
    upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
        **ledger_common,
        "test_id": "PSJ-0193",
        "source_id": "texas_esc7_tea_nonconsortium_host_candidate",
        "official_career_url": TEA_INDEX,
        "board_source_or_api_url": TEA_HOST_CANDIDATE,
        "vendor": "Unknown; TEA host candidate not resolved",
        "tenant": "jobs.esc7.net (unverified candidate)",
        "fetch_method": "Reviewed the official TEA educator job-site index and fetched only the candidate host robots.txt. Did not request the candidate page or any listing/detail route.",
        "fetch_result": "TEA lists jobs.esc7.net as ESC Non Consortium; robots request failed TLS.",
        "parse_result": "No host page, redirect, employer roster, or content reviewed; relation to Region7 SchoolSpring tenant unknown",
        "crawl_rules_and_terms_review": "jobs.esc7.net/robots.txt TLS failure; no access permission inferred. No terms or route page requested.",
        "schedule_viability": "Do not access until robots and applicable terms can be reviewed and host identity is resolved.",
        "board_verification_status": "TEA-listed candidate only; not a confirmed distinct board",
        "limits_or_next_action": "Do not merge with region7.schoolspring.com without official link or redirect evidence. TEA's separate Region 7 consortium row points to ESC6 and is marked duplicate.",
    })

    print("esc7_official_schoolspring_route_confirmed=true")
    print("esc7_tea_jobs_host_candidate=unresolved_robots_tls_failure")
    print("esc7_board_pages_requested=false job_payloads_retained=0 participants=unknown")


if __name__ == "__main__":
    main()
