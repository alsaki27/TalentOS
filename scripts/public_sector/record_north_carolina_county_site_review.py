#!/usr/bin/env python3
"""Save robots.txt evidence for three NC county-site leads; fetch no pages."""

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
    "beaufort": "https://www.beaufortcountync.gov/robots.txt",
    "clay": "https://www.clayconc.com/robots.txt",
    "tyrrell": "https://tyrrellcounty.org/robots.txt",
}


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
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
        destination = OUT / f"nc_county_{county}_robots_2026-11-05.txt"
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
        "retrieved_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "user_agent": USER_AGENT,
        "scope": "robots.txt only; no homepage, careers page, or job feed fetched by this script",
        "requests": results,
        "permissions_note": "Robots rules do not grant permission. Terms or explicit automation authorization remain unresolved for feed collection.",
    }
    summary_path = OUT / "north_carolina_county_site_access_review_2026-11-05.json"
    summary_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(f"summary={summary_path.relative_to(ROOT)}")
    for row in results:
        print(f"{row['county']}: HTTP {row['http_status']}; {row['body_bytes']} bytes; SHA-256 {row['body_sha256']}")


if __name__ == "__main__":
    main()
