"""Read employers' own public job boards: Greenhouse, Lever, Ashby and Workday.

Every function returns rows shaped like the pool's, so the same matcher judges
them. Nothing here needs a login or a key.
"""

from __future__ import annotations

import html
import re
import threading
import time
from datetime import datetime, timezone
from urllib.parse import urlparse

import requests

from .pool import CA_REGIONS, US_REGIONS, country_of

USER_AGENT = "TalentOS-JobIngest/1.0 (+https://talent.skarion.com)"
ATS = ("greenhouse", "lever", "ashbyhq", "workday")
WORKDAY_PAGES = 1  # the 20 newest; the run is daily and the feed covers the rest
WORKDAY_MAX_AGE_DAYS = 3
MAX_AGE_DAYS = 14
# Workday limits by caller across all its employers, so requests share one pace.
WORKDAY_GAP_SECONDS = 1.0
_workday_lock = threading.Lock()
_workday_next = [0.0]
_TAG = re.compile(r"<[^>]+>")
_STATE_CODES = set(US_REGIONS.values()) | set(CA_REGIONS.values())


def _text(value: str) -> str:
    return html.unescape(_TAG.sub(" ", html.unescape(value or ""))).strip()


def _pace_workday() -> None:
    with _workday_lock:
        now = time.monotonic()
        wait = _workday_next[0] - now
        _workday_next[0] = max(now, _workday_next[0]) + WORKDAY_GAP_SECONDS
    if wait > 0:
        time.sleep(wait)


def _hold_workday(seconds: float) -> None:
    with _workday_lock:
        _workday_next[0] = max(_workday_next[0], time.monotonic() + seconds)


def request_json(method: str, url: str, **kwargs):
    on_workday = ".myworkdayjobs.com/" in url
    attempts = 4 if on_workday else 3
    for attempt in range(attempts):
        if on_workday:
            _pace_workday()
        response = requests.request(method, url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
                                    timeout=45, **kwargs)
        if response.status_code not in (429, 500, 502, 503, 504) or attempt == attempts - 1:
            break
        after = response.headers.get("Retry-After", "")
        wait = min(int(after), 60) if after.isdigit() else 10 * (attempt + 1)
        if on_workday and response.status_code == 429:
            _hold_workday(wait)
        else:
            time.sleep(wait)
    response.raise_for_status()
    return response.json()


def place(location_text: str, country: str = "", region: str = "", city: str = "") -> dict | None:
    """Country, city and state from a board's location; None when not US or Canada."""
    first = re.split(r"\s*(?:;|\||\bor\b)\s*", location_text or "")[0]
    parts = [p.strip() for p in first.split(",") if p.strip()]
    if not region:
        for part in reversed(parts):
            if part.upper() in _STATE_CODES or part.lower() in US_REGIONS or part.lower() in CA_REGIONS:
                region = part
                break
    if not city and len(parts) > 1 and parts[0] != region:
        city = parts[0]
    code = country_of("", {"country": country, "state": region, "raw_location_text": location_text})
    if code is None:
        return None
    return {"country": code, "city": city, "region": region, "location_text": location_text or "",
            "remote": "remote" in (location_text or "").lower()}


def _row(board: dict, job_id, title: str, where: dict, posted: str, url: str, description: str) -> dict:
    return {"posting_id": f"{board['ats']}:{board['slug']}/{job_id}", "company_id": str(board.get("id", "")),
            "company": board["name"], "title": title.strip(), "posted_at": posted or "", "apply_url": url,
            "description": description, "direct": True, **where}


def greenhouse(board: dict, wanted) -> list[dict]:
    data = request_json("GET", f"https://boards-api.greenhouse.io/v1/boards/{board['slug']}/jobs?content=true")
    rows = []
    for job in data.get("jobs", []):
        where = place((job.get("location") or {}).get("name", ""))
        if where and wanted(job.get("title", "")):
            rows.append(_row(board, job["id"], job["title"], where,
                             job.get("first_published") or job.get("updated_at"),
                             job.get("absolute_url", ""), _text(job.get("content", ""))))
    return rows


def lever(board: dict, wanted) -> list[dict]:
    host = "api.eu.lever.co" if ".eu." in urlparse(board.get("career_url") or "").netloc else "api.lever.co"
    rows = []
    for job in request_json("GET", f"https://{host}/v0/postings/{board['slug']}?mode=json"):
        where = place((job.get("categories") or {}).get("location", ""), country=job.get("country") or "")
        if not where or not wanted(job.get("text", "")):
            continue
        where["remote"] = where["remote"] or job.get("workplaceType") == "remote"
        created = job.get("createdAt")
        posted = datetime.fromtimestamp(created / 1000, timezone.utc).isoformat() if created else ""
        lists = [f"{x.get('text', '')}\n{_text(x.get('content', ''))}" for x in job.get("lists") or []]
        description = "\n".join([job.get("descriptionPlain") or "", *lists, job.get("additionalPlain") or ""])
        rows.append(_row(board, job["id"], job["text"], where, posted, job.get("hostedUrl", ""), description.strip()))
    return rows


def ashbyhq(board: dict, wanted) -> list[dict]:
    data = request_json("GET", f"https://api.ashbyhq.com/posting-api/job-board/{board['slug']}")
    rows = []
    for job in data.get("jobs", []):
        address = (job.get("address") or {}).get("postalAddress") or {}
        where = place(job.get("location", ""), address.get("addressCountry") or "",
                      address.get("addressRegion") or "", address.get("addressLocality") or "")
        if not where or job.get("isListed") is False or not wanted(job.get("title", "")):
            continue
        where["remote"] = where["remote"] or bool(job.get("isRemote"))
        rows.append(_row(board, job["id"], job["title"], where, job.get("publishedAt"), job.get("jobUrl", ""),
                         job.get("descriptionPlain") or _text(job.get("descriptionHtml", ""))))
    return rows


def posted_long_ago(posted_on: str) -> bool:
    """Workday says "Posted Today", "Posted 5 Days Ago" or "Posted 30+ Days Ago"."""
    days = re.search(r"(\d+)\+? Days", posted_on or "")
    return bool(days) and (int(days.group(1)) > WORKDAY_MAX_AGE_DAYS or "+" in posted_on)


def workday(board: dict, wanted, seen: frozenset = frozenset()) -> list[dict]:
    tenant_host, _, site = board["slug"].partition("/")
    host = f"https://{tenant_host}.myworkdayjobs.com"
    api = f"{host}/wday/cxs/{tenant_host.split('.')[0]}/{site}"
    rows, total = [], 0
    for page in range(WORKDAY_PAGES):
        data = request_json("POST", f"{api}/jobs",
                            json={"appliedFacets": {}, "limit": 20, "offset": page * 20, "searchText": ""})
        total = data.get("total") or total  # only the first page reports it
        postings = data.get("jobPostings", [])
        for job in postings:
            path, title = job.get("externalPath"), job.get("title", "")
            if not path or posted_long_ago(job.get("postedOn", "")) or not wanted(title):
                continue
            # Sent before: not worth another request.
            if f"{board['ats']}:{board['slug']}/{path.rsplit('/', 1)[-1]}".lower() in seen:
                continue
            try:
                info = request_json("GET", f"{api}{path}").get("jobPostingInfo") or {}
            except requests.RequestException:  # one posting, not the whole board
                continue
            country = (info.get("country") or {}).get("descriptor", "")
            where = place(info.get("location", ""), country)
            if where:
                rows.append(_row(board, path.rsplit("/", 1)[-1], title, where, info.get("startDate"),
                                 info.get("externalUrl") or f"{host}/{site}{path}",
                                 _text(info.get("jobDescription", ""))))
        if len(postings) < 20 or (page + 1) * 20 >= total:
            break
    return rows


FETCHERS = {"greenhouse": greenhouse, "lever": lever, "ashbyhq": ashbyhq, "workday": workday}
