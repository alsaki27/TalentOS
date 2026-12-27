"""Record public-policy search findings for Cuyahoga directory destinations.

This audit uses official-site search results and already identified policy URLs.
It does not request any Cuyahoga destination, career, or job page and makes no
claim that a search found every applicable policy.
"""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATE = "2026-11-05"
CSV_PATH = ROOT / "data/public-sector-coverage/staging/cuyahoga_local_hr_directory_crosswalk_2026-11-05.csv"
OUT_PATH = ROOT / "data/public-sector/source-snapshots/cuyahoga_destination_terms_review_2026-11-05.json"
REGISTRY_PATH = ROOT / "data/public-sector/public_sector_source_registry.csv"
LEDGER_PATH = ROOT / "data/public-sector/public_sector_board_test_ledger.csv"

# Each record is limited to what the official-domain searches surfaced. A
# missing URL means no applicable site-wide use/reuse terms were located in
# this search pass; it does not establish that none exist.
REVIEWS: dict[str, dict[str, str]] = {
    "Brooklyn Heights": {"status": "official_site_search_no_reuse_terms_located", "url": "https://www.brooklynhts.org/sitemap", "note": "Official search surfaced site navigation but no applicable site-wide use/reuse terms; not exhaustive."},
    "Bay Village": {"status": "official_site_search_no_reuse_terms_located", "url": "https://cityofbayvillage.com/1/Home", "note": "Official search surfaced a privacy-policy footer; no site-wide content-reuse terms located."},
    "Beachwood": {"status": "privacy_policy_not_reuse_authorization", "url": "https://www.beachwoodohio.com/DocumentCenter/View/1266/Privacy-Policy-for-website", "note": "Official 2016 privacy policy concerns collection/logging, not content reuse."},
    "Bedford": {"status": "official_site_search_no_reuse_terms_located", "url": "https://bedfordoh.gov/", "note": "Exact official-domain search did not surface applicable site-wide use/reuse terms; not an exhaustive site inspection."},
    "Bentleyville": {"status": "privacy_policy_not_reuse_authorization", "url": "https://villageofbentleyville.com/", "note": "Official results surfaced public-records policy and third-party reCAPTCHA terms/privacy; neither grants municipal content reuse."},
    "Berea": {"status": "official_site_search_no_reuse_terms_located", "url": "https://www.cityofberea.org/", "note": "Search surfaced auction terms unrelated to the municipal site; no applicable site-wide terms located."},
    "Bratenahl": {"status": "privacy_policy_not_reuse_authorization", "url": "https://www.bratenahl.org/sitemap", "note": "Official search surfaced public-records and reCAPTCHA policies, not site-wide content-reuse terms."},
    "Brecksville": {"status": "privacy_policy_not_reuse_authorization", "url": "https://www.brecksville.oh.us/", "note": "Official site footer identifies a privacy policy; no reuse grant located in this search pass."},
    "Broadview Heights": {"status": "official_site_search_no_reuse_terms_located", "url": "https://www.broadview-heights.org/QuickLinks.aspx", "note": "Terms & Conditions footer link resolves to homepage rather than terms text."},
    "Brook Park": {"status": "official_site_search_no_reuse_terms_located", "url": "https://www.cityofbrookpark.com/", "note": "Search surfaced public-records/privacy references, not applicable site-wide reuse terms."},
    "Brooklyn": {"status": "website_disclaimer_not_reuse_authorization", "url": "https://www.brooklynohio.gov/125/Website-Disclaimer", "note": "Disclaimer addresses external links and control; no content-reuse grant located."},
    "Chagrin Falls": {"status": "official_site_search_no_reuse_terms_located", "url": "https://chagrin-falls.org/", "note": "Exact official-domain search did not surface applicable site-wide use/reuse terms; not exhaustive."},
    "Chagrin Falls Township": {"status": "official_site_search_no_reuse_terms_located", "url": "https://chagrinfallstownship.org/", "note": "Exact official-domain search did not surface applicable site-wide use/reuse terms; not exhaustive."},
    "Cleveland": {"status": "privacy_policy_not_reuse_authorization", "url": "https://www.clevelandohio.gov/privacy-policy", "note": "Official privacy/security policy does not grant reuse. Career application destination is NEOGOV; provider terms hold applies."},
    "Cuyahoga Heights": {"status": "official_site_search_no_reuse_terms_located", "url": "https://www.cuyahogaheights.com/", "note": "Official-domain search did not surface applicable site-wide use/reuse terms; not exhaustive."},
    "Euclid": {"status": "privacy_policy_not_reuse_authorization", "url": "https://www.cityofeuclid.com/", "note": "Official site surfaces privacy and public-records policies, neither granting content reuse."},
    "Fairview Park": {"status": "official_site_search_no_reuse_terms_located", "url": "https://fairviewpark.org/", "note": "Official-domain search did not surface applicable site-wide use/reuse terms; not exhaustive."},
    "Gates Mills": {"status": "permission_required_content_license_limited", "url": "https://www.gatesmillsvillage.com/terms-of-use", "note": "Terms grant only a temporary single copy for personal, non-commercial viewing and prohibit modification/copying, public or commercial use, transfer, and mirroring. Hold content reuse pending appropriate permission."},
    "Glenwillow": {"status": "official_site_search_no_reuse_terms_located", "url": "https://glenwillow-oh.gov/", "note": "Official-domain search did not surface applicable site-wide use/reuse terms; not exhaustive."},
    "Highland Heights": {"status": "official_site_search_no_reuse_terms_located", "url": "https://www.highlandhts.com/", "note": "Official-domain search did not surface applicable site-wide use/reuse terms; not exhaustive."},
    "Hunting Valley": {"status": "public_records_policy_not_reuse_authorization", "url": "https://www.huntingvalley.net/_files/ugd/faab96_e61a299ac93840f6978e570550945fb0.pdf", "note": "Official search surfaced a public-records policy; no applicable site-wide content-reuse terms located."},
    "Independence": {"status": "vendor_terms_unverified", "url": "https://independenceohio.isolvedhire.com/", "note": "No applicable terms surfaced in exact-domain search; vendor authorization remains unverified."},
    "Lakewood": {"status": "website_policy_not_reuse_authorization", "url": "https://lakewoodoh.gov/privacy-policy/", "note": "Official Website Policy concerns privacy, disclaimer, and outbound links; it does not grant job-content reuse."},
    "Linndale": {"status": "official_site_search_no_reuse_terms_located", "url": "https://www.linndalevillage-oh.gov/", "note": "Official-domain policy search returned no results; no applicable use/reuse terms located, not exhaustive."},
    "Lyndhurst": {"status": "privacy_policy_not_reuse_authorization", "url": "https://www.lyndhurstohio.gov/", "note": "Official search surfaced a privacy-policy link; no site-wide reuse grant located."},
    "Maple Heights": {"status": "public_records_policy_not_reuse_authorization", "url": "https://mapleheightsohio.gov/how-do-i/find/public-records/", "note": "Public-records policy does not grant website-content reuse."},
    "Mayfield Heights": {"status": "privacy_policy_not_reuse_authorization", "url": "https://www.mayfieldheightsohio.gov/846/Compliance-and-Policies", "note": "Compliance page surfaces privacy policy; no content-reuse permission located."},
    "Mayfield Village": {"status": "public_records_policy_not_reuse_authorization", "url": "https://mayfieldvillage.com/sub_pages/public-records-policy/", "note": "Public-records policy does not grant website-content reuse."},
    "Middleburg Heights": {"status": "permission_required_explicit_site_restriction", "url": "https://middleburgheights.com/privacy-security-statement/", "note": "2020-06-10 site statement prohibits copying, data mining, robots, or commercial use without express written consent; hold destination and job requests pending consent."},
    "Moreland Hills": {"status": "official_site_search_no_reuse_terms_located", "url": "https://www.morelandhills.com/sitemap", "note": "Official sitemap/search surfaced general site policies but no applicable reuse terms; not exhaustive."},
    "North Randall": {"status": "official_site_search_no_reuse_terms_located", "url": "https://northrandall.com/", "note": "Official-domain search surfaced the official homepage but no applicable site-wide use/reuse terms; not exhaustive."},
    "Oakwood": {"status": "privacy_policy_not_reuse_authorization", "url": "https://www.oakwoodvillageoh.com/village-of-oakwood-website-privacy-notice/", "note": "Privacy notice concerns personal-data processing; public-records policy is separate; neither grants content reuse."},
    "Olmsted Township": {"status": "official_site_search_no_reuse_terms_located", "url": "https://www.olmstedtownshipohio.gov/", "note": "Search surfaced reCAPTCHA and HIPAA notices, neither governing site-content reuse; no applicable terms located."},
    "Olmsted Falls": {"status": "terms_reviewed_no_automated_reuse_grant", "url": "https://www.olmstedfalls.org/terms", "note": "Official terms describe public-service content and disclaimers but no automated extraction or reuse grant; privacy policy is separate."},
    "Orange": {"status": "public_records_policy_not_reuse_authorization", "url": "https://www.orangevillage.com/public-records-policy/", "note": "Official search surfaced public-records and email-list disclosures; neither grants website-content reuse."},
    "Parma": {"status": "permission_required_content_reuse_restricted", "url": "https://www.cityofparma-oh.gov/215/Terms", "note": "Terms allow browsing and downloads only for personal, non-commercial purposes and prohibit reuse/reposting/public or commercial use without express written permission. Hold content reuse pending permission."},
    "Parma Heights": {"status": "official_site_search_no_reuse_terms_located", "url": "https://parmaheightsoh.gov/", "note": "Search surfaced no applicable site-wide content-reuse policy; unrelated procurement agreement excluded."},
    "Pepper Pike": {"status": "website_disclaimer_not_reuse_authorization", "url": "https://www.pepperpike.org/disclaimer", "note": "Disclaimer covers public records, accuracy, and external links; no reuse grant or prohibition identified."},
    "Richmond Heights": {"status": "website_disclaimer_not_reuse_authorization", "url": "https://www.richmondheightsohio.org/193/Legal-Disclaimers-Privacy-Statement", "note": "2016 disclaimer/privacy statement addresses risk, links, trademarks, and privacy; no general content-reuse grant found."},
    "Rocky River": {"status": "official_site_search_no_reuse_terms_located", "url": "https://www.rockyriverohio.gov/", "note": "Official-domain search surfaced no general site-use/reuse terms; page content not requested."},
    "Shaker Heights": {"status": "terms_reviewed_no_automated_reuse_grant", "url": "https://www.shakerheightsoh.gov/124/Terms-Conditions", "note": "Official terms govern website use but no automated extraction or job-content reuse grant was identified in the surfaced text."},
    "Solon": {"status": "official_site_search_no_reuse_terms_located", "url": "https://www.solonohio.gov/", "note": "Official-domain search surfaced public-records and personnel policies, not applicable site-content reuse terms."},
    "South Euclid": {"status": "official_site_search_no_reuse_terms_located", "url": "https://southeuclid.gov/", "note": "Official-domain search surfaced jobs and public-records policies; no applicable site-wide reuse terms located."},
    "Strongsville": {"status": "official_site_search_no_reuse_terms_located", "url": "https://www.strongsville.org/", "note": "Official-domain search surfaced no applicable website reuse terms; unrelated vendor and application-form terms excluded."},
    "University Heights": {"status": "official_site_search_no_reuse_terms_located", "url": "https://universityheightsoh.gov/", "note": "Official site domain differs from legacy directory URL; search surfaced no applicable reuse terms. Route control/semantics still unverified."},
    "Warrensville Heights": {"status": "official_site_search_no_reuse_terms_located", "url": "https://www.cityofwarrensville.com/", "note": "Official-domain search surfaced homepage only; no applicable site-wide use/reuse terms located."},
    "Westlake": {"status": "privacy_policy_not_reuse_authorization", "url": "https://www.cityofwestlake.org/page/privacy-policy/", "note": "2025 privacy policy concerns information collection/use; it does not grant website-content reuse."},
    "Seven Hills": {"status": "official_site_search_no_reuse_terms_located", "url": "https://www.sevenhillsohio.org/fire-department", "note": "Official fire department page surfaced; official-domain terms searches did not locate site-wide content-reuse terms. This is a department-specific route lead."},
}

VENDOR_HOLDS = {
    "NEOGOV": {
        "url": "https://www.neogov.com/terms-of-use",
        "status": "permission_required_provider_terms_prohibit_automated_access",
        "note": "Terms effective 2025-08-22 prohibit bots/automated methods, including on public GovernmentJobs pages; no destination robots request or career-page access made.",
    }
}


def main() -> None:
    with CSV_PATH.open(newline="", encoding="utf-8-sig") as stream:
        reader = csv.DictReader(stream)
        rows = list(reader)
        fields = list(reader.fieldnames or [])
    for name in ("destination_terms_status", "destination_terms_evidence_url", "destination_terms_review_note"):
        if name not in fields:
            fields.append(name)

    applied = 0
    for row in rows:
        finding = REVIEWS.get(row["directory_label"])
        if not finding:
            continue
        row["destination_terms_status"] = finding["status"]
        row["destination_terms_evidence_url"] = finding["url"]
        row["destination_terms_review_note"] = finding["note"]
        if finding["status"].startswith("permission_required_"):
            row["automated_access_authorization"] = "permission_required_before_reusable_content_request"
        elif row["directory_label"] == "Cleveland":
            row["automated_access_authorization"] = "not_established_neogov_terms_hold"
        applied += 1

    with CSV_PATH.open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)

    snapshot = {
        "review_date": DATE,
        "reviewed_at_utc": datetime.now(timezone.utc).isoformat(),
        "method": "official-domain web searches and review of policy text surfaced by search; no destination, career, or job page was requested",
        "scope": "Cuyahoga County directory routes with a surfaced official-site policy/search result",
        "rows_updated": applied,
        "destination_reviews": REVIEWS,
        "vendor_terms_holds": VENDOR_HOLDS,
        "interpretation": "Privacy, public-records, disclaimer, and widget policies are not treated as content-reuse authorization. Search did not exhaustively inspect each site. Robots permission is not authorization. All automated access remains not established except explicit holds requiring permission.",
    }
    OUT_PATH.write_text(json.dumps(snapshot, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    with REGISTRY_PATH.open(newline="", encoding="utf-8-sig") as stream:
        registry_reader = csv.DictReader(stream)
        registry = list(registry_reader)
        registry_fields = list(registry_reader.fieldnames or [])
    for row in registry:
        if row["source_id"] == "cuyahoga_local_hr_directory":
            row["provenance_or_caveat"] = (
                "County directory extraction retains only labels and published URLs. Destination robots checks are preliminary. "
                "A separate official-domain policy search reviewed 48 directory destinations; see "
                "source-snapshots/cuyahoga_destination_terms_review_2026-11-05.json. Privacy/public-records policies are not reuse grants. "
                "Middleburg Heights requires express written consent before copying/data mining/robots; NEOGOV terms prohibit automated access. "
                "All 48 robots-allowed paths now have policy-search findings; 10 additional route leads are blocked or unavailable under robots/HTTP gates. "
                "No destination or job page was requested."
            )
    with REGISTRY_PATH.open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.DictWriter(stream, fieldnames=registry_fields)
        writer.writeheader()
        writer.writerows(registry)

    with LEDGER_PATH.open(newline="", encoding="utf-8-sig") as stream:
        ledger_reader = csv.DictReader(stream)
        ledger = list(ledger_reader)
        ledger_fields = list(ledger_reader.fieldnames or [])
    for row in ledger:
        if row["test_id"] == "PSJ-0222":
            row["crawl_rules_and_terms_review"] = (
                "County directory host allows the source page path. Destination robots-only checks: 58 host responses, 49 parseable "
                "(48 allowed, 1 disallowed), 8 HTTP-unavailable, 1 HTML/non-robots response; one NEOGOV host skipped under its terms gate; "
                "crawl delays found on 23 hosts. A separate official-domain search reviewed 48 destination policies; privacy, public-records, and disclaimer policies "
                "were not treated as reuse permission. Middleburg Heights has an express-consent hold; NEOGOV terms prohibit bots/automated "
                "access. All robots-allowed paths have a policy-search finding; ten additional leads remain blocked or unavailable under robots/HTTP gates. "
                "No destination/job page requested. See "
                "source-snapshots/cuyahoga_destination_terms_review_2026-11-05.json."
            )
            row["limits_or_next_action"] = (
                "Directory links remain unverified route leads. Official-domain policy search reviewed all 48 robots-allowed paths, but was not exhaustive. "
                "Middleburg Heights and Gates Mills terms restrict reuse; Parma requires express written permission for reuse/reposting/public/commercial use; "
                "NEOGOV terms prohibit automated access. Privacy/public-records/disclaimer policies do not authorize reuse. Establish "
                "destination ownership, route semantics, terms and authorization before any career/job page request. No target, career, or job page was fetched."
            )
    with LEDGER_PATH.open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.DictWriter(stream, fieldnames=ledger_fields)
        writer.writeheader()
        writer.writerows(ledger)
    print(f"Updated {applied} directory rows; wrote {OUT_PATH.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
