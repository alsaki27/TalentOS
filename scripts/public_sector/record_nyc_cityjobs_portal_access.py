#!/usr/bin/env python3
"""Save NYC City Jobs robots evidence without requesting job-search pages."""

from __future__ import annotations

import hashlib
import json
import urllib.request
import urllib.robotparser
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / "data/public-sector/source-snapshots"
ROBOTS_URL = "https://cityjobs.nyc.gov/robots.txt"
USER_AGENT = "TalentOSPublicSectorInventory/1.0 (read-only source verification)"
PORTAL_URL = "https://cityjobs.nyc.gov/"
DETAIL_EXAMPLE_URL = "https://cityjobs.nyc.gov/job/staff-designer-civic-engagement-in-manhattan-jid-48716"
SEARCH_ROUTE_EXAMPLE = "https://cityjobs.nyc.gov/jobs?job_id=808403"
TERMS_URL = "https://www.nyc.gov/main/terms-of-use"
PORTAL_TERMS_URL = "https://www.nyc.gov/jobs/terms.page"
FAQ_URL = "https://www.nyc.gov/jobs/faqs.page"


def main() -> None:
    request = urllib.request.Request(ROBOTS_URL, headers={"User-Agent": USER_AGENT, "Accept": "text/plain"})
    with urllib.request.urlopen(request, timeout=30) as response:
        if response.status != 200:
            raise RuntimeError(f"Unexpected robots status {response.status}")
        body = response.read()
        status = response.status
    text = body.decode("utf-8", "replace")
    parser = urllib.robotparser.RobotFileParser()
    parser.set_url(ROBOTS_URL)
    parser.parse(text.splitlines())
    allowed = {
        "portal_homepage": parser.can_fetch(USER_AGENT, PORTAL_URL),
        "known_posting_detail_route": parser.can_fetch(USER_AGENT, DETAIL_EXAMPLE_URL),
        "job_search_query_route": parser.can_fetch(USER_AGENT, SEARCH_ROUTE_EXAMPLE),
    }
    if allowed["job_search_query_route"]:
        raise RuntimeError("Expected robots to block the /jobs?* search route")
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    retrieved = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    suffix = retrieved[:10]
    robots_path = OUT_DIR / f"cityjobs_nyc_robots_{suffix}.txt"
    robots_path.write_bytes(body)
    summary = {
        "retrieved_at_utc": retrieved,
        "robots_url": ROBOTS_URL,
        "http_status": status,
        "robots_body_sha256": hashlib.sha256(body).hexdigest(),
        "robots_body_bytes": len(body),
        "user_agent": USER_AGENT,
        "path_checks": allowed,
        "known_detail_example_url": DETAIL_EXAMPLE_URL,
        "terms_url": TERMS_URL,
        "account_terms_url": PORTAL_TERMS_URL,
        "official_faq_url": FAQ_URL,
        "scope_limit": "Only robots.txt was fetched. No cityjobs search or posting page was requested by this script.",
        "robots_snapshot": str(robots_path.relative_to(ROOT)),
    }
    summary_path = OUT_DIR / f"cityjobs_nyc_access_review_{suffix}.json"
    summary_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
