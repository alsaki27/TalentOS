"""Match a pool of postings against candidate search profiles.

One profile stands for one approved base resume. A posting is matched when its
title fits, or, failing that, when the text names enough of the profile's skills.
Anything uncertain goes to "review" instead of being dropped.

Reads local files and writes local files. It never contacts TalentOS.

    python -m scripts.job_pool.match --pool /tmp/pool --profiles profiles.json --out /tmp/matches

Profiles hold resume-derived data. Keep real ones out of this repository.
"""

from __future__ import annotations

import argparse
import collections
import json
import os
import random
import re
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path

from .pool import region_code

_SENIOR = re.compile(
    r"\b(senior|sr\.?|principal|lead|director|head of|chief|vp|vice president|manager|"
    r"staff (engineer|scientist|software|developer)|iii|iv)(?![a-z])",
    re.IGNORECASE,
)
_WORDS = "one two three four five six seven eight nine ten".split()
_NUMBER = r"(\d{1,2}|" + "|".join(_WORDS) + r")"
_YEARS = re.compile(
    r"\b" + _NUMBER + r"\s*(?:\+|(?:-|–|to)\s*" + _NUMBER + r"\s*\+?)?\s*(?:or more\s+)?(?:years?|yrs?)\b",
    re.IGNORECASE,
)
# A number of years only counts in a sentence that is asking for them.
_ASKS = re.compile(r"experience|require|minimum|at least", re.IGNORECASE)
_NOT_A_REQUIREMENT = re.compile(r"preferred|\bplus\b|desired|nice to have|combined|in business|history|our team", re.IGNORECASE)
_NO_SPONSOR = re.compile(
    r"(no|not (able to |)(offer|provide)|unable to (offer|provide|sponsor)|without)\s+(visa\s+|work\s+|employment\s+)?sponsor"
    r"|sponsorship (is )?not (available|offered|provided)", re.IGNORECASE)
# "Citizen or permanent resident" is open to our residents, so it is not a match.
_OR_RESIDENT = r"(?!(?:s|ship)?(?: is required)?(?:,? (?:or|and))+ (?:a |an )?(?:u\.?s\.? )?(?:lawful )?(?:permanent residen|green card))"
_CITIZEN = re.compile(
    rf"u\.?s\.? citizen(?:ship)?{_OR_RESIDENT}(?: is)? (?:required|only)|must be a u\.?s\.? citizen{_OR_RESIDENT}"
    r"|(?<!no )security clearance(?! (?:is )?not)", re.IGNORECASE)


def phrase_pattern(phrases: list[str]) -> re.Pattern | None:
    """Whole words only: "row" must not match "growing"."""
    parts = []
    for phrase in sorted({p.strip().lower() for p in phrases if p.strip()}, key=len, reverse=True):
        words = [re.escape(w) for w in re.split(r"[\s\-]+", phrase)]
        parts.append(r"[\s\-/]*".join(words) if len(words) > 1 else words[0])
    if not parts:
        return None
    return re.compile(r"(?<![a-z0-9])(?:" + "|".join(parts) + r")(?![a-z0-9+#])", re.IGNORECASE)


def _heads(phrases: list[str]) -> list[str]:
    """The first word of each phrase, which any match must contain."""
    return sorted({re.split(r"[\s\-]+", p.strip().lower())[0] for p in phrases if p.strip()})


@dataclass
class Profile:
    id: str
    titles: list[str]
    skills: list[str] = field(default_factory=list)
    exclude_titles: list[str] = field(default_factory=list)
    countries: list[str] = field(default_factory=lambda: ["US"])
    places: list[dict] = field(default_factory=list)  # [{"region": "FL", "city": "Tampa"}]; empty = anywhere
    remote: bool = True
    max_years: int | None = None
    min_skills: int = 3
    senior: bool = False  # True when senior titles are wanted
    # Broad titles ("project engineer") that count only when the text shows the skills.
    general_titles: list[str] = field(default_factory=list)
    general_min_skills: int = 2
    needs_sponsorship: bool = False
    citizen: bool = True  # False rules out citizenship and clearance jobs

    def __post_init__(self) -> None:
        self._title = phrase_pattern(self.titles)
        self._exclude = phrase_pattern(self.exclude_titles)
        self._title_heads = _heads(self.titles)
        self._general = phrase_pattern(self.general_titles)
        self._skills = [(s, _heads([s]), phrase_pattern([s])) for s in self.skills]

    def title_hit(self, title: str) -> str | None:
        low = title.lower()
        if not self._title or not any(head in low for head in self._title_heads):
            return None
        found = self._title.search(title)
        return found.group(0) if found else None

    def excluded(self, title: str) -> bool:
        return bool(self._exclude and self._exclude.search(title))

    def skill_hits(self, text: str, cache: dict | None = None, low: str | None = None) -> list[str]:
        """cache holds results for one posting, shared between profiles."""
        cache = {} if cache is None else cache
        low = text.lower() if low is None else low
        hits = []
        for name, heads, pattern in self._skills:
            if not pattern:
                continue
            if pattern.pattern not in cache:
                # A plain substring test is far cheaper than the regex.
                cache[pattern.pattern] = any(h in low for h in heads) and pattern.search(text) is not None
            if cache[pattern.pattern]:
                hits.append(name)
        return hits


def location_fit(profile: Profile, posting: dict) -> str:
    """"yes", "no" or "unknown"."""
    country = posting.get("country") or ""
    if country and country not in profile.countries:
        return "no"
    if posting.get("remote") and profile.remote:
        return "yes" if country else "unknown"
    if not profile.places:
        # Anywhere in the listed countries.
        return "yes" if country else "unknown"
    city = (posting.get("city") or posting.get("location_text") or "").lower()
    region = region_code(posting.get("region") or "")
    unsure = not country
    for place in profile.places:
        want_region = region_code(place.get("region", ""))
        want_city = place.get("city", "").lower()
        if want_region and region and want_region != region:
            continue
        if (want_region and not region) or (want_city and want_city not in city):
            # Same state with another town may still be within reach.
            unsure = True
            continue
        return "yes"
    return "unknown" if unsure else "no"


def required_years(description: str) -> tuple[int, int] | None:
    """(lowest, highest) years the text asks for, or None."""
    found = []
    for sentence in re.split(r"(?<=[.!?;])\s+|\n", description or ""):
        if not _ASKS.search(sentence) or _NOT_A_REQUIREMENT.search(sentence):
            continue
        for match in _YEARS.finditer(sentence):
            word = match.group(1).lower()
            number = _WORDS.index(word) + 1 if word in _WORDS else int(word)
            if number <= 20:
                found.append(number)
    return (min(found), max(found)) if found else None


def evaluate(profile: Profile, posting: dict, cache: dict | None = None) -> tuple[str, str]:
    """("match" | "review" | "no", reason)."""
    title = posting.get("title") or ""
    text = posting.get("description") or ""
    hit = profile.title_hit(title)
    cache = {} if cache is None else cache
    if "text" not in cache:
        cache["text"] = f"{title}\n{text}"
        cache["low"] = cache["text"].lower()
    skills = profile.skill_hits(cache["text"], cache, cache["low"])
    general = None
    if not hit and profile._general and len(skills) >= profile.general_min_skills:
        found = profile._general.search(title)
        general = found.group(0) if found else None
    if not hit and not general and len(skills) < profile.min_skills:
        return "no", "no title or skill evidence"
    if profile.excluded(title):
        return "no", "excluded title"
    if not profile.senior and _SENIOR.search(title):
        return "no", "senior title"
    fit = location_fit(profile, posting)
    if fit == "no":
        return "no", "location"
    years = required_years(text)
    limit = profile.max_years
    if limit is not None and years and years[0] > limit:
        return "no", "experience"
    if not profile.citizen and _CITIZEN.search(text):
        return "no", "citizenship or clearance"
    named = f"title '{hit}'" if hit else (f"general title '{general}'" if general else "skills only")
    evidence = named + (f"; skills: {', '.join(skills[:6])}" if skills else "")
    doubts = []
    if general:
        doubts.append("general title")
    elif not hit:
        doubts.append("title does not fit")
    elif profile.skills and not skills and text:
        doubts.append("no listed skill in the text")
    if fit == "unknown":
        doubts.append("location unclear")
    if not text:
        doubts.append("no description")
    if limit is not None and years and years[1] > limit:
        doubts.append(f"may ask for {years[1]} years")
    if profile.needs_sponsorship and _NO_SPONSOR.search(text):
        doubts.append("says no sponsorship")
    if doubts:
        return "review", f"{evidence} ({'; '.join(doubts)})"
    return "match", evidence


def load_profiles(path: Path) -> list[Profile]:
    profiles = [Profile(**item) for item in json.loads(path.read_text(encoding="utf-8"))]
    ids = [p.id for p in profiles]
    if len(ids) != len(set(ids)):
        raise ValueError("Profile ids must be unique")
    return profiles


def run(postings, profiles: list[Profile], excluded_companies: set[str] = frozenset(),
        sample_size: int = 20, seed: int = 0) -> tuple[list[dict], dict]:
    """Matches and review items, plus counts and a random sample of each rejection reason."""
    matches: list[dict] = []
    summary = {p.id: {"match": 0, "review": 0, "rejected": collections.Counter()} for p in profiles}
    samples: dict[str, list[dict]] = collections.defaultdict(list)
    seen: collections.Counter = collections.Counter()
    rng = random.Random(seed)
    for posting in postings:
        if posting.get("company_id") in excluded_companies:
            continue
        cache: dict = {}
        for profile in profiles:
            verdict, reason = evaluate(profile, posting, cache)
            if verdict != "no":
                summary[profile.id][verdict] += 1
                matches.append({
                    "profile_id": profile.id, "verdict": verdict, "reason": reason,
                    **{k: posting.get(k) for k in (
                        "posting_id", "company_id", "company", "title", "country", "city", "region",
                        "remote", "posted_at", "apply_url")},
                })
                continue
            summary[profile.id]["rejected"][reason] += 1
            # Reservoir sample, so rejects can be checked by hand.
            key = f"{profile.id}: {reason}"
            seen[key] += 1
            item = {"posting_id": posting.get("posting_id"), "title": posting.get("title"),
                    "company": posting.get("company"),
                    "apply_url": posting.get("apply_url")}
            if len(samples[key]) < sample_size:
                samples[key].append(item)
            elif (slot := rng.randrange(seen[key])) < sample_size:
                samples[key][slot] = item
    return matches, {"profiles": summary, "rejected_samples": samples}


def _run_chunk(job):
    return run(*job)


def run_parallel(postings: list[dict], profiles: list[Profile], excluded=frozenset(), jobs: int = 0):
    """run() over several processes, with the results added up."""
    jobs = jobs or os.cpu_count() or 1
    if jobs < 2 or len(postings) < 2000:
        return run(postings, profiles, excluded)
    size = len(postings) // (jobs * 4) + 1
    chunks = [(postings[i:i + size], profiles, excluded, 20, i) for i in range(0, len(postings), size)]
    matches: list[dict] = []
    totals = {p.id: {"match": 0, "review": 0, "rejected": collections.Counter()} for p in profiles}
    samples: dict[str, list[dict]] = collections.defaultdict(list)
    with ProcessPoolExecutor(jobs) as pool:
        for found, summary in pool.map(_run_chunk, chunks):
            matches.extend(found)
            for name, counts in summary["profiles"].items():
                totals[name]["match"] += counts["match"]
                totals[name]["review"] += counts["review"]
                totals[name]["rejected"].update(counts["rejected"])
            for key, items in summary["rejected_samples"].items():
                samples[key].extend(items)
    rng = random.Random(0)
    return matches, {"profiles": totals, "rejected_samples": {
        k: v if len(v) <= 20 else rng.sample(v, 20) for k, v in samples.items()}}


def main() -> None:
    from .pool import read_pool

    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--pool", type=Path, required=True)
    parser.add_argument("--profiles", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--jobs", type=int, default=0, help="processes; 0 = one per core")
    parser.add_argument("--exclude-companies", type=Path, help="one company_id per line")
    args = parser.parse_args()

    profiles = load_profiles(args.profiles)
    excluded = set(args.exclude_companies.read_text().split()) if args.exclude_companies else set()
    frame = read_pool(args.pool)
    matches, summary = run_parallel(frame.to_dict("records"), profiles, excluded, args.jobs)
    args.out.mkdir(parents=True, exist_ok=True)
    with (args.out / "matches.jsonl").open("w", encoding="utf-8") as handle:
        for item in matches:
            handle.write(json.dumps(item) + "\n")
    summary["postings"] = len(frame)
    (args.out / "summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(f"{len(frame):,} postings, {len({m['posting_id'] for m in matches}):,} matched or for review")
    for name, counts in summary["profiles"].items():
        print(f"  {name}: {counts['match']:,} match, {counts['review']:,} review")


if __name__ == "__main__":
    main()
