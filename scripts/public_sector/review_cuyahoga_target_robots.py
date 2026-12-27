"""Check robots.txt only for Cuyahoga directory target hosts.

NEOGOV/GovernmentJobs is skipped because its published terms prohibit
automated access to public-facing career pages. No destination or job page is
requested by this script, regardless of robots response.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from urllib.robotparser import RobotFileParser


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
ROWS_PATH = ROOT / "data/public-sector-coverage/staging/cuyahoga_local_hr_directory_crosswalk_2026-11-05.csv"
OUT_PATH = DATA / "source-snapshots/cuyahoga_destination_robots_review_2026-11-05.json"
DATE = "2026-11-05"
USER_AGENT = "TalentOSCoverageDiscovery/1.0"
NEOGOV_HOSTS = {"governmentjobs.com", "www.governmentjobs.com"}
DIRECTIVE_RE = re.compile(r"^\s*(user-agent|allow|disallow|crawl-delay|request-rate|sitemap)\s*:", re.I)


class AuditedRedirectHandler(HTTPRedirectHandler):
    def __init__(self) -> None:
        super().__init__()
        self.chain: list[str] = []

    def redirect_request(self, request, fp, code, message, headers, new_url):
        self.chain.append(new_url)
        if len(self.chain) > 5:
            return None
        return super().redirect_request(request, fp, code, message, headers, new_url)


def read_rows() -> list[dict[str, str]]:
    with ROWS_PATH.open(newline="", encoding="utf-8-sig") as stream:
        return list(csv.DictReader(stream))


def update_csv(path: Path, key: str, record_key: str, record: dict[str, str]) -> None:
    with path.open(newline="", encoding="utf-8-sig") as stream:
        rows = list(csv.DictReader(stream))
        fields = list(rows[0])
    found = False
    for row in rows:
        if row[key] == record_key:
            row.update(record)
            found = True
            break
    if not found:
        raise KeyError(f"Missing {key}={record_key} in {path}")
    with path.open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def sync_source_ledgers(snapshot: dict[str, object]) -> None:
    hosts = snapshot["host_results"]
    allowed = sum(host["access_for_target_path"] == "allowed_by_robots" for host in hosts)
    disallowed = sum(host["access_for_target_path"] == "disallowed_by_robots" for host in hosts)
    usable = sum(str(host["rule_status"]).startswith("parseable_http_200") for host in hosts)
    unavailable = sum(host["rule_status"] == "robots_unavailable_http_error" for host in hosts)
    html_errors = sum(host["rule_status"] == "html_error_or_nonrobots_body" for host in hosts)
    delays = sum(host["crawl_delay_seconds"] is not None for host in hosts)
    summary = (
        f"Destination robots-only checks: {len(hosts)} host responses, {usable} parseable ({allowed} allowed, "
        f"{disallowed} disallowed), {unavailable} HTTP-unavailable, {html_errors} HTML/non-robots responses; "
        f"one NEOGOV host skipped under its terms gate; crawl delays found on {delays} hosts. No destination or job page requested."
    )
    update_csv(
        DATA / "public_sector_source_registry.csv", "source_id", "cuyahoga_local_hr_directory",
        {
            "crawl_rules_status": (
                f"County directory host wildcard robots rule allows the directory path. {summary} "
                "See source-snapshots/cuyahoga_destination_robots_review_2026-11-05.json for host-level results."
            ),
            "provenance_or_caveat": (
                "The one-page county directory extraction retains only unit labels and published URLs. Destination "
                "robots checks are preliminary gates, not permission to retrieve job content; terms and employer scope "
                "remain unreviewed. No destination or job page was requested."
            ),
        },
    )
    update_csv(
        DATA / "public_sector_board_test_ledger.csv", "test_id", "PSJ-0222",
        {
            "crawl_rules_and_terms_review": (
                "County directory host allows the source page path. " + summary +
                " NEOGOV Terms of Use (effective 2025-08-22) expressly cover public-facing GovernmentJobs career pages; "
                "the NEOGOV robots URL was not requested."
            ),
            "limits_or_next_action": (
                "Of 59 noncounty leads, 48 target paths are robots-allowed, one is disallowed, nine have no usable "
                "robots policy, and one additional NEOGOV destination was held under its terms. Allowed robots results "
                "do not establish content-reuse permission. Review each destination's terms, employer scope and route "
                "semantics before any page request; no target or job page was fetched."
            ),
        },
    )


def fetch_robots(host: str, scheme: str, route_url: str) -> dict[str, object]:
    robots_url = f"{scheme}://{host}/robots.txt"
    record: dict[str, object] = {
        "host": host,
        "scheme": scheme,
        "robots_url": robots_url,
        "target_route_url": route_url,
        "requested": True,
        "http_status": None,
        "final_url": "",
        "content_type": "",
        "body_bytes": 0,
        "body_sha256": "",
        "redirect_chain": [],
        "rule_status": "robots_request_failed",
        "access_for_target_path": "no_policy_inferred",
        "crawl_delay_seconds": None,
        "request_rate": None,
        "directive_lines": [],
        "error": "",
    }
    request = Request(robots_url, headers={"User-Agent": USER_AGENT, "Accept": "text/plain,*/*;q=0.1"})
    redirect_handler = AuditedRedirectHandler()
    opener = build_opener(redirect_handler)
    try:
        response = opener.open(request, timeout=10)
    except HTTPError as exc:
        response = exc
        record["error"] = f"HTTPError {exc.code}"
    except (URLError, TimeoutError, OSError) as exc:
        record["error"] = f"{type(exc).__name__}: {str(exc)[:240]}"
        return record
    with response:
        body = response.read(256_001)
        status = getattr(response, "status", getattr(response, "code", None))
        final_url = response.geturl()
        content_type = response.headers.get("Content-Type", "")
    record.update({
        "http_status": status,
        "final_url": final_url,
        "content_type": content_type,
        "body_bytes": len(body),
        "body_sha256": hashlib.sha256(body).hexdigest(),
        "redirect_chain": redirect_handler.chain,
    })
    if len(body) > 256_000:
        record["rule_status"] = "robots_body_exceeds_capture_limit"
        return record
    text = body.decode("utf-8", "replace")
    directive_lines = [line.strip() for line in text.splitlines() if DIRECTIVE_RE.match(line)]
    record["directive_lines"] = directive_lines[:400]
    if status != 200:
        record["rule_status"] = "robots_unavailable_http_error"
        return record
    if "text/html" in content_type.lower():
        record["rule_status"] = "html_error_or_nonrobots_body"
        return record
    if not text.strip():
        record["rule_status"] = "empty_http_200_no_rules_inferred"
        record["access_for_target_path"] = "no_policy_inferred"
        return record
    if not directive_lines:
        record["rule_status"] = "no_robots_directives_found_no_rules_inferred"
        return record

    parser = RobotFileParser(robots_url)
    parser.parse(text.splitlines())
    final_host = (urlsplit(final_url).hostname or "").lower()
    record["rule_status"] = (
        "parseable_http_200_after_robots_redirect"
        if redirect_handler.chain
        else "parseable_http_200"
    )
    record["robots_redirected_cross_host"] = final_host != host.lower()
    record["access_for_target_path"] = (
        "allowed_by_robots" if parser.can_fetch(USER_AGENT, route_url) else "disallowed_by_robots"
    )
    record["crawl_delay_seconds"] = parser.crawl_delay(USER_AGENT)
    record["request_rate"] = parser.request_rate(USER_AGENT)
    return record


def main() -> None:
    arg_parser = argparse.ArgumentParser()
    arg_parser.add_argument("--sync-only", action="store_true", help="Apply an existing robots snapshot to the source ledgers without network requests")
    args = arg_parser.parse_args()
    if args.sync_only:
        snapshot = json.loads(OUT_PATH.read_text(encoding="utf-8"))
        sync_source_ledgers(snapshot)
        print("source_ledgers_synced_from_existing_snapshot=true; network_requests=0")
        return

    rows = read_rows()
    groups: dict[tuple[str, str], str] = {}
    held_hosts = set()
    for row in rows:
        if row["census_entity_type"] == "COUNTY":
            continue
        parts = urlsplit(row["published_hr_website_url"])
        host = (parts.hostname or "").lower()
        if host in NEOGOV_HOSTS:
            held_hosts.add(host)
            continue
        groups.setdefault((host, parts.scheme.lower() or "https"), row["published_hr_website_url"])

    results: dict[tuple[str, str], dict[str, object]] = {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = {
            pool.submit(fetch_robots, host, scheme, route_url): (host, scheme)
            for (host, scheme), route_url in groups.items()
        }
        for future in as_completed(futures):
            results[futures[future]] = future.result()

    for row in rows:
        if row["census_entity_type"] == "COUNTY":
            row.update({
                "destination_robots_status": "county_route_already_verified_separate_row",
                "destination_robots_url": "",
                "destination_robots_http_status": "",
                "destination_robots_body_sha256": "",
                "destination_robots_access_for_path": "not_applicable_duplicate_county_route",
                "destination_robots_crawl_delay_seconds": "",
            })
            continue
        parts = urlsplit(row["published_hr_website_url"])
        host = (parts.hostname or "").lower()
        scheme = parts.scheme.lower() or "https"
        if host in NEOGOV_HOSTS:
            row.update({
                "destination_robots_status": "skipped_neogov_terms_gate",
                "destination_robots_url": "",
                "destination_robots_http_status": "",
                "destination_robots_body_sha256": "",
                "destination_robots_access_for_path": "not_requested_terms_prohibit_automated_access",
                "destination_robots_crawl_delay_seconds": "",
            })
            continue
        result = results[(host, scheme)]
        row.update({
            "destination_robots_status": str(result["rule_status"]),
            "destination_robots_url": str(result["robots_url"]),
            "destination_robots_http_status": result["http_status"] or "",
            "destination_robots_body_sha256": str(result["body_sha256"]),
            "destination_robots_access_for_path": str(result["access_for_target_path"]),
            "destination_robots_crawl_delay_seconds": result["crawl_delay_seconds"] or "",
        })

    existing_fields = list(rows[0])
    new_fields = [
        "destination_robots_url", "destination_robots_http_status", "destination_robots_body_sha256",
        "destination_robots_access_for_path", "destination_robots_crawl_delay_seconds",
    ]
    fields = existing_fields + [field for field in new_fields if field not in existing_fields]
    with ROWS_PATH.open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)

    counts: dict[str, int] = {}
    for row in rows:
        key = row["destination_robots_status"]
        counts[key] = counts.get(key, 0) + 1
    snapshot = {
        "review_date": DATE,
        "reviewed_at_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "source_id": "cuyahoga_local_hr_directory_target_robots",
        "directory_crosswalk_file": ROWS_PATH.relative_to(ROOT).as_posix(),
        "unique_noncounty_host_count": len(groups),
        "robots_requests_made": len(results),
        "robots_requests_skipped_for_neogov_terms": len(held_hosts),
        "max_parallel_requests": 4,
        "robots_redirect_handling": "Up to five redirects are followed, including cross-host redirects; parseable redirected rules are applied to the original authority per RFC 9309 section 2.3.1.2.",
        "robots_standard_reference": "https://www.rfc-editor.org/rfc/rfc9309.html#section-2.3.1.2",
        "target_pages_requested": False,
        "job_postings_requested_or_retained": False,
        "destination_terms_reviewed": False,
        "automated_access_permission_established": False,
        "status_counts_by_directory_row": counts,
        "host_results": [results[key] for key in sorted(results)],
        "terms_gate_holds": [
            {
                "host": host,
                "url": next(row["published_hr_website_url"] for row in rows if (urlsplit(row["published_hr_website_url"]).hostname or "").lower() == host),
                "terms_url": "https://www.neogov.com/terms-of-use",
                "terms_effective_date": "2025-08-22",
                "reason": "Terms prohibit robots, spiders and other automatic methods, expressly including public-facing GovernmentJobs career pages; robots.txt was not requested.",
            }
            for host in sorted(held_hosts)
        ],
        "interpretation": "Robots-only access review. A robots allow result does not establish legal control, career-route semantics, reuse rights, or permission to request target pages. Review destination terms and employer scope before any further request.",
    }
    OUT_PATH.write_text(json.dumps(snapshot, indent=2) + "\n", encoding="utf-8")
    sync_source_ledgers(snapshot)
    print(f"noncounty_rows={len([r for r in rows if r['census_entity_type'] != 'COUNTY'])}")
    print(f"unique_hosts={len(groups) + len(held_hosts)} robots_requests={len(results)} neogov_terms_holds={len(held_hosts)}")
    print(f"row_status_counts={counts}")
    print(f"snapshot={OUT_PATH.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
