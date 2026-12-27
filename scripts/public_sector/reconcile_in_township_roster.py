#!/usr/bin/env python3
"""Reconcile Indiana's DLGF township index to 2026 Census township records.

Offline by design: inputs are small, public-only CSV snapshots in
data/public-sector. This script makes no network requests.
"""

from __future__ import annotations

import csv
import difflib
import json
import re
from collections import defaultdict
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/public-sector"
ROSTER = DATA / "in_township_official_roster_snapshot.csv"
CENSUS = DATA / "in_township_census_snapshot.csv"
CSV_OUT = DATA / "in_township_reconciliation.csv"
JSON_OUT = DATA / "in_township_reconciliation.json"
MD_OUT = DATA / "in_township_source_review.md"


def read_rows(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def write_csv(path: Path, rows: list[dict[str, str]], fields: list[str]) -> None:
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def county_key(value: str) -> str:
    value = re.sub(r"\s+COUNTY\s*$", "", (value or "").upper().strip())
    return re.sub(r"[^A-Z0-9]", "", value)


def township_key(value: str) -> str:
    value = (value or "").upper().strip()
    value = re.sub(r"^(?:CIVIL\s+)?TOWNSHIP\s+OF\s+", "", value)
    value = re.sub(r"\s+TOWNSHIP\s*$", "", value)
    value = re.sub(r"\s+CIVIL\s*$", "", value)
    return re.sub(r"[^A-Z0-9]", "", value)


def key(county: str, township: str) -> tuple[str, str]:
    return county_key(county), township_key(township)


def reconcile(
    roster: list[dict[str, str]], census: list[dict[str, str]]
) -> tuple[list[dict[str, str]], dict[str, object]]:
    roster_by_key: dict[tuple[str, str], list[dict[str, str]]] = defaultdict(list)
    census_by_key: dict[tuple[str, str], list[dict[str, str]]] = defaultdict(list)
    for row in roster:
        roster_by_key[key(row["county_name"], row["township_name"])].append(row)
    for row in census:
        census_by_key[key(row["county_name"], row["census_name"])].append(row)

    result: list[dict[str, str]] = []
    matched_roster_ids: set[str] = set()
    for crow in census:
        k = key(crow["county_name"], crow["census_name"])
        candidates = roster_by_key.get(k, [])
        if len(candidates) == 1 and len(census_by_key[k]) == 1:
            rrow = candidates[0]
            matched_roster_ids.add(rrow["roster_id"])
            same_label = township_key(crow["census_name"]) == township_key(rrow["township_name"])
            status = "matched_name_and_county" if same_label else "matched_normalized_name_and_county"
            state_name = rrow["township_name"]
            state_id = rrow["roster_id"]
            candidate_names = ""
        elif candidates:
            status = "ambiguous_duplicate_key"
            state_name = ""
            state_id = ""
            candidate_names = "; ".join(r["township_name"] for r in candidates)
        else:
            close = []
            ckey = k[0]
            for rk, values in roster_by_key.items():
                if rk[0] != ckey:
                    continue
                ratio = difflib.SequenceMatcher(None, k[1], rk[1]).ratio()
                if ratio >= 0.80:
                    close.extend(v["township_name"] for v in values)
            status = "unmatched_possible_name_variant" if close else "unmatched_in_state_index"
            state_name = ""
            state_id = ""
            candidate_names = "; ".join(sorted(set(close)))
        active = (crow.get("active_in_source", "") or "").strip().upper()
        result.append({
            "record_kind": "census_record",
            "match_status": status,
            "census_unit_id": crow["census_unit_id"],
            "census_name": crow["census_name"],
            "census_county_name": crow["county_name"],
            "county_fips": crow["county_fips"],
            "census_active_in_source": active,
            "state_roster_id": state_id,
            "state_roster_name": state_name,
            "state_roster_county_name": crow["county_name"] if state_id else "",
            "state_roster_county_code": next((r["county_code"] for r in candidates), "") if state_id else "",
            "state_roster_township_code": next((r["township_code"] for r in candidates), "") if state_id else "",
            "candidate_state_names": candidate_names,
            "review_note": "Inactive Census rows are retained; source status is preserved and not reinterpreted." if active not in {"Y", "YES", "TRUE", "1"} else "",
        })

    for rrow in roster:
        if rrow["roster_id"] in matched_roster_ids:
            continue
        k = key(rrow["county_name"], rrow["township_name"])
        candidates = census_by_key.get(k, [])
        status = "ambiguous_duplicate_key" if candidates else "state_roster_only"
        result.append({
            "record_kind": "state_roster_record",
            "match_status": status,
            "census_unit_id": "; ".join(c["census_unit_id"] for c in candidates),
            "census_name": "; ".join(c["census_name"] for c in candidates),
            "census_county_name": rrow["county_name"] if candidates else "",
            "county_fips": "; ".join(c["county_fips"] for c in candidates),
            "census_active_in_source": "; ".join(c["active_in_source"] for c in candidates),
            "state_roster_id": rrow["roster_id"],
            "state_roster_name": rrow["township_name"],
            "state_roster_county_name": rrow["county_name"],
            "state_roster_county_code": rrow["county_code"],
            "state_roster_township_code": rrow["township_code"],
            "candidate_state_names": "",
            "review_note": "State source does not publish active/inactive status; no status inferred.",
        })

    counts: dict[str, int] = defaultdict(int)
    for row in result:
        counts[row["match_status"]] += 1
    summary: dict[str, object] = {
        "state": "IN",
        "source_snapshot_date": "2026-11-05",
        "census_rows": len(census),
        "state_roster_rows": len(roster),
        "reconciliation_rows": len(result),
        "census_active_rows": sum((r.get("active_in_source", "").upper() in {"Y", "YES", "TRUE", "1"}) for r in census),
        "census_inactive_or_unstated_rows": sum((r.get("active_in_source", "").upper() not in {"Y", "YES", "TRUE", "1"}) for r in census),
        "status_counts": dict(sorted(counts.items())),
        "roster_classification": "supplementary_index_not_certified_complete_legal_roster",
    }
    return result, summary


def main() -> None:
    roster, census = read_rows(ROSTER), read_rows(CENSUS)
    rows, summary = reconcile(roster, census)
    fields = [
        "record_kind", "match_status", "census_unit_id", "census_name",
        "census_county_name", "county_fips", "census_active_in_source",
        "state_roster_id", "state_roster_name", "state_roster_county_name",
        "state_roster_county_code", "state_roster_township_code",
        "candidate_state_names", "review_note",
    ]
    write_csv(CSV_OUT, rows, fields)
    JSON_OUT.write_text(json.dumps({"summary": summary, "records": rows}, indent=2) + "\n", encoding="utf-8")

    counts = summary["status_counts"]
    md = f"""# Indiana township source lane

Snapshot date: 2026-11-05. Scope: Indiana general-purpose Census township records and the statewide DLGF county/township index. This lane is an employer-discovery index only; it does not identify hiring authorities or job sources.

## Finding

**The DLGF list is a supplementary index, not a verified complete legal roster.** The official SBOA Townships page currently states 1,005 Indiana townships. The DLGF county list is dated 2023-05-04 and contains {len(roster)} rows in the published PDF. The 2026 Census snapshot contains {len(census)} rows classified as general-purpose township governments ({summary['census_active_rows']} marked active in that source). Those three totals disagree. The state list does not provide an active/inactive field, and this comparison does not establish legal dissolution, consolidation, or employer status.

## Reconciliation

""" + "\n".join(f"- `{name}`: {count}" for name, count in sorted(counts.items())) + f"""

Rows marked as possible name variants or roster-only remain unresolved. Matching uses county plus normalized township name; normalization removes common `Township of`/`Civil Township of` wording and punctuation. It does not auto-correct spelling or make fuzzy matches. Census active flags are copied verbatim; no Census record is dropped. State-only records are preserved and are not labeled inactive.

## Sources and scope limits

- Census Bureau, 2026 Government Units Listing, general-purpose-government sheet; source registry vintage says released 2026-09-24. The lane snapshot contains only Census ID, Census name, county, county FIPS, township classification, and source active flag.
- Indiana Department of Local Government Finance, [Townships by County](https://www.in.gov/dlgf/files/Townships-by-County.pdf), published as a state data listing and dated 2023-05-04. The lane snapshot contains only county/township codes and names.
- Indiana State Board of Accounts, [Townships](https://secure.in.gov/sboa/political-subdivisions/townships/), current page states there are 1,005 townships. This count is a current cross-check, not a row-level roster.
- Indiana DLGF, [Township Look Up](https://www.in.gov/dlgf/township-look-up/), links the county and city township lists. Its linked county list is the same dated 2023 PDF reviewed here.

No township websites, career pages, ATS endpoints, or job postings were fetched or reviewed. No contact or employment records were included. No database, shared README, or gap register was changed.

## Reproduction

Run `python scripts/public_sector/reconcile_in_township_roster.py` from the repository root. The script reads the two `in_township_*_snapshot.csv` inputs and writes the CSV, JSON, and Markdown outputs offline.
"""
    MD_OUT.write_text(md, encoding="utf-8")
    print(f"census_rows={len(census)}")
    print(f"state_roster_rows={len(roster)}")
    print(f"reconciliation_rows={len(rows)}")
    print("status_counts=" + json.dumps(summary["status_counts"], sort_keys=True))
    print(f"csv={CSV_OUT}")
    print(f"json={JSON_OUT}")
    print(f"markdown={MD_OUT}")


if __name__ == "__main__":
    main()
