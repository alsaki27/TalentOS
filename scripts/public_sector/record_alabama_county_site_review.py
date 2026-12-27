#!/usr/bin/env python3
"""Save robots.txt evidence for reviewed Alabama county websites; fetch no pages."""

from __future__ import annotations

import hashlib
import json
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data/public-sector/source-snapshots"
USER_AGENT = "TalentOSPublicSectorInventory/1.0 (read-only source verification)"
SITES = {
    "bibb": "https://bibbal.com/robots.txt",
    "butler": "https://www.butlercogov.com/robots.txt",
    "blount": "https://blountcountyal.gov/robots.txt",
    "chambers": "https://chamberscountyal.gov/robots.txt",
    "geneva": "https://genevacountyal.gov/robots.txt",
    "henry": "https://www.henrycountyal.com/robots.txt",
    "jackson": "https://www.jacksoncountyal.gov/robots.txt",
    "jefferson": "https://www.jccal.org/robots.txt",
    "lauderdale": "https://www.lauderdalecountyal.gov/robots.txt",
    "limestone": "https://www.limestonecounty-al.gov/robots.txt",
    "calhoun": "https://www.calhouncounty.org/robots.txt",
    "cherokee": "https://cherokeecounty-al.gov/robots.txt",
    "cleburne": "https://cleburnecountyal.com/robots.txt",
    "coffee": "https://www.coffeecounty.us/robots.txt",
    "covington": "https://www.covingtoncountyal.gov/robots.txt",
    "dallas": "https://www.dallascounty-al.org/robots.txt",
    "elmore": "https://www.elmoreco.org/robots.txt",
    "fayette": "https://www.fayetteco.net/robots.txt",
    "franklin": "https://franklincountyal.org/robots.txt",
    "lawrence": "https://lawrencecountyal.org/robots.txt",
    "lee": "https://www.leecountyal.gov/robots.txt",
    "lowndes": "https://www.lowndes-al.gov/robots.txt",
    "macon": "https://maconalabama.com/robots.txt",
    "marengo": "https://www.marengocountyal.com/robots.txt",
    "pike": "https://www.pikecommission.com/robots.txt",
    "sumter": "https://sumtercountyal.com/robots.txt",
    "wilcox": "https://wilcoxcountyal.org/robots.txt",
    "mobile": "https://www.mobilecountyal.gov/robots.txt",
    "monroe": "https://www.monroecountyonline.com/robots.txt",
    "morgan": "https://morgancounty-al.gov/robots.txt",
    "walker": "https://www.walkercountyal.us/robots.txt",
}


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    reviewed = datetime.now(timezone.utc)
    results = []
    for index, (county, url) in enumerate(SITES.items()):
        if index:
            time.sleep(1.1)
        request = Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urlopen(request, timeout=20) as response:
                status = response.status
                body = response.read()
        except HTTPError as error:
            status = error.code
            body = error.read()
        except URLError as error:
            status = None
            body = str(error).encode("utf-8")
        destination = OUT / f"al_county_{county}_robots_2026-11-05.txt"
        destination.write_bytes(body)
        results.append({
            "county": county.title(),
            "robots_url": url,
            "http_status": status,
            "body_bytes": len(body),
            "body_sha256": hashlib.sha256(body).hexdigest(),
            "snapshot": str(destination.relative_to(ROOT)),
        })
    summary = {
        "retrieved_at_utc": reviewed.isoformat(timespec="seconds"),
        "user_agent": USER_AGENT,
        "scope": "robots.txt only; no homepage, careers page, or job feed fetched by this script",
        "requests": results,
        "permissions_note": "Robots rules do not grant permission. Terms or explicit automation authorization remain unresolved for feed collection.",
    }
    summary_path = OUT / "alabama_county_site_access_review_2026-11-05.json"
    summary_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(f"summary={summary_path.relative_to(ROOT)}")
    for row in results:
        print(f"{row['county']}: HTTP {row['http_status']}; {row['body_bytes']} bytes; SHA-256 {row['body_sha256']}")


if __name__ == "__main__":
    main()
