#!/usr/bin/env python3
"""Public-sector job boards -> Job CEO, in the same way as actalent_ingest.py.

The sources are listed in public_sector_sources.json. Each "kind" is one board
platform with two steps: list(source) yields a stub per posting (id, title,
url), and detail(source, stub) returns the full posting. A posting's page is
fetched only when its id is new and its title could fit.

--match decides what fits:
  fields (default)  the fields and states of the candidates being placed now, from
                    GET /api/job-ceo/active-fields (totals only), matched the way
                    the job pool does it. A posting that needs a security
                    clearance, or that only a U.S. citizen may take, is left
                    out. Kept postings are marked prematched, so Job CEO's
                    OSP/fiber/GIS/CAD check does not drop them.
  titles            the role-group keywords only, as for Actalent.
Everything that fits is sent. --limit can cap a run, taking sources and fields in turn.

Each source posts under its own raw.source, "publicsector-<id>".
The USAJOBS source needs USAJOBS_API_KEY and USAJOBS_EMAIL (the address the key
was registered with) and is skipped without them.

Environment: INGEST_SECRET (required unless --dry-run), BASE_URL.
"""

from __future__ import annotations

import argparse
import collections
import io
import itertools
import json
import os
import re
import sys
import time
from datetime import date, datetime
from pathlib import Path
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
from job_pool.inflow import _NOT_FOR_US  # noqa: E402  (internships, faculty posts)
from job_pool.match import Profile, evaluate, load_profiles  # noqa: E402
from job_pool.boards import request_json  # noqa: E402  (paces Workday, honours Retry-After)
from job_pool.pool import region_code  # noqa: E402

SOURCES_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "public_sector_sources.json")
FIELDS_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "job_pool", "fields.json")
# Most postings read per posting wanted, so a run of poor matches cannot go on all day.
READS_PER_SEND = 4
SEND_EVERY = 25  # matches held back before they are sent
LIST_MINUTES = 40  # longest one board may take to list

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
        if not rows:  # Illinois shows tiles instead of a table
            rows = re.findall(r'<li class="job-tile\b(.*?)(?=<li class="job-tile\b|</ul>)', html, re.DOTALL)
            total = total or re.search(r'tile-search-results-label">Showing [\d,]+ to [\d,]+ of ([\d,]+)', html)
        for row in rows:
            link = re.search(r'<a\b[^>]*?href="(/job/[^"]+/(\d+)/)"[^>]*>(.*?)</a>', row, re.DOTALL)
            if not link:
                continue
            location = (re.search(r'<span class="jobLocation">\s*([^<]+)', row)
                        or re.search(r'section-location-value">\s*([^<]+)', row))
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
        for wait in (30, 120, 300, 0):
            html = fetch(source, f"{source['base']}/jobs/search?page={page}").text
            links = re.findall(r'<a id="link_job_title[^"]*"[^>]*?href="([^"]+)"[^>]*>(.*?)</a>', html, re.DOTALL)
            if links or (total and len(seen) >= total * 0.95):
                break
            time.sleep(wait)  # a busy board answers with no rows for a while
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
        time.sleep(30)  # a busy board has answered with an empty page
        posting = extract_json_ld_jobposting(re.sub(r"[\r\n\t]+", " ", fetch(source, stub["url"]).text))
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


# Where CIRA, which hosts many Texas county sites, keeps some of their uploads.
_CIRA_UPLOADS = "newtools.cira.state.tx.us"
# Link text that names no job, so the file name has to.
_NO_TITLE = re.compile(r"(?i)^(?:(?:click )?here|link|view|pdf|description of .*)?$")


def county_pdf_title(label: str, name: str) -> str:
    clean = (r"(?i)[._]pdf$|\bjob (?:posting|post|description)\b|^\d{8}\b|\b\d{4}-\d{2}-\d{2}\b"
             r"|\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b|\bposition$")
    title = re.sub(clean, "", label).strip(" -")
    if _NO_TITLE.match(title):
        title = re.sub(clean, "", re.sub(r"(?i)[._]pdf$", "", name)).strip(" -")
    return " ".join(title.split())


def county_pdf_list(source: Source) -> Iterator[Stub]:
    html = fetch(source, source["base"]).text
    section = source.get("section")
    if section:
        # e.g. Guadalupe lists openings under "Job Postings" and standing role
        # descriptions, which are not openings, under "Job Descriptions".
        html = "".join(re.findall(rf"{section}</(.*?)(?=Job Descriptions</|$)", html, re.DOTALL))
    # On some sites the file linked for an opening is its job description.
    skip = r"(?i)application" if source.get("posts_descriptions") else r"(?i)application|job description"
    hosts = {urlsplit(source["base"]).netloc, _CIRA_UPLOADS}
    seen: set = set()
    for href, label in re.findall(r'<a\b[^>]*?href="([^"]+)"[^>]*>(.*?)</a>', html, re.DOTALL):
        url = urljoin(source["base"], href.replace("&amp;", "&")).replace(" ", "%20")
        path = urlsplit(url).path
        name = unquote(path.rsplit("/", 1)[-1])
        if not re.search(r"[._]pdf$", path, re.IGNORECASE) or urlsplit(url).netloc not in hosts:
            continue
        title = county_pdf_title(text_of(label), name)
        if not title or url in seen or re.search(skip, f"{title} {name}"):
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


# ─── Workday (NC, NE) ────────────────────────────────────────────────


def workday_list(source: Source) -> Iterator[Stub]:
    host, api = workday_urls(source)
    offset, total = 0, 0
    while True:
        url = f"{api}/jobs"
        if not allowed_by_robots(url):
            raise FetchError(f"robots.txt disallows {url}")
        data = request_json("POST", url, json={"appliedFacets": {}, "limit": 20, "offset": offset, "searchText": ""})
        total = data.get("total") or total  # only the first page reports it
        postings = data.get("jobPostings") or []
        for job in postings:
            path = job.get("externalPath")
            if path:
                yield {"id": path.rstrip("/").rsplit("/", 1)[-1][-120:], "url": source["base"] + path,
                       "path": path, "title": job.get("title", ""), "location": job.get("locationsText", "")}
        offset += len(postings)
        if not postings or offset >= total:
            check_complete(offset, total)
            return


def workday_detail(source: Source, stub: Stub) -> Stub:
    url = workday_urls(source)[1] + stub["path"]
    if not allowed_by_robots(url):
        raise FetchError(f"robots.txt disallows {url}")
    info = request_json("GET", url).get("jobPostingInfo") or {}
    return {**stub, "description": html_to_text(info.get("jobDescription") or ""),
            "location": info.get("location") or stub.get("location", ""),
            "posted_at": parse_date(str(info.get("startDate") or "")),
            "closing_date": parse_date(str(info.get("endDate") or "")),
            "employment_type": info.get("timeType")}


def workday_urls(source: Source) -> tuple:
    """(site root, API root) from a career site address."""
    parts = urlsplit(source["base"])
    tenant = parts.netloc.split(".")[0]
    origin = f"{parts.scheme}://{parts.netloc}"
    return origin, f"{origin}/wday/cxs/{tenant}/{parts.path.strip('/')}"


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
    "workday": (workday_list, workday_detail),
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
    eligibility = [s.strip() for s in _SENTENCE_END.split(description) if _ELIGIBILITY_RE.search(s)]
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


# The two things that rule a posting out: it needs a security clearance, or only a
# U.S. citizen may be hired. Citizens and permanent residents are both placed, so
# wording that also lets a permanent resident apply, or asks for residency in a
# state, does not count.
_CLEARANCE = re.compile(r"(?:security|secret|ts/sci|dod|doe [ql]) clearance|\bts/sci\b", re.IGNORECASE)
_NO_CLEARANCE = re.compile(r"\bno (?:\w+ )?clearance|clearance (?:is )?not (?:required|needed)"
                           r"|not require[^.]{0,30}clearance", re.IGNORECASE)
_CITIZEN_ONLY = re.compile(
    r"(?:must be|requires?|required to be|only) (?:a |an )?(?:u\.?s\.?|united states) citizen"
    r"|(?:u\.?s\.?|united states) citizenship (?:is )?(?:a )?requir"
    r"|(?:u\.?s\.?|united states) citizens only|citizenship is (?:a )?requir", re.IGNORECASE)
_OTHERS_TOO = re.compile(r"permanent resident|green card|non-?citizen|work authori[sz]ation"
                         r"|lawfully authori[sz]ed|(?:authori[sz]ed|authori[sz]ation|eligible|eligibility|permitted) to (?:legally )?work", re.IGNORECASE)
_SENTENCE_END = re.compile(r"(?<!U\.S\.)(?<=[.!?])\s+|\n")


def ruled_out(text: str) -> bool:
    """True when some sentence asks for a clearance or for U.S. citizens alone."""
    for sentence in _SENTENCE_END.split(text):
        if _CITIZEN_ONLY.search(sentence) and not _OTHERS_TOO.search(sentence):
            return True
        if _CLEARANCE.search(sentence) and not _NO_CLEARANCE.search(sentence):
            # "A clearance is preferred" asks for nothing.
            if re.search(r"requir|must", sentence, re.IGNORECASE) or not re.search(
                    r"prefer|desir|a plus", sentence, re.IGNORECASE):
                return True
    return False


def fetch_active_fields(base_url: str, secret: str) -> Dict[str, Any]:
    """Totals about the candidates being placed. No fallback: without them nothing
    is known to be wanted, so the run fails and sends nothing."""
    resp = requests.get(f"{base_url}/api/job-ceo/active-fields",
                        headers={"Authorization": f"Bearer {secret}", "User-Agent": USER_AGENT}, timeout=60)
    resp.raise_for_status()
    return resp.json()


def places_for(active: Dict[str, Any], field: str, state: str) -> List[Dict[str, Any]]:
    """The groups of candidates in a field who would work in a state."""
    for item in active.get("fields") or []:
        if item.get("field") == field:
            return [p for p in item.get("places") or [] if p.get("state") in (state, "anywhere")]
    return []


def profiles_for(profiles: List[Profile], active: Dict[str, Any], state: str) -> List[Profile]:
    return [p for p in profiles if places_for(active, p.id, state)]


def title_field(profiles: List[Profile], title: str) -> Optional[tuple]:
    """(field, is_general) the title could fit, before the description is read."""
    if _NOT_FOR_US.search(title):
        return None
    general = None
    for profile in profiles:
        if profile.excluded(title):
            continue
        if profile.title_hit(title):
            return profile.id, False
        # A broad title counts only if the description then shows the skills.
        if general is None and profile._general and profile._general.search(title):
            general = profile.id, True
    return general


def field_match(profiles: List[Profile], stub: Stub, active: Dict[str, Any]) -> Optional[tuple]:
    """(field, reason) for the best field the whole posting fits, or None."""
    posting = {"title": stub["title"], "description": stub["description"], "country": "US",
               "region": stub.get("state"), "city": stub.get("city"), "location_text": stub.get("location")}
    cache: dict = {}
    review = None
    state = stub.get("state") or ""
    if ruled_out(stub["description"]):
        return None
    for profile in profiles:
        if not places_for(active, profile.id, state):
            continue
        verdict, reason = evaluate(profile, posting, cache)
        # Skills without a fitting title are too often another job altogether.
        if verdict == "no" or not reason.startswith(("title", "general title")):
            continue
        if verdict == "match":
            return profile.id, reason
        review = review or (profile.id, reason)
    return review


def take_turns(groups: List[list]) -> list:
    """One item from each group in turn, so a big board or field cannot take the whole cap."""
    queues = [collections.deque(g) for g in groups if g]
    out = []
    while queues:
        out.extend(q.popleft() for q in queues)
        queues = [q for q in queues if q]
    return out


def until_it_fails(stubs: Iterator[Stub]) -> Iterator[Any]:
    """The stubs, then the error if the list broke off, so what was read is still used."""
    try:
        yield from stubs
    except Exception as exc:  # noqa: BLE001
        yield exc


class ListTimeUp(FetchError):
    """A board too slow to list in full: what was listed is used, and the run does not fail."""


def within(stubs: Iterator[Stub], minutes: float) -> Iterator[Stub]:
    """The stubs, until listing them has taken this long. Nothing is sent until
    every board is listed, so one slow board must not take the whole run."""
    end = time.monotonic() + minutes * 60
    count = 0
    for stub in stubs:
        yield stub
        count += 1
        if time.monotonic() >= end:
            raise ListTimeUp(f"listing stopped after {minutes} minutes, at {count} postings")


def candidates(source: Source, args, profiles: List[Profile], keywords, seen: set, active: Dict[str, Any]) -> tuple:
    """(postings listed, new ones worth reading in order, error if the list broke off)."""
    listed = 0
    by_field: Dict[str, list] = collections.defaultdict(list)
    cut_short = None
    for stub in until_it_fails(within(KINDS[source["kind"]][0](source), LIST_MINUTES)):
        if isinstance(stub, Exception):
            cut_short = stub
            break
        listed += 1
        if stub["id"].lower() in seen:
            continue
        if args.match == "titles":
            fit = ("titles", False) if job_title_matches(stub["title"], keywords) else None
        else:
            state = region_code(stub.get("state") or source["state"])
            fit = title_field(profiles_for(profiles, active, state), stub["title"])
        if fit:
            by_field[fit[0]].append((fit[1], stub))
    for group in by_field.values():
        # Exact titles before broad ones, newest first within each.
        group.sort(key=lambda item: item[1].get("posted_at") or "", reverse=True)
        group.sort(key=lambda item: item[0])
    return listed, [stub for _, stub in take_turns(list(by_field.values()))], cut_short


def collect(sources: List[Source], args, base_url: str, secret: str, active: Dict[str, Any], send=None,
            stop_at: Optional[float] = None) -> tuple:
    """(payloads by source id, ids of sources that failed).

    send(source id, payloads) is called every SEND_EVERY matches and once at the
    end, so a run that is cut off keeps what it has sent. No posting is read
    after stop_at (a time.monotonic() value)."""
    profiles = load_profiles(Path(FIELDS_FILE)) if args.match == "fields" else []
    keywords = None
    if args.match == "titles":
        keywords = fetch_effective_keywords(base_url, secret or "unused-in-dry-run", args.role_group)
    failed, listed, queues = [], {}, {}
    for source in sources:
        sid = source["id"]
        # Do not read a state's board when nobody being placed would work there.
        if args.match == "fields" and source["state"] and not profiles_for(profiles, active, source["state"]):
            print(f"[publicsector-{sid}] skipped: no active candidate would work in {source['state']}")
            continue
        try:
            seen = fetch_seen_external_ids(base_url, secret or "unused-in-dry-run", f"publicsector-{sid}")
            listed[sid], found, cut_short = candidates(source, args, profiles, keywords, seen, active)
        except Exception as exc:  # noqa: BLE001 — report it and go on to the next board
            print(f"::error::[publicsector-{sid}] {type(exc).__name__}: {exc}")
            failed.append(sid)
            continue
        if cut_short and source["kind"] == "county_pdf":
            print(f"::warning::[publicsector-{sid}] {type(cut_short).__name__}: {cut_short}")
            continue
        print(f"[publicsector-{sid}] listed={listed[sid]}, worth reading={len(found)}", flush=True)
        if isinstance(cut_short, ListTimeUp):
            print(f"::warning::[publicsector-{sid}] {cut_short}")
        elif cut_short:
            print(f"::error::[publicsector-{sid}] {type(cut_short).__name__}: {cut_short}")
            failed.append(sid)
        elif listed[sid] == 0 and source["kind"] not in ("usajobs", "county_pdf"):
            print(f"::error::[publicsector-{sid}] the board listed no postings, so its page layout has probably changed")
            failed.append(sid)
        queues[sid] = [(source, stub) for stub in found]

    jobs: Dict[str, list] = collections.defaultdict(list)
    errors: collections.Counter = collections.Counter()
    sent = reads = 0
    waiting: Dict[str, list] = collections.defaultdict(list)
    for source, stub in take_turns(list(queues.values())):
        if args.limit and (sent >= args.limit or reads >= args.limit * READS_PER_SEND):
            break
        if stop_at is not None and time.monotonic() >= stop_at:
            print("::warning::[public-sector] out of time: the postings not read yet wait for the next run")
            break
        sid, detail = source["id"], KINDS[source["kind"]][1]
        try:
            if detail:
                reads += 1
                full = detail(source, stub)
            else:
                full = stub
        except Exception as exc:  # noqa: BLE001 — one bad posting never stops the run
            errors[sid] += 1
            print(f"  [error] publicsector-{sid} {stub['id']}: {exc}")
            continue
        if full.get("closing_date") and full["closing_date"] < date.today().isoformat():
            continue
        if not full.get("description"):
            errors[sid] += 1
            print(f"  [error] publicsector-{sid} {stub['id']}: empty description")
            continue
        full = {**full, "state": region_code(full.get("state") or source["state"])}
        payload = build_payload(source, full)
        if args.match == "fields":
            fit = field_match(profiles, full, active)
            if not fit:
                continue
            payload["raw"].update(prematched=True, field=fit[0], match_reason=fit[1])
        jobs[sid].append(payload)
        sent += 1
        if send:
            waiting[sid].append(payload)
            if len(waiting[sid]) >= SEND_EVERY:
                send(sid, waiting.pop(sid))
    for sid, batch in waiting.items():
        send(sid, batch)

    counties = {s["id"] for s in sources if s["kind"] == "county_pdf"}
    for sid, count in errors.items():
        if count and not jobs.get(sid) and sid not in counties:
            print(f"::error::[publicsector-{sid}] {count} postings failed and none worked")
            failed.append(sid)
    return jobs, failed


def check(sources: List[Source]) -> None:
    """For trying out sources: the first postings listed, and whether one reads."""
    for source in sources:
        sid = source["id"]
        list_fn, detail = KINDS[source["kind"]]
        try:
            stubs = list(itertools.islice(list_fn(source), 40))
            if not stubs:
                print(f"[check] {sid} EMPTY", flush=True)
                continue
            full = detail(source, stubs[0]) if detail else stubs[0]
            size = len(full.get("description") or "")
            print(f"[check] {sid} {'OK' if size > 100 else 'NOTEXT'} listed={len(stubs)} chars={size}", flush=True)
        except Exception as exc:  # noqa: BLE001 — report it and try the next
            print(f"[check] {sid} FAIL {type(exc).__name__}: {str(exc)[:160]}", flush=True)


def main() -> None:
    with open(SOURCES_FILE, encoding="utf-8") as handle:
        sources = json.load(handle)["sources"]

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", default="all", help="A source id, several joined by commas, or all.")
    parser.add_argument("--check", action="store_true",
                        help="Only test that each source lists postings and one can be read. Sends nothing.")
    parser.add_argument("--match", default="fields", choices=["fields", "titles"])
    parser.add_argument("--role-group", default="all", choices=["all", *get_role_group_ids()],
                        help="Only with --match titles.")
    parser.add_argument("--limit", type=int, default=0, help="Most postings to send per run; 0 = no limit.")
    parser.add_argument("--max-minutes", type=int, default=230,
                        help="Stop reading postings after this long (the workflow is cut off at 300).")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--active-file", help="Dry runs only: read the active-fields totals from a file.")
    args = parser.parse_args()
    wanted = set(args.source.split(","))
    unknown = wanted - {"all", *[s["id"] for s in sources]}
    if unknown:
        parser.error(f"unknown source: {', '.join(sorted(unknown))}")
    if args.check:
        check([s for s in sources if "all" in wanted or s["id"] in wanted])
        return

    secret = os.environ.get("INGEST_SECRET", "")
    if not args.dry_run and not secret:
        sys.exit("ERROR: INGEST_SECRET is required unless --dry-run is set.")
    base_url = resolve_base_url()

    active: Dict[str, Any] = {}
    if args.match == "fields":
        if args.active_file and args.dry_run:
            with open(args.active_file, encoding="utf-8") as handle:
                active = json.load(handle)
        else:
            active = fetch_active_fields(base_url, secret)
        # Counts only: this log is public.
        print(f"[public-sector] candidates being placed={active.get('candidates')}, "
              f"fields={len(active.get('fields') or [])}")

    chosen = [s for s in sources if "all" in wanted or s["id"] in wanted]
    if not (os.environ.get("USAJOBS_API_KEY") and os.environ.get("USAJOBS_EMAIL")):
        if any(s["kind"] == "usajobs" for s in chosen):
            print("[publicsector-usajobs] skipped: USAJOBS_API_KEY and USAJOBS_EMAIL are not set")
        chosen = [s for s in chosen if s["kind"] != "usajobs"]

    refused = []

    def send(sid: str, batch: list) -> None:
        print(f"[publicsector-{sid}] to_send={len(batch)}", flush=True)
        if post_jobs_in_batches(batch, base_url=base_url, ingest_secret=secret, dry_run=args.dry_run)["failed_batches"]:
            refused.append(sid)

    stop_at = time.monotonic() + args.max_minutes * 60
    jobs, failed = collect(chosen, args, base_url, secret, active, send, stop_at)
    failed += refused
    by_field = collections.Counter(j["raw"].get("field", "titles") for batch in jobs.values() for j in batch)
    print(f"[public-sector] total to_send={sum(by_field.values())} by field: {dict(by_field.most_common())}")

    if failed:
        sys.exit(f"Failed sources: {', '.join(sorted(set(failed)))}")


if __name__ == "__main__":
    main()
