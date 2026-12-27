#!/usr/bin/env python3
"""Bounded, read-only probe for NYC's official Jobs NYC Postings dataset.

This script only reads the published Socrata API and writes a summary to stdout.
It does not persist posting payloads or call any TalentOS import/database code.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter


API_URL = "https://data.cityofnewyork.us/resource/kpav-sd4t.json"
USER_AGENT = "TalentOSPublicSectorInventory/1.0 (read-only source verification)"
MIN_REQUEST_INTERVAL_SECONDS = 1.1
MAX_PAGE_SIZE = 1000
MAX_PAGES = 10


def fetch_page(offset: int, limit: int) -> tuple[list[dict], int, str | None]:
    params = {"$limit": str(limit), "$offset": str(offset)}
    url = f"{API_URL}?{urllib.parse.urlencode(params)}"
    request = urllib.request.Request(
        url,
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        body = response.read()
        payload = json.loads(body)
        if not isinstance(payload, list) or any(not isinstance(row, dict) for row in payload):
            raise ValueError("Socrata response was not a JSON array of objects")
        return payload, len(body), response.headers.get("Last-Modified")


def fetch_with_backoff(offset: int, limit: int) -> tuple[list[dict], int, str | None]:
    for attempt in range(4):
        try:
            return fetch_page(offset, limit)
        except urllib.error.HTTPError as exc:
            if exc.code != 429 or attempt == 3:
                raise
            retry_after = exc.headers.get("Retry-After", "")
            try:
                wait = max(MIN_REQUEST_INTERVAL_SECONDS, float(retry_after))
            except ValueError:
                wait = MIN_REQUEST_INTERVAL_SECONDS * (2**attempt)
            time.sleep(wait)
    raise RuntimeError("unreachable retry state")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--page-size", type=int, default=MAX_PAGE_SIZE)
    parser.add_argument("--max-pages", type=int, default=3)
    args = parser.parse_args()

    if not 1 <= args.page_size <= MAX_PAGE_SIZE:
        parser.error(f"--page-size must be between 1 and {MAX_PAGE_SIZE}")
    if not 1 <= args.max_pages <= MAX_PAGES:
        parser.error(f"--max-pages must be between 1 and {MAX_PAGES}")

    rows: list[dict] = []
    page_reports: list[dict] = []
    last_modified: str | None = None
    for page in range(args.max_pages):
        if page:
            time.sleep(MIN_REQUEST_INTERVAL_SECONDS)
        offset = page * args.page_size
        batch, byte_count, modified = fetch_with_backoff(offset, args.page_size)
        last_modified = modified or last_modified
        rows.extend(batch)
        page_reports.append(
            {"offset": offset, "rows": len(batch), "bytes": byte_count}
        )
        if len(batch) < args.page_size:
            break

    id_counts = Counter(row.get("job_id", "") for row in rows)
    pair_counts = Counter(
        (row.get("job_id", ""), row.get("posting_type", "")) for row in rows
    )
    row_hashes = Counter(
        hashlib.sha256(
            json.dumps(row, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        ).hexdigest()
        for row in rows
    )

    summary = {
        "source": "NYC Open Data dataset kpav-sd4t",
        "endpoint": API_URL,
        "read_only": True,
        "pages": page_reports,
        "rows_read": len(rows),
        "distinct_job_id_values": len(id_counts),
        "duplicate_job_id_values": sum(count > 1 for count in id_counts.values()),
        "duplicate_job_id_posting_type_pairs": sum(count > 1 for count in pair_counts.values()),
        "duplicate_full_payload_groups": sum(count > 1 for count in row_hashes.values()),
        "distinct_posting_types": sorted(
            {str(row.get("posting_type", "")) for row in rows}
        ),
        "last_modified": last_modified,
        "possibly_truncated_at_page_cap": bool(
            len(page_reports) == args.max_pages
            and page_reports[-1]["rows"] == args.page_size
        ),
        "note": "Summary only; no rows saved, deduplicated, or sent to TalentOS.",
    }
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
