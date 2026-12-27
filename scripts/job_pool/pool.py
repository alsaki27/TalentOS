"""Load OpenJobData "full" change shards into a local pool of postings.

The pool is every US and Canada posting in the open-jobs snapshot and the latest
change runs, less the ones that have closed. Nothing is judged
here, so a better matching rule can look at the same postings again.

Writes parquet files to a local folder. It never contacts TalentOS.

    python -m scripts.job_pool.pool --runs 2 --out /tmp/pool
"""

from __future__ import annotations

import argparse
import html
import json
import os
import re
import tempfile
import time
from pathlib import Path

import pandas as pd

DATASET = "datasets/scholarweave/Jobs-Dataset-v2"
COUNTRY_NAMES = {
    "united states": "US", "united states of america": "US", "us": "US", "usa": "US",
    "canada": "CA",
}
# State and province names and codes, shared with matching.
US_REGIONS = dict(pair.split(":") for pair in (
    "alabama:AL,alaska:AK,arizona:AZ,arkansas:AR,california:CA,colorado:CO,connecticut:CT,"
    "delaware:DE,district of columbia:DC,florida:FL,georgia:GA,hawaii:HI,idaho:ID,illinois:IL,"
    "indiana:IN,iowa:IA,kansas:KS,kentucky:KY,louisiana:LA,maine:ME,maryland:MD,"
    "massachusetts:MA,michigan:MI,minnesota:MN,mississippi:MS,missouri:MO,montana:MT,"
    "nebraska:NE,nevada:NV,new hampshire:NH,new jersey:NJ,new mexico:NM,new york:NY,"
    "north carolina:NC,north dakota:ND,ohio:OH,oklahoma:OK,oregon:OR,pennsylvania:PA,"
    "rhode island:RI,south carolina:SC,south dakota:SD,tennessee:TN,texas:TX,utah:UT,"
    "vermont:VT,virginia:VA,washington:WA,west virginia:WV,wisconsin:WI,wyoming:WY"
).split(","))
CA_REGIONS = dict(pair.split(":") for pair in (
    "alberta:AB,british columbia:BC,manitoba:MB,new brunswick:NB,"
    "newfoundland and labrador:NL,nova scotia:NS,ontario:ON,prince edward island:PE,"
    "quebec:QC,québec:QC,saskatchewan:SK"
).split(","))
_TAG = re.compile(r"<[^>]+>")
# Places often labelled "United States" in the dataset. Checked only when no
# US state or Canadian province was found, so "London, KY" stays.
_FOREIGN = re.compile(
    r"\b(india|karnataka|maharashtra|telangana|hyderabad|bengaluru|bangalore|mumbai|pune|chennai|gurgaon|gurugram|noida|"
    r"germany|deutschland|münchen|munich|berlin|gilching|oberpfaffenhofen|hamburg|frankfurt|london|united kingdom|"
    r"philippines|manila|singapore|shanghai|beijing|tokyo|dubai|bogot[aá]|buenos aires|mexico city|são paulo|sao paulo|"
    r"paris|madrid|warsaw|poland|ireland|dublin|israel|tel aviv|australia|sydney|melbourne|vietnam|malaysia)\b",
    re.IGNORECASE)


def region_code(value: str) -> str:
    value = (value or "").strip()
    return US_REGIONS.get(value.lower()) or CA_REGIONS.get(value.lower()) or value.upper()


def country_of(row_country: str, location: dict) -> str | None:
    """"US", "CA", "" when unknown, or None for somewhere else.

    The dataset's own country column often says United States for jobs that are
    not there, so the location fields come first.
    """
    stated = _clean(location.get("country")).lower()
    if stated and stated not in COUNTRY_NAMES:
        return None
    region = _clean(location.get("state"))
    raw = _clean(location.get("raw_location_text"))
    # "Toronto, ON" or "Austin, TX": the last part of the text names the place.
    tail = raw.rsplit(",", 1)[-1].strip() if "," in raw else ""
    for value in (region, tail):
        if value.lower() in CA_REGIONS or value in CA_REGIONS.values():
            return "CA"
    if tail and tail.lower() in COUNTRY_NAMES:
        return COUNTRY_NAMES[tail.lower()]
    if region.lower() in US_REGIONS or region.upper() in US_REGIONS.values():
        return "US"
    if tail.lower() in US_REGIONS or tail in US_REGIONS.values():
        return "US"
    # The "United States" label alone is not trusted against a foreign state or city.
    if region and region.lower() not in US_REGIONS and region.upper() not in US_REGIONS.values():
        if not tail or tail.lower() not in US_REGIONS and tail not in US_REGIONS.values():
            return None
    if _FOREIGN.search(f"{_clean(location.get('city'))} {raw}"):
        return None
    for value in (stated, row_country.lower()):
        if value:
            return COUNTRY_NAMES.get(value)
    return ""


def plain_text(payload: dict) -> str:
    text = payload.get("description_plain")
    if not text:
        text = html.unescape(_TAG.sub(" ", str(payload.get("description_html") or "")))
    parts = [text] + [payload.get(k) for k in ("requirements", "responsibilities")]
    return "\n".join(p for p in parts if isinstance(p, str) and p)


def _clean(value) -> str:
    if value is None or (pd.api.types.is_scalar(value) and pd.isna(value)):
        return ""
    return str(value).strip()


def _flag(value) -> bool:
    return bool(value) if _clean(value) else False


def to_pool_row(row: dict) -> dict | None:
    """One raw dataset row to one pool row, or None when outside US and Canada."""
    raw = row.get("normalized_payload")
    payload = json.loads(raw) if isinstance(raw, str) and raw else (raw or {})
    location = payload.get("location") or {}
    country = country_of(_clean(row.get("country")), location)
    if country is None:
        return None
    remote = row.get("is_remote") if _clean(row.get("is_remote")) else location.get("is_remote")
    return {
        "posting_id": _clean(row.get("posting_id")),
        "company_id": _clean(row.get("company_id")),
        "title": _clean(row.get("title")),
        "country": country,
        "city": _clean(location.get("city")),
        "region": _clean(location.get("state")),
        "location_text": _clean(location.get("raw_location_text")),
        "remote": _flag(remote) or _clean(row.get("workplace_type")).lower() == "remote",
        "posted_at": _clean(row.get("posted_at")),
        "event_time": _clean(row.get("event_time")),
        "apply_url": _clean(row.get("apply_url")),
        "description": plain_text(payload),
    }


def _download(fs, remote: str, local: str, attempts: int = 6) -> None:
    for attempt in range(attempts):
        try:
            fs.get_file(remote, local)
            return
        except Exception:
            if attempt == attempts - 1:
                raise
            # Anonymous downloads are rate limited in five-minute windows.
            time.sleep(min(60 * (attempt + 1), 300))


COLUMNS = list(to_pool_row({"country": "US"}))


def _filesystem():
    # The plain download path; the Xet transfer host is not always reachable.
    os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
    from huggingface_hub import HfFileSystem

    return HfFileSystem(token=os.environ.get("HF_TOKEN") or None)


def _fetch_frame(fs, remote: str, columns: list[str] | None = None) -> pd.DataFrame:
    with tempfile.TemporaryDirectory() as tmp:
        local = os.path.join(tmp, "shard.parquet")
        _download(fs, remote, local)
        return pd.read_parquet(local, columns=columns)


def _save(frame: pd.DataFrame, target: Path) -> None:
    partial = target.with_suffix(".partial")
    frame.to_parquet(partial, index=False)
    partial.rename(target)


def _manifest(fs) -> dict:
    with tempfile.TemporaryDirectory() as tmp:
        local = os.path.join(tmp, "current.json")
        _download(fs, f"{DATASET}/data/manifests/current.json", local)
        return json.loads(Path(local).read_text(encoding="utf-8"))


def load_shards(fs, shards: list[str], out: Path, prefix: str) -> int:
    total = 0
    for index, shard in enumerate(shards):
        target = out / f"{prefix}-{index:03d}.parquet"
        if not target.exists():
            frame = _fetch_frame(fs, shard)
            rows = [r for r in (to_pool_row(x) for x in frame.to_dict("records")) if r]
            _save(pd.DataFrame(rows, columns=COLUMNS), target)
            print(f"{prefix} shard {index + 1}/{len(shards)}: {len(rows):,} postings", flush=True)
        total += len(pd.read_parquet(target, columns=["posting_id"]))
    return total


def load_companies(fs, manifest: dict, out: Path) -> None:
    target = out / "companies.lookup"
    if target.exists():
        return
    frames = [_fetch_frame(fs, f"{DATASET}/{path}", ["id", "name", "ats", "slug"]) for path in manifest["companies"]]
    _save(pd.concat(frames, ignore_index=True), target)


def load(out: Path, runs: int, active: bool, until: str = "9999-99-99") -> None:
    """The open-jobs snapshot (optional), then the latest change runs and their closures."""
    fs = _filesystem()
    out.mkdir(parents=True, exist_ok=True)
    manifest = _manifest(fs)
    load_companies(fs, manifest, out)
    if active:
        shards = [f"{DATASET}/{s['path']}" for _, s in sorted(manifest["active"]["full"]["shards"].items(), key=lambda x: int(x[0]))]
        as_of = manifest["active"]["as_of"][:10]
        load_shards(fs, shards, out, f"active-{as_of}")
    wanted = [r for r in manifest["changes"] if r["date"] <= until]
    for run in wanted[-runs:] if runs else []:
        part = f"full/date={run['date']}/run_id={run['run_id']}/*.parquet"
        changes = sorted(fs.glob(f"{DATASET}/data/changes/{part}"))
        load_shards(fs, changes, out, f"changes-{run['run_id']}")
        target = out / f"{run['run_id']}.closed"
        if not target.exists():
            closed = [_fetch_frame(fs, p, ["posting_id", "event_time"]) for p in sorted(fs.glob(f"{DATASET}/data/closed/{part}"))]
            if closed:
                _save(pd.concat(closed, ignore_index=True), target)


def read_pool(folder: Path) -> pd.DataFrame:
    """The latest version of each open posting, with the employer's name."""
    files = sorted(folder.glob("*.parquet"))
    if not files:
        raise SystemExit(f"No pool files in {folder}")
    frame = pd.concat([pd.read_parquet(f) for f in files], ignore_index=True)
    frame = frame.sort_values("event_time", kind="stable").drop_duplicates("posting_id", keep="last")
    closed_files = sorted(folder.glob("*.closed"))
    if closed_files:
        closed = pd.concat([pd.read_parquet(f) for f in closed_files], ignore_index=True)
        last_closed = closed.groupby("posting_id")["event_time"].max().astype(str)
        gone = frame["posting_id"].map(last_closed)
        # A posting seen again after it closed is open.
        frame = frame[gone.isna() | (frame["event_time"] > gone.fillna(""))]
    lookup = folder / "companies.lookup"
    if lookup.exists():
        companies = pd.read_parquet(lookup)
        names = dict(zip(companies["id"].astype(str), companies["name"]))
        frame = frame.assign(company=frame["company_id"].map(names).fillna(""))
    else:
        frame = frame.assign(company="")
    return frame


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--runs", type=int, default=2, help="latest daily change runs to load")
    parser.add_argument("--active", action="store_true", help="also load every open posting (about 5 GB)")
    parser.add_argument("--until", default="9999-99-99", help="ignore runs after this date (YYYY-MM-DD)")
    args = parser.parse_args()
    load(args.out, args.runs, args.active, args.until)
    print(f"{len(read_pool(args.out)):,} open US, Canada and unknown-country postings")


if __name__ == "__main__":
    main()
