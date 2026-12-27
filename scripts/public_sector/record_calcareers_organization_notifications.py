"""Record CalCareers' current third-party organization notification route.

The script updates only local discovery metadata and a review snapshot. It does
not register an organization, send email, request postings, or access an API.
"""

import csv
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
SOURCE_ID = "california_calcareers"
TEST_ID = "PSJ-0006"


def update_row(path: Path, key: str, value: str, updates: dict[str, str]) -> None:
    with path.open(newline="", encoding="utf-8-sig") as stream:
        rows = list(csv.DictReader(stream))
        fields = list(rows[0])
    for row in rows:
        if row[key] == value:
            row.update(updates)
            break
    else:
        raise KeyError(f"No {key}={value!r} in {path}")
    with path.open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


source_updates = {
    "source_vintage": "CalCareers official homepage and Conditions of Use reviewed 2026-11-05",
    "fetch_status": "official_homepage_reviewed; no organization registration or notification request",
    "crawl_rules_status": "robots.txt reviewed 2026-11-04; no active disallow rules; CalHR Conditions of Use reviewed; homepage explicitly offers third-party organization vacancy notifications through registration",
    "schedule_viability_status": "potentially viable through the official third-party notification route after authorized organization registration; no notification received or parsed",
    "board_verification_status": "career_path_confirmed; robots_and_conditions_reviewed; third_party_notification_route_documented; registration_and_feed_payload_not_tested",
    "provenance_or_caveat": "On 2026-11-05 the official CalCareers homepage stated that representatives of colleges, career centers, recruiters, or similar organizations may register to receive notifications about new state job vacancies. This is a documented first-party notification route, not evidence of an API or permission to scrape search pages. No registration, email, direct query, or job posting request was made. CalHR Conditions of Use dates to 2000 and includes intended-use limits; verify current applicability and notice terms before integrating received messages.",
}
update_row(DATA / "public_sector_source_registry.csv", "source_id", SOURCE_ID, source_updates)

ledger_updates = {
    "test_date": "2026-11-05",
    "fetch_method": "Official CalCareers homepage reviewed; organization-registration path documented; no signup, email, job search, or API request",
    "fetch_result": "Homepage says third-party organizations can register to receive notifications about new state job vacancies",
    "crawl_rules_and_terms_review": "Robots and CalHR Conditions of Use reviewed 2026-11-04. Current homepage explicitly offers a third-party notification tool that requires organization registration. Notification terms and payload were not reviewed; no registration or contact was made.",
    "schedule_viability": "Potentially viable through first-party notification after an authorized organization registration; delivery cadence, payload, identifiers, and application links remain unverified",
    "board_verification_status": "career path confirmed; first-party organization notification route documented; signup and feed payload not tested",
    "limits_or_next_action": "Before integration, verify current Conditions of Use and notification terms, obtain authorization for the organization registration, and inspect one notification received through that official channel for stable job-control ID, dates, employer, and source URL. Do not scrape the search interface or infer an API.",
}
update_row(DATA / "public_sector_board_test_ledger.csv", "test_id", TEST_ID, ledger_updates)

snapshot = {
    "source_id": SOURCE_ID,
    "review_date": "2026-11-05",
    "official_homepage": "https://calcareers.ca.gov/",
    "conditions_of_use": "https://www.calhr.ca.gov/conditions-of-use/",
    "official_evidence": [
        "CalCareers says third-party representatives from colleges, career centers, recruiters, or similar organizations can register for notifications about new state job vacancies.",
        "The same page directs organizations to sign up and identify the types of notifications they want.",
    ],
    "access_model": "First-party notification after organization registration; not a public API or permission to scrape search pages.",
    "registration_submitted": False,
    "notification_received": False,
    "posting_records_retained": 0,
    "current_terms_verified": False,
    "next_gate": "Confirm current Conditions of Use and notification terms; authorize organizational registration; inspect a received notification before adapter design.",
}
(DATA / "source-snapshots/calcareers_organization_notifications_review_2026-11-05.json").write_text(
    json.dumps(snapshot, indent=2) + "\n", encoding="utf-8"
)
print(f"updated_source={SOURCE_ID}")
print(f"updated_test={TEST_ID}")
