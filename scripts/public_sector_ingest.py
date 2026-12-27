#!/usr/bin/env python3
"""Public-sector job boards -> Job CEO, in the same way as actalent_ingest.py.

The sources are listed in public_sector_sources.json. Each "kind" is one board
platform with two steps: list(source) yields a stub per posting (id, title,
url), and detail(source, stub) returns the full posting. As for Actalent, a
posting's page is fetched only when its id is new and its title passes the
shared role-group keywords.

Each source posts under its own raw.source, "publicsector-<id>".
The USAJOBS source needs USAJOBS_API_KEY and USAJOBS_EMAIL (the address the key
was registered with) and is skipped without them.

Environment: INGEST_SECRET (required unless --dry-run), BASE_URL.
"""

from __future__ import annotations

import argparse
import io
import json
import os
import re
import sys
import time
from datetime import date, datetime
from typing import Any, Dict, Iterator, List, Optional
from urllib.parse import parse_qs, unquote, urljoin, urlsplit
from urllib.robotparser import RobotFileParser

import requests

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from agency_sources_common import (  # noqa: E402
    USER_AGENT,
    FetchError,
    extract_json_ld_jobposting,
    fetch_effective_keywords,
    fetch_seen_external_ids,
    get_role_group_ids,
    html_to_text,
    http_get,
    job_title_matches,
    post_jobs_in_batches,
    resolve_base_url,
)

SOURCES_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "public_sector_sources.json")

Source = Dict[str, Any]
Stub = Dict[str, Any]

# Sentences copied into raw.eligibility_text, so matching can see them as written.
_ELIGIBILITY_RE = re.compile(r"citizen|security clearance|residen(?:t|cy)|authorized to work|sponsorship", re.IGNORECASE)


# ─── Fetching ────────────────────────────────────────────────────────────────

_robots: Dict[str, RobotFileParser] = {}


def allowed_by_robots(url: str) -> bool:
    """Re-checked on every run, so a board that later closes a path is left alone."""
    parts = urlsplit(url)
    origin = f"{parts.scheme}://{parts.netloc}"
    if origin not in _robots:
        parser = RobotFileParser()
        # No robots.txt (404) means no restrictions; a refusal or server error stops the source.
        resp = http_get(f"{origin}/robots.txt", timeout=30, allow_statuses={404, 410})
        parser.parse(resp.text.splitlines() if resp.status_code == 200 else [])
        _robots[origin] = parser
    return _robots[origin].can_fetch(USER_AGENT, url)


def fetch(source: Source, url: str):
    if not allowed_by_robots(url):
        raise FetchError(f"robots.txt disallows {url}")
    time.sleep(source.get("delay", 1))
    return http_get(url)


def check_complete(seen: int, total: int) -> None:
    """A board that stops early must fail the run, not pass with part of its list."""
    if seen < total * 0.95:
        raise FetchError(f"the list stopped at {seen} of {total} postings")


def text_of(fragment: str) -> str:
    return " ".join(html_to_text(fragment or "").split())


def parse_date(value: str) -> Optional[str]:
    value = (value or "").strip()
    for fmt, length in (("%Y-%m-%d", 10), ("%m/%d/%Y", 10), ("%m/%d/%y", 8), ("%d-%b-%Y", 11), ("%a %b %d %H:%M:%S UTC %Y", 28)):
        try:
            return datetime.strptime(value[:length], fmt).date().isoformat()
        except ValueError:
            continue
    return None


# ─── SAP SuccessFactors (AR, FL, VT) ─────────────────────────────────────────


def successfactors_list(source: Source) -> Iterator[Stub]:
    start, count = 0, 0
    while True:
        html = fetch(source, f"{source['base']}/search/?q=&sortColumn=referencedate&sortDirection=desc&startrow={start}").text
        rows = re.findall(r'<tr class="data-row">(.*?)</tr>', html, re.DOTALL)
        total = re.search(r'paginationLabel"[^>]*>.*?of <b>([\d,]+)</b>', html, re.DOTALL)
        for row in rows:
            link = re.search(r'<a href="(/job/[^"]+/(\d+)/)" class="jobTitle-link">(.*?)</a>', row, re.DOTALL)
            if not link:
                continue
            location = re.search(r'<span class="jobLocation">\s*([^<]+)', row)
            yield {"id": link.group(2), "url": source["base"] + link.group(1), "title": text_of(link.group(3)),
                   "location": text_of(location.group(1)) if location else ""}
        start += len(rows)
        count = int(total.group(1).replace(",", "")) if total else count  # a broken page has no total
        if not rows or start >= count:
            check_complete(start, count)
            return


def successfactors_detail(source: Source, stub: Stub) -> Stub:
    html = fetch(source, stub["url"]).text
    start = re.search(r'<span[^>]*class="jobdescription"[^>]*>', html)
    if not start:
        raise FetchError(f"no description found at {stub['url']}")
    # The description holds nested spans, so walk to the matching close tag.
    depth, end = 1, len(html)
    for tag in re.finditer(r"<(/?)span\b[^>]*>", html[start.end():]):
        depth += -1 if tag.group(1) else 1
        if depth == 0:
            end = start.end() + tag.start()
            break
    description = html_to_text(html[start.end():end])
    posted = re.search(r'itemprop="datePosted" content="([^"]+)"', html)
    closing = re.search(r"(?:Posting Closing Date|Application Deadline Date)\s*:\s*(\d{1,2}/\d{1,2}/\d{4})", description)
    return {**stub, "description": description,
            "posted_at": parse_date(posted.group(1)) if posted else None,
            "closing_date": parse_date(closing.group(1)) if closing else None}


# ─── PageUp / Clinch (AZ, VA) ────────────────────────────────────────────────


def pageup_list(source: Source) -> Iterator[Stub]:
    seen: set = set()
    total = 0
    for page in range(1, 500):
        for attempt in (1, 2, 3):
            html = fetch(source, f"{source['base']}/jobs/search?page={page}").text
            links = re.findall(r'<a id="link_job_title[^"]*"[^>]*?href="([^"]+)"[^>]*>(.*?)</a>', html, re.DOTALL)
            if links or len(seen) >= total * 0.95:
                break
            time.sleep(30)  # a page with no rows before the end has been seen on a busy board
        count = re.search(r"Displaying.{0,80}?of\s*<b>([\d,]+)</b>", html, re.DOTALL)
        total = int(count.group(1).replace(",", "")) if count else total
        new = [(u, t) for u, t in links if u not in seen]
        if not new:
            break
        for url, title in new:
            seen.add(url)
            yield {"id": url.rstrip("/").rsplit("/", 1)[-1][-120:], "url": url, "title": text_of(title)}
    check_complete(len(seen), total)


def jsonld_detail(source: Source, stub: Stub) -> Stub:
    html = fetch(source, stub["url"]).text
    # JobAps leaves raw newlines inside JSON strings, which strict JSON rejects.
    posting = extract_json_ld_jobposting(re.sub(r"[\r\n\t]+", " ", html))
    if not posting:
        raise FetchError(f"no JobPosting data at {stub['url']}")
    location = posting.get("jobLocation") or {}
    location = location[0] if isinstance(location, list) and location else location
    address = (location.get("address") if isinstance(location, dict) else None) or {}
    organisation = posting.get("hiringOrganization") or {}
    city = str(address.get("addressLocality") or "").strip() if isinstance(address, dict) else ""
    return {**stub,
            "title": str(posting.get("title") or stub["title"]).strip(),
            "company": organisation.get("name") if isinstance(organisation, dict) else None,
            "city": city,
            "location": stub.get("location") or city or (location.get("name") if isinstance(location, dict) else ""),
            "description": html_to_text(str(posting.get("description") or "")),
            "employment_type": posting.get("employmentType"),
            "posted_at": parse_date(str(posting.get("datePosted") or "")),
            "closing_date": parse_date(str(posting.get("validThrough") or ""))}


# ─── JobAps (CT, MD) ─────────────────────────────────────────────────────────


def jobaps_list(source: Source) -> Iterator[Stub]:
    html = re.sub(r"<!--.*?-->", "", fetch(source, source["base"]).text, flags=re.DOTALL)
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", html, re.DOTALL):
        link = re.search(r'<a href="([^"]*bulpreview\.asp\?b=[^"]*)" class="JobTitle"[^>]*>(.*?)</a>', row, re.DOTALL)
        if not link:
            continue
        url = urljoin(source["base"], link.group(1).replace("&amp;", "&"))
        query = parse_qs(urlsplit(url).query)
        ident = "-".join(query.get(k, [""])[0] for k in ("R1", "R2", "R3"))
        location = re.search(r'<td[^>]*class="[^"]*\bLocs\b[^"]*"[^>]*>(.*?)</td>', row, re.DOTALL)
        yield {"id": ident, "url": url, "title": text_of(link.group(2)),
               "location": text_of(location.group(1)) if location else ""}


# ─── New York State ──────────────────────────────────────────────────────────


def statejobsny_list(source: Source) -> Iterator[Stub]:
    html = fetch(source, source["base"] + "vacancyTable.cfm").text
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", html, re.DOTALL):
        link = re.search(r'href="vacancyDetailsView\.cfm\?id=(\d+)"[^>]*>(.*?)</a>', row, re.DOTALL)
        cells = [text_of(c) for c in re.findall(r"<td[^>]*>(.*?)</td>", row, re.DOTALL)]
        if not link or len(cells) < 7:
            continue
        yield {"id": link.group(1), "url": f"{source['base']}vacancyDetailsView.cfm?id={link.group(1)}",
               "title": text_of(link.group(2)), "posted_at": parse_date(cells[3]), "closing_date": parse_date(cells[4]),
               "company": f"New York State {cells[5]}", "location": f"{cells[6]} County" if cells[6] else ""}


def statejobsny_detail(source: Source, stub: Stub) -> Stub:
    html = fetch(source, stub["url"]).text
    pairs = {text_of(k).rstrip(":"): html_to_text(v) for k, v in re.findall(
        r'<span class="leftCol"[^>]*>(.*?)</span>\s*<span class="rightCol"[^>]*>(.*?)</span>', html, re.DOTALL)}
    parts = [f"{k}:\n{pairs[k]}" for k in ("Duties Description", "Minimum Qualifications", "Additional Comments") if pairs.get(k)]
    if not parts:
        raise FetchError(f"no description found at {stub['url']}")
    return {**stub, "description": "\n\n".join(parts), "city": pairs.get("City", ""),
            "location": pairs.get("City") or stub["location"]}


# ─── Texas school districts (TASA Career Center) ─────────────────────────────


def tasa_list(source: Source) -> Iterator[Stub]:
    skip, total = 0, 1
    while skip < total:
        html = fetch(source, source["base"] + (f"job_list.php?skip={skip}" if skip else "job_list.php")).text
        count = re.search(r"Record \d+[^<]*? of (\d+)", html)
        total = int(count.group(1)) if count else 0
        found = 0
        for row in re.findall(r"<tr>(.*?)</tr>", html, re.DOTALL):
            link = re.search(r"job_listing\.php\?id=(\d+)", row)
            # Each cell repeats its column name in <b> for narrow screens.
            cells = [text_of(re.sub(r"<b>(?:ESC|District/Employer|Position|Title|Posted)</b>", "", c))
                     for c in re.findall(r"<td[^>]*>(.*?)</td>", row, re.DOTALL)]
            if not link or len(cells) < 5:
                continue
            found += 1
            yield {"id": link.group(1), "url": f"{source['base']}job_listing.php?id={link.group(1)}",
                   "company": cells[1], "title": cells[3] or cells[2], "posted_at": parse_date(cells[4])}
        if not found:
            break
        skip += found
    check_complete(skip, total)


def tasa_detail(source: Source, stub: Stub) -> Stub:
    html = fetch(source, stub["url"]).text
    pairs = {text_of(k).rstrip(":"): html_to_text(v) for k, v in re.findall(
        r"<tr[^>]*>\s*<td[^>]*>\s*<strong>(.*?)</strong>\s*</td>\s*<td[^>]*>(.*?)</td>", html, re.DOTALL)}
    parts = [f"{k}:\n{pairs[k]}" for k in ("Description/Notes", "Qualifications", "Salary Range", "Benefits", "How To Apply") if pairs.get(k)]
    if not parts:
        raise FetchError(f"no description found at {stub['url']}")
    return {**stub, "description": "\n\n".join(parts), "closing_date": parse_date(pairs.get("Deadline", "")),
            "location": stub["company"]}


# ─── Texas county sites that post each opening as a PDF ──────────────────────


def county_pdf_list(source: Source) -> Iterator[Stub]:
    html = fetch(source, source["base"]).text
    section = source.get("section")
    if section:
        # e.g. Guadalupe lists openings under "Job Postings" and standing role
        # descriptions, which are not openings, under "Job Descriptions".
        html = "".join(re.findall(rf"{section}</(.*?)(?=Job Descriptions</|$)", html, re.DOTALL))
    seen: set = set()
    for href, label in re.findall(r'<a\b[^>]*?href="([^"]+)"[^>]*>(.*?)</a>', html, re.DOTALL):
        url = urljoin(source["base"], href.replace("&amp;", "&")).replace(" ", "%20")
        path = urlsplit(url).path
        name = unquote(path.rsplit("/", 1)[-1])
        if not re.search(r"[._]pdf$", path, re.IGNORECASE) or urlsplit(url).netloc != urlsplit(source["base"]).netloc:
            continue
        title = re.sub(r"(?i)[._]pdf$|\bjob (?:posting|post)\b|\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b", "", text_of(label)).strip(" -")
        if title.lower() in ("", "here"):
            title = re.sub(r"(?i)[._]pdf$|\bjob (?:posting|post)\b", "", name).strip(" -")
        if url in seen or re.search(r"(?i)application|job description", f"{title} {name}"):
            continue
        seen.add(url)
        yield {"id": re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-"), "url": url, "title": title,
               "location": source["county"]}


def county_pdf_detail(source: Source, stub: Stub) -> Stub:
    from pypdf import PdfReader  # only these sources need it

    text = "\n".join(page.extract_text() or "" for page in PdfReader(io.BytesIO(fetch(source, stub["url"]).content)).pages)
    text = "\n".join(line.strip() for line in text.splitlines() if line.strip())
    if len(text) < 100:
        raise FetchError(f"no readable text (a scanned image?) at {stub['url']}")
    return {**stub, "description": text}


# ─── APIs that return the full posting in the list (NYC, USAJOBS) ────────────


def nyc_list(source: Source) -> Iterator[Stub]:
    seen: set = set()
    offset = 0
    while True:
        rows = fetch(source, f"{source['base']}?posting_type=External&$limit=1000&$offset={offset}"
                             "&$order=posting_date%20DESC,job_id").json()
        for r in rows:
            ident = str(r.get("job_id") or "")
            if not ident or ident in seen:
                continue
            seen.add(ident)
            parts = [f"{label}:\n{r[key]}" for label, key in (
                ("Description", "job_description"), ("Minimum qualifications", "minimum_qual_requirements"),
                ("Preferred skills", "preferred_skills"), ("Residency", "residency_requirement"),
                ("To apply", "to_apply")) if r.get(key)]
            salary = "-".join(str(r[k]) for k in ("salary_range_from", "salary_range_to") if r.get(k))
            # The dataset publishes no per-job page, so the link is the public record itself.
            yield {"id": ident, "url": f"{source['base']}?job_id={ident}", "title": r.get("business_title", ""),
                   "company": f"City of New York - {r.get('agency', '').title()}", "location": r.get("work_location", ""),
                   "city": "New York", "description": "\n\n".join(parts),
                   "salary_range": f"USD {salary} {r.get('salary_frequency', '')}".strip() if salary else None,
                   "posted_at": parse_date(str(r.get("posting_date") or "")),
                   "closing_date": parse_date(str(r.get("post_until") or ""))}
        if len(rows) < 1000:
            return
        offset += 1000


def usajobs_list(source: Source) -> Iterator[Stub]:
    headers = {"User-Agent": os.environ["USAJOBS_EMAIL"], "Authorization-Key": os.environ["USAJOBS_API_KEY"]}
    page = 1
    while True:
        time.sleep(source.get("delay", 1))
        resp = requests.get(source["base"], headers=headers, timeout=90,
                            params={"ResultsPerPage": 500, "Page": page, "Fields": "Full", "DatePosted": 7})
        resp.raise_for_status()
        items = resp.json().get("SearchResult", {}).get("SearchResultItems", [])
        for item in items:
            d = item.get("MatchedObjectDescriptor") or {}
            details = (d.get("UserArea") or {}).get("Details") or {}
            duties = details.get("MajorDuties") or ""
            duties = "\n".join(duties) if isinstance(duties, list) else duties
            parts = [p for p in (details.get("JobSummary"), duties, d.get("QualificationSummary"),
                                 details.get("Requirements")) if p]
            places = [p for p in d.get("PositionLocation", []) if p.get("CountryCode") == "United States"]
            if not places:
                continue
            pay = (d.get("PositionRemuneration") or [{}])[0]
            apply_urls = d.get("ApplyURI") or []
            yield {"id": str(item.get("MatchedObjectId")), "url": d.get("PositionURI", ""),
                   "apply_url": apply_urls[0] if apply_urls else None, "title": d.get("PositionTitle", ""),
                   "company": d.get("OrganizationName"), "location": d.get("PositionLocationDisplay", ""),
                   "state": places[0].get("CountrySubDivisionCode", ""), "city": places[0].get("CityName", ""),
                   "description": html_to_text("\n\n".join(parts)),
                   "salary_range": f"USD {pay.get('MinimumRange')}-{pay.get('MaximumRange')} {pay.get('RateIntervalCode', '')}".strip()
                   if pay.get("MinimumRange") else None,
                   "posted_at": parse_date(str(d.get("PublicationStartDate") or "")),
                   "closing_date": parse_date(str(d.get("ApplicationCloseDate") or ""))}
        if len(items) < 500:
            return
        page += 1


KINDS = {
    "successfactors": (successfactors_list, successfactors_detail),
    "pageup": (pageup_list, jsonld_detail),
    "jobaps": (jobaps_list, jsonld_detail),
    "statejobsny": (statejobsny_list, statejobsny_detail),
    "tasa": (tasa_list, tasa_detail),
    "county_pdf": (county_pdf_list, county_pdf_detail),
    "nyc": (nyc_list, None),
    "usajobs": (usajobs_list, None),
}


# ─── Payload and run ─────────────────────────────────────────────────────────


def build_payload(source: Source, stub: Stub) -> Dict[str, Any]:
    description = (stub.get("description") or "").strip()
    state = stub.get("state") or source["state"]
    place = re.sub(rf",\s*(?:{state}|US)\b.*$", "", stub.get("location") or "") if state else (stub.get("location") or "")
    location = ", ".join(p for p in (place.strip(), state, "USA") if p)
    eligibility = [s.strip() for s in re.split(r"(?<!U\.S\.)(?<=[.!?])\s+|\n", description) if _ELIGIBILITY_RE.search(s)]
    raw = {
        "source": f"publicsector-{source['id']}",
        "public_sector": True,
        "apply_url": stub.get("apply_url") or stub["url"],
        "country": "US",
        "state": state or None,
        "city": stub.get("city") or None,
        "location_text": stub.get("location") or None,
        "posted_at": stub.get("posted_at"),
        "closing_date": stub.get("closing_date"),
        "employment_type": stub.get("employment_type"),
        "salary_range": stub.get("salary_range"),
        "eligibility_text": eligibility[:8] or None,
    }
    return {
        "title": stub["title"],
        "company": stub.get("company") or source["employer"],
        "location": location,
        "source_url": stub["url"],
        "external_job_id": stub["id"],
        "snippet": description[:300] or None,
        "description_text": description or None,
        "raw": raw,
    }


def run_source(source: Source, args, base_url: str, secret: str) -> bool:
    """Returns False when the source failed. One source never stops another."""
    name = f"publicsector-{source['id']}"
    list_jobs, detail = KINDS[source["kind"]]
    keywords = fetch_effective_keywords(base_url, secret or "unused-in-dry-run", args.role_group)
    seen = fetch_seen_external_ids(base_url, secret or "unused-in-dry-run", name)

    listed, errors, jobs = 0, 0, []
    for stub in list_jobs(source):
        listed += 1
        if stub["id"].lower() in seen or not (args.all_titles or job_title_matches(stub["title"], keywords)):
            continue
        if args.limit and len(jobs) >= args.limit:
            continue
        try:
            full = detail(source, stub) if detail else stub
        except FetchError as exc:
            errors += 1
            print(f"  [error] {name} {stub['id']}: {exc}")
            continue
        if full.get("closing_date") and full["closing_date"] < date.today().isoformat():
            continue
        if not full.get("description"):
            errors += 1
            print(f"  [error] {name} {stub['id']}: empty description")
            continue
        jobs.append(build_payload(source, full))

    print(f"[{name}] listed={listed}, to_send={len(jobs)}, errors={errors}")
    if listed == 0 and source["kind"] != "usajobs":
        print(f"::error::[{name}] the board listed no postings, so its page layout has probably changed")
        return False
    if errors and not jobs:
        print(f"::error::[{name}] every posting that was tried failed")
        return False
    if not jobs:
        return True
    result = post_jobs_in_batches(jobs, base_url=base_url, ingest_secret=secret, dry_run=args.dry_run)
    return not result["failed_batches"]


def main() -> None:
    with open(SOURCES_FILE, encoding="utf-8") as handle:
        sources = json.load(handle)["sources"]

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", default="all", choices=["all", *[s["id"] for s in sources]])
    parser.add_argument("--role-group", default="all", choices=["all", *get_role_group_ids()])
    parser.add_argument("--all-titles", action="store_true", help="Skip the title keyword filter.")
    parser.add_argument("--limit", type=int, default=0, help="Most postings to send per source.")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    secret = os.environ.get("INGEST_SECRET", "")
    if not args.dry_run and not secret:
        sys.exit("ERROR: INGEST_SECRET is required unless --dry-run is set.")
    base_url = resolve_base_url()

    failed = []
    for source in sources:
        if args.source not in ("all", source["id"]):
            continue
        if source["kind"] == "usajobs" and not (os.environ.get("USAJOBS_API_KEY") and os.environ.get("USAJOBS_EMAIL")):
            print("[publicsector-usajobs] skipped: USAJOBS_API_KEY and USAJOBS_EMAIL are not set")
            continue
        try:
            if not run_source(source, args, base_url, secret):
                failed.append(source["id"])
        except Exception as exc:  # noqa: BLE001 — report it and go on to the next board
            print(f"::error::[publicsector-{source['id']}] {type(exc).__name__}: {exc}")
            failed.append(source["id"])

    if failed:
        sys.exit(f"Failed sources: {', '.join(failed)}")


if __name__ == "__main__":
    main()
