"""Record the Texas ESC Region 15 board gate review; do not request listings."""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-11-05"
SOURCE_ID = "texas_esc15_regional_district_job_board"
TEST_ID = "PSJ-0174"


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
        "source_id": SOURCE_ID,
        "reviewed_at_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "official_index_url": "https://tea.texas.gov/school-and-district-leaders/other-services/education-service-centers/texas-educator-job-sites",
        "official_employment_page_url": "https://www.esc15.net/about-us/employment-opportunities",
        "official_board_link_url": "https://esc15jobboard.goodbyetopaper.com/",
        "reported_short_alias": "https://jobs.esc15.net/",
        "reported_short_alias_redirect": "https://esc15jobboard.goodbyetopaper.com/",
        "operator_vendor": "Goodbye To Paper; ESC15's official employment page labels the link Regional District Job Board and identifies the vendor for board-support questions.",
        "vendor_product_description_url": "https://www.goodbyetopaper.com/",
        "vendor_public_product_description": "Vendor describes its HR solution as including a job board and applicant tracking.",
        "robots_url": "https://esc15jobboard.goodbyetopaper.com/robots.txt",
        "robots_http_status": 404,
        "terms_urls_checked": [
            {"url": "https://esc15jobboard.goodbyetopaper.com/terms", "http_status": 404},
            {"url": "https://esc15jobboard.goodbyetopaper.com/Terms", "http_status": 404},
        ],
        "privacy_url": "https://esc15jobboard.goodbyetopaper.com/Privacy",
        "privacy_http_status": 200,
        "privacy_page_content": "Generic placeholder text: use this page to detail your site's privacy policy. No substantive privacy or content-reuse terms were provided on this page.",
        "board_root_request_count": 1,
        "board_root_request_method": "Opened the officially linked short alias in the web tool; it redirected to the board host and returned a sparse homepage extraction.",
        "individual_job_search_or_detail_urls_requested": 0,
        "job_payloads_retained": 0,
        "employer_denominator": None,
        "access_status": "Hold automated access and reuse pending a substantive terms/reuse basis and review of the board's robots/access rules. Robots returned 404, which supplies no crawl rules or permission.",
        "notes": "Official ESC15 page establishes a regional district-board discovery link. One board-root request through the web tool redirected to the tenant and returned a sparse homepage extraction; no search or job-detail URL was requested. The board and vendor materials describe job-board/ATS functions, but participating-employer coverage is not published in the reviewed evidence. No account, registration, or vendor contact was made.",
    }
    snapshot_path = DATA / f"source-snapshots/texas_esc15_job_board_gate_{DATE}.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")

    upsert(DATA / "public_sector_source_registry.csv", "source_id", {
        "source_id": SOURCE_ID,
        "scope": "texas_region_15_school_district_jobs",
        "source_type": "regional_education_job_board_lead",
        "official_source_url": snapshot["official_employment_page_url"],
        "source_vintage": f"Official ESC15 employment page and access gate review {DATE}",
        "source_key_or_identifier": "Officially linked regional district board; participating-employer keys not reviewed",
        "coverage_and_use": "ESC15 links a regional district job board. Participating employer count and board coverage denominator not established.",
        "official_employer": "Education Service Center Region 15 (board sponsor); hiring employers vary",
        "official_career_url": snapshot["official_board_link_url"],
        "final_url": snapshot["official_board_link_url"],
        "vendor_or_tenant": "Goodbye To Paper; ESC15 board host",
        "fetch_status": "one_sparse_board_root_open_after_official_link; robots_HTTP_404; terms_routes_HTTP_404; privacy_placeholder_HTTP_200; no search or job details requested",
        "parse_status": "Official ESC15 board link and vendor identified; no employer or job records collected",
        "payload_evidence_status": "No job payload requested or retained",
        "crawl_rules_status": "robots.txt returned HTTP 404; no crawl rules or access permission inferred. Privacy page is generic placeholder text; terms routes returned 404.",
        "schedule_viability_status": "held pending substantive terms/reuse basis and access-rule review",
        "board_verification_status": "official regional board lead confirmed; participating employers, board pages, feed, and application paths not reviewed",
        "provenance_or_caveat": "Official source: ESC15 employment opportunities page links Regional District Job Board and identifies Goodbye To Paper for support. Vendor site describes job board and applicant tracking. One sparse board-root request was made through the web tool; no search or job-detail URL was requested. No participating-employer denominator was found. No account, registration, or contact was made.",
    })

    upsert(DATA / "public_sector_board_test_ledger.csv", "test_id", {
        "test_id": TEST_ID,
        "test_date": DATE,
        "source_id": SOURCE_ID,
        "official_employer": "Education Service Center Region 15 (board sponsor); hiring employers vary",
        "official_career_url": snapshot["official_employment_page_url"],
        "board_source_or_api_url": snapshot["official_board_link_url"],
        "final_url": snapshot["official_board_link_url"],
        "vendor": "Goodbye To Paper",
        "tenant": "ESC Region 15 regional district job board",
        "fetch_method": "Read official ESC15 employment page; opened its short board alias once via web tool, then checked board robots, terms-route status, and privacy-page placeholder. No search or job-detail URL requested.",
        "fetch_result": "Official ESC15 link confirmed; robots HTTP 404; /terms and /Terms HTTP 404; /Privacy HTTP 200 with generic placeholder text",
        "parse_result": "No employer directory or job payload requested; no participating-employer denominator established",
        "job_payload_evidence": "No job posting data requested or retained",
        "crawl_rules_and_terms_review": "No robots rules returned (HTTP 404). No substantive terms page found at the reviewed routes; privacy page is placeholder text and does not establish content-reuse permission.",
        "schedule_viability": "Hold pending access-rule and content-reuse review",
        "board_verification_status": "official regional board lead confirmed; the board itself and application routes not reviewed",
        "limits_or_next_action": "Keep as an official source lead only. Revisit board access after documented terms/reuse basis and robots/access rules are available. No account, registration, vendor contact, or posting request made.",
    })
    print(f"source_id={SOURCE_ID}")
    print("robots_http_status=404")
    print("employer_denominator=not_established")
    print("job_records_requested=0")


if __name__ == "__main__":
    main()
