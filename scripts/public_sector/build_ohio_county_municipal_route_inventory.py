"""Build a reproducible, sanitized Ohio county/municipal career-route inventory.

Input is the already staged 2026 Census Government Units Listing discovery queue.
This does not fetch pages, postings, or vendor boards and does not modify shared
inventories. Route observations are hand-reviewed official-page evidence stored
below with their source and access-control status.
"""
import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
AS_OF = "2026-11-05T16:17:32Z"
INPUT = ROOT / "data/public-sector/public_employer_discovery_queue_2026.csv"
OUT_DIR = ROOT / "data/public-sector-coverage/staging"
IDENTITY_OUT = OUT_DIR / "ohio_county_municipal_identity_frame_2026-11-05.csv"
ROUTES_OUT = OUT_DIR / "ohio_official_career_route_evidence_2026-11-05.csv"

CENSUS_URL = "https://www.census.gov/data/datasets/2026/econ/gus/public-use-files.html"
SOS_COUNTY_URL = "https://ohioroster.ohiosos.gov/county_list.aspx"
SOS_MUNI_URL = "https://ohioroster.ohiosos.gov/muni_townships.aspx"

# Each route is evidenced by an official government page that explicitly
# directs applicants to careers/jobs. A directory lead alone is not a verified
# destination. No postings or vendor destinations were fetched.
ROUTES = [
    {
        "entity_name": "COUNTY OF CUYAHOGA", "entity_type": "county", "county": "CUYAHOGA",
        "career_route_url": "https://cuyahogacounty.gov/human-resources",
        "route_evidence_url": "https://cuyahogacounty.gov/human-resources",
        "evidence": "County Human Resources page explicitly invites jobseekers to search current Cuyahoga County career opportunities; official job-board route.",
        "route_status": "official_career_route_verified",
    },
    {
        "entity_name": "COUNTY OF CUYAHOGA", "entity_type": "county", "county": "CUYAHOGA",
        "career_route_url": "https://www.cuyahogacounty.gov/psjs/careers/local-job-postings",
        "route_evidence_url": "https://www.cuyahogacounty.gov/psjs/careers/local-job-postings",
        "evidence": "Official county page says it lists HR sites for 59 municipalities and the county itself; routes are locally maintained. The page lists individual URLs. Does not establish 59 current boards or automated permission.",
        "route_status": "official_government_directory_route_verified_destination_scope_unresolved",
    },
    {
        "entity_name": "COUNTY OF FRANKLIN", "entity_type": "county", "county": "FRANKLIN",
        "career_route_url": "https://www.franklincountyohio.gov/County-Government/Jobs",
        "route_evidence_url": "https://www.franklincountyohio.gov/County-Government/Jobs",
        "evidence": "Official county jobs page describes openings by agency and county-team hiring.",
        "route_status": "official_career_route_verified",
    },
    {
        "entity_name": "CITY OF CLEVELAND", "entity_type": "municipality", "county": "CUYAHOGA",
        "career_route_url": "https://www.clevelandohio.gov/careers",
        "route_evidence_url": "https://www.clevelandohio.gov/careers",
        "evidence": "Official city careers page links current job openings and civil-service testing; application route points to GovernmentJobs.",
        "route_status": "official_career_route_verified_vendor_terms_unreviewed",
    },
    {
        "entity_name": "CITY OF CINCINNATI", "entity_type": "municipality", "county": "HAMILTON",
        "career_route_url": "https://www.cincinnati-oh.gov/careers/jobs/",
        "route_evidence_url": "https://www.cincinnati-oh.gov/careers/",
        "evidence": "Official city careers page identifies the City as the employer; official jobs page lists current vacancies. Some linked application workflow uses NEOGOV.",
        "route_status": "official_career_route_verified_vendor_terms_unreviewed",
    },
    {
        "entity_name": "CITY OF COLUMBUS", "entity_type": "municipality", "county": "FRANKLIN",
        "career_route_url": "https://www.columbus.gov/Government/Jobs",
        "route_evidence_url": "https://www.columbus.gov/Government/Jobs/Exam-Information",
        "evidence": "Official civil-service page directs applicants to the City Job Center to view openings and apply; City document identifies GovernmentJobs as an external application-services provider.",
        "route_status": "official_career_route_verified_vendor_terms_unreviewed",
    },
]


def read_rows(path):
    with path.open(newline="", encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    queue = read_rows(INPUT)
    ohio = [r for r in queue if r.get("fips_state", "").strip() == "39"
            and r.get("source_category") == "general_purpose_government"
            and r.get("entity_type_label") in {"COUNTY", "MUNICIPAL"}]
    frame = []
    for r in ohio:
        typ = "county" if r["entity_type_label"] == "COUNTY" else "municipality"
        frame.append({
            "entity_key": r.get("census_unit_id", ""),
            "entity_name_as_listed": r.get("entity_name_as_listed", ""),
            "entity_type": typ,
            "state": "OH",
            "fips_state": "39",
            "fips_county": r.get("fips_county", ""),
            "fips_place": r.get("fips_place", ""),
            "county_area_name": r.get("county_area_name", ""),
            "census_homepage_candidate_unverified": r.get("official_homepage_candidate", ""),
            "career_route_url": "",
            "career_route_status": "not_discovered_in_this_review",
            "identity_frame_source_url": CENSUS_URL,
            "secondary_roster_reference_url": SOS_COUNTY_URL if typ == "county" else SOS_MUNI_URL,
            "source_vintage": r.get("source_vintage", ""),
            "source_retrieved_on": r.get("source_retrieved_on", ""),
            "reviewed_at_utc": AS_OF,
            "robots_status": "not_checked_for_candidate_homepage; no request made",
            "terms_status": "not_reviewed; no request made",
            "authorization_status": "identity_frame_only; no automated career-source use authorized",
            "unresolved_note": "Census unit is an identity/discovery row, not proof of a distinct hiring employer or career board. Homepage is an unverified candidate.",
        })
    by_name = {(r["entity_type"], r["entity_name_as_listed"].strip().upper()): r for r in frame}
    for route in ROUTES:
        row = by_name.get((route["entity_type"], route["entity_name"].upper()))
        if row:
            row["career_route_url"] = route["career_route_url"]
            row["career_route_status"] = route["route_status"]
    fields = list(frame[0])
    with IDENTITY_OUT.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fields); w.writeheader(); w.writerows(frame)

    route_fields = ["entity_name", "entity_type", "county", "career_route_url", "route_evidence_url", "evidence", "route_status", "reviewed_at_utc", "review_method", "robots_status", "terms_status", "authorization_status", "posting_fetch_status", "source_frame_url"]
    route_rows = []
    for r in ROUTES:
        route_rows.append({**r, "reviewed_at_utc": AS_OF,
            "review_method": "official government page/search-indexed official content review; no posting fetch",
            "robots_status": "not reviewed for destination; no automated requests to career destinations",
            "terms_status": "not reviewed; external vendor terms require separate review",
            "authorization_status": "route discovery only; no automated access permission established",
            "posting_fetch_status": "not fetched",
            "source_frame_url": CENSUS_URL})
    with ROUTES_OUT.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=route_fields); w.writeheader(); w.writerows(route_rows)
    counts = {}
    for row in frame:
        counts[row["entity_type"]] = counts.get(row["entity_type"], 0) + 1
    print(f"identity_rows={len(frame)} county_rows={counts.get('county', 0)} municipal_rows={counts.get('municipality', 0)} route_observations={len(route_rows)}")
    print(IDENTITY_OUT.relative_to(ROOT)); print(ROUTES_OUT.relative_to(ROOT))


if __name__ == "__main__":
    main()
