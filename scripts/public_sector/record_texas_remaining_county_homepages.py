"""Record first-party homepage checks for eight unresolved Texas counties.

The checks were manual browser reviews on 2026-12-27. This script makes no
network requests and records no career or job-page review.
"""
from __future__ import annotations

import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
DATE = "2026-12-27"

SITES = {
    "175911": {
        "name": "COUNTY OF KLEBERG",
        "url": "https://www.co.kleberg.tx.us/",
        "evidence": ["https://www.co.kleberg.tx.us/", "https://www.co.kleberg.tx.us/page/kleberg.county.directory", "https://www.txcourts.gov/media/1460591/2025-county-clerk-offices.pdf"],
        "note": "The live homepage identifies Kleberg County Texas and shows courthouse contact details. Its County Officials Directory lists County offices. The Texas court directory independently points to the same host. The Census-era HTTP candidate resolves to the current HTTPS host.",
    },
    "135067": {
        "name": "COUNTY OF RANDALL",
        "url": "https://www.randallcounty.gov/",
        "evidence": ["https://www.randallcounty.gov/"],
        "note": "The live Randall County official website identifies Randall County, Texas, gives County contact information, and displays an Employment Opportunities link. The Census-era randallcounty.org candidate is stale. The link target was not opened and no career URL is counted.",
    },
    "187636": {
        "name": "COUNTY OF WILLACY",
        "url": "https://www.willacy.gov/",
        "evidence": ["https://www.willacy.gov/", "https://www.co.willacy.tx.us/"],
        "note": "The Census-era Willacy County candidate redirects to the current Willacy County, Texas site at willacy.gov. The live page identifies Willacy County and its courthouse. This verifies the homepage identity only.",
    },
    "175961": {
        "name": "COUNTY OF WILLIAMSON",
        "url": "https://www.wilcotx.gov/",
        "evidence": ["https://www.wilcotx.gov/1947/How-to-Verify-a-Message-is-from-Williams", "https://www.wilcotx.gov/DocumentCenter/View/15158/Public-Affairs-Presentation---Citizens-Academy", "https://www.wilcotx.gov/"],
        "note": "Williamson County's own current site states that official communications direct users to wilcotx.gov. A County presentation documents the transition from wilco.org to wilcotx.gov. The Census-era candidate is stale. Homepage identity is verified from first-party County material.",
    },
    "175962": {
        "name": "COUNTY OF WILSON",
        "url": "https://www.wilsoncountytx.gov/",
        "evidence": ["https://www.wilsoncountytx.gov/", "https://www.co.wilson.tx.us/"],
        "note": "The Census-era Wilson County candidate redirects to the current Wilson County, Texas website at wilsoncountytx.gov. The live homepage identifies Wilson County and displays County government navigation. Homepage identity only; the Job Openings link was not opened.",
    },
    "135078": {
        "name": "COUNTY OF WINKLER",
        "url": "https://www.co.winkler.tx.us/",
        "evidence": ["https://www.co.winkler.tx.us/", "https://www.co.winkler.tx.us/m/directory", "https://www.txcourts.gov/media/1460591/2025-county-clerk-offices.pdf"],
        "note": "The live homepage identifies Winkler County, Texas and displays an Employment link. The first-party directory identifies County offices, and the Texas court directory points to the same host. No employment page was opened and no career URL is counted.",
    },
    "175965": {
        "name": "COUNTY OF YOUNG",
        "url": "https://www.co.young.tx.us/",
        "evidence": ["https://www.co.young.tx.us/", "https://www.co.young.tx.us/page/web-disclaimer"],
        "note": "The live homepage identifies Young County, Texas and shows the County courthouse, County officials, and an undetailed Job Openings navigation label. The County disclaimer names the same host. The Job Openings destination was not opened and no career URL is counted.",
    },
    "175875": {
        "name": "COUNTY OF DIMMIT",
        "url": "https://www.dimmitcounty.org/",
        "evidence": ["https://www.dimmitcounty.org/", "https://www.txcourts.gov/media/1460591/2025-county-clerk-offices.pdf", "https://apps.dentoncounty.gov/website/trs/DirectoryDetail.asp?county=Dimmit"],
        "note": "The live apex homepage identifies the County of Dimmit, Texas and links to County government departments and offices. The Texas court directory and Texas county treasurers directory independently list dimmitcounty.org as the County website. This resolves the root-host identity question. The previously noted mail-subdomain search results were not reviewed or treated as County content. No career route was identified or opened, and the root verification does not establish permission for automated access or reuse.",
    },
}


def read_csv(path: Path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        return list(reader.fieldnames or []), list(reader)


def write_csv(path: Path, fields, rows):
    temporary = path.with_suffix(path.suffix + ".tmp")
    with temporary.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    temporary.replace(path)


def main():
    ledger_path = DATA / "public_employer_site_verification_ledger.csv"
    fields, rows = read_csv(ledger_path)
    by_id = {row["census_unit_id"].strip(): row for row in rows}
    if len(by_id) != len(rows):
        raise RuntimeError("Duplicate Census IDs in site verification ledger")

    for census_id, item in SITES.items():
        row = by_id.get(census_id)
        if row is None:
            row = {field: "" for field in fields}
            rows.append(row)
            by_id[census_id] = row
        if row.get("entity_name_as_listed", "") not in ("", item["name"]):
            raise RuntimeError(f"Unexpected entity for Census ID {census_id}")
        row.update({
            "verification_id": f"TX-COUNTY-HOMEPAGE-{census_id}",
            "census_unit_id": census_id,
            "state": "TX",
            "entity_name_as_listed": item["name"],
            "homepage_url": item["url"],
            "homepage_evidence_urls": "; ".join(item["evidence"]),
            "homepage_verification_status": "first_party_county_government_site_confirmed",
            "employer_status": "county_government_identified",
            "hiring_authority_status": "County government identified; hiring authority and office-level parentage remain unreviewed.",
            "official_careers_url": "",
            "career_reviewed_page_urls": "",
            "career_verification_status": "Homepage identity only; career route not reviewed and no URL counted.",
            "board_vendor": "",
            "board_tenant": "",
            "board_status": "discovery_only_no_job_source_tested",
            "robots_url": f"{item['url'].rstrip('/')}/robots.txt",
            "robots_http_status": "not_checked_in_this_review",
            "robots_snapshot": "",
            "crawl_rules_status": "not_checked_in_this_review; no access permission inferred",
            "terms_url": "",
            "terms_status": "not_reviewed; automated access and reuse authorization unestablished",
            "fetch_status": "homepage_only_manual_first_party_review; no career_or_job_page_requested",
            "payload_evidence_status": "no_job_payload_observed",
            "schedule_viability_status": "not_assessed_no_feed_test",
            "verified_on_utc_date": DATE,
            "evidence_note": item["note"] + " Career, application, and job pages were not opened. Robots and terms were not reviewed in this homepage check.",
        })
    write_csv(ledger_path, fields, rows)

    # The generic queue builder regenerates all rows from the older seed and
    # would erase other Texas cohort notes that are not mirrored in the site
    # ledger. Apply this review only to the eight affected queue rows.
    queue_path = DATA / "public_employer_discovery_queue_2026.csv"
    queue_fields, queue_rows = read_csv(queue_path)
    queue_by_id = {row["census_unit_id"].strip(): row for row in queue_rows}
    for census_id, item in SITES.items():
        queue_row = queue_by_id.get(census_id)
        if queue_row is None:
            raise RuntimeError(f"Missing active queue row for Census ID {census_id}")
        queue_row.update({
            "official_homepage_candidate": item["url"],
            "homepage_candidate_status": "first_party_county_government_site_confirmed",
            "employer_status": "county_government_identified",
            "hiring_authority_status": "County government identified; hiring authority and office-level parentage remain unreviewed.",
            "official_careers_url": "",
            "career_url_status": "Homepage identity only; career route not reviewed and no URL counted.",
            "board_vendor": "",
            "board_tenant": "",
            "board_status": "discovery_only_no_job_source_tested",
            "crawl_rules_status": "not_checked_in_this_review; no access permission inferred",
            "terms_status": "not_reviewed; automated access and reuse authorization unestablished",
            "fetch_status": "homepage_only_manual_first_party_review; no career_or_job_page_requested",
            "payload_evidence_status": "no_job_payload_observed",
            "schedule_viability_status": "not_assessed_no_feed_test",
            "discovery_note": (
                "Census Government Units Listing record is an entity lead, not proof of a hiring employer or board. "
                "Homepage identity was verified from first-party county evidence. No career URL or job source was tested. "
                + item["note"]
            ),
        })
    write_csv(queue_path, queue_fields, queue_rows)

    snapshot = {
        "review_date": DATE,
        "method": "Manual browser review of first-party county homepages and official county identity pages. No career, application, or job pages were opened. No robots or terms checks were performed in this review.",
        "records": [{"census_unit_id": key, **value} for key, value in SITES.items()],
        "limits": [
            "Homepage identity does not establish source permission or automated access authorization.",
            "No durable career URLs were counted.",
            "Bell County remains outside this review because its previously recorded robots policy disallows the wildcard user agent.",
            "Aransas County remains under its written-permission hold.",
        ],
    }
    snapshot_path = DATA / "source-snapshots/texas_remaining_county_homepage_review_2026-12-27.json"
    snapshot_path.write_text(json.dumps(snapshot, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"recorded_first_party_homepages={len(SITES)}")
    print(f"snapshot={snapshot_path.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
