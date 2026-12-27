#!/usr/bin/env python3
"""Build New Hampshire jurisdiction reconciliation from retained official sources.

No network requests are made. The builder reads the downloaded 2026 Census GUL,
NH OPD municipality roster, and NH OPD unincorporated-place roster snapshots.
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import re
import zipfile
from collections import Counter
from datetime import date
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / "data/public-sector-coverage"
GUL_ZIP = BASE / "NH_source_gul_2026-11-05.zip"
MUNICIPAL_CSV = BASE / "NH_source_municipal_2026-11-05.csv"
UNINCORP_PDF = BASE / "NH_source_unincorporated_2026-11-05.pdf"
SEED = ROOT / "data/public-sector/public_employer_inventory_seed_2026.csv"
OUT = BASE / "NH_jurisdiction_reconciliation_2026-11-05.csv"
ROUTES = BASE / "NH_career_route_leads_2026-11-05.csv"
SNAPSHOT = ROOT / "data/public-sector/source-snapshots/NH_reconciliation_snapshot_2026-11-05.json"

CENSUS_URL = "https://www.census.gov/data/datasets/2026/econ/gus/public-use-files.html"
GUL_URL = "https://www2.census.gov/programs-surveys/gus/datasets/2026/gov_units_2026.zip"
OPD_MUNICIPAL_PAGE = "https://www.nheconomy.com/office-of-planning-development/resources/municipal-information"
OPD_MUNICIPAL_CSV = "https://www.nheconomy.com/getmedia/1738929e-d2f2-4ce8-a158-70475da024e7/municipality-county-region.csv"
OPD_UNINCORPORATED_PDF = "https://www.nheconomy.com/getmedia/7985097c-be72-4f3c-87d6-a43ed348b419/unincorporated-places.pdf"
COUNTY_STATUTE = "https://gc.nh.gov/rsa/html/II/22/22-1.htm"

COUNTY_NAMES = ["ROCKINGHAM", "STRAFFORD", "BELKNAP", "CARROLL", "MERRIMACK",
                "HILLSBOROUGH", "CHESHIRE", "SULLIVAN", "GRAFTON", "COOS"]
UNINCORPORATED = [
    "Atkinson and Gilmanton Academy Grant", "Bean's Grant", "Bean's Purchase",
    "Cambridge", "Chandler's Purchase", "Crawford's Purchase", "Cutt's Grant",
    "Dix's Grant", "Dixville", "Erving's Location", "Green's Grant",
    "Hadley's Purchase", "Hale's Location", "Kilkenny", "Livermore",
    "Low and Burbank's Grant", "Martin's Location", "Millsfield", "Odell",
    "Pinkham's Grant", "Sargent's Purchase", "Second College Grant", "Success",
    "Thompson and Meserve's Purchase", "Wentworth's Location",
]

CAREER_LEADS = [
    {
        "lead_id": "NH-AGG-NHMA-CLASSIFIEDS",
        "employer_name": "New Hampshire Municipal Association member-employer classifieds",
        "employer_scope": "Association-hosted employment classifieds; reported municipal employer participation, not a complete roster",
        "route_url": "https://www.nhmunicipal.org/classifieds?page=1",
        "source_url": "https://www.nhmunicipal.org/membership",
        "lead_basis": "Official NHMA classifieds search result identifies Employment category and city/town employers; the association describes city and town membership.",
        "route_type": "association_aggregator",
        "route_status": "discovery_lead_only",
    },
    {
        "lead_id": "NH-COUNTY-BELKNAP-EMPLOYMENT",
        "employer_name": "Belknap County",
        "employer_scope": "County employer",
        "route_url": "https://www.belknapcounty.gov/DocumentCenter/View/1274/employment",
        "source_url": "https://www.belknapcounty.gov/",
        "lead_basis": "Official county-hosted employment document indexed by search; route not opened.",
        "route_type": "employer_career_lead",
        "route_status": "discovery_lead_only",
    },
    {
        "lead_id": "NH-COUNTY-CHESHIRE-CAREERS",
        "employer_name": "Cheshire County",
        "employer_scope": "County employer; departments and affiliated facilities may have separate hiring channels",
        "route_url": "https://co.cheshire.nh.us/work-with-us/career-opportunities/",
        "source_url": "https://co.cheshire.nh.us/",
        "lead_basis": "Official county career-opportunities route surfaced by search; page not opened.",
        "route_type": "employer_career_lead",
        "route_status": "discovery_lead_only",
    },
    {
        "lead_id": "NH-COUNTY-STRAFFORD-EMPLOYMENT",
        "employer_name": "Strafford County",
        "employer_scope": "County employer; corrections and county facilities may publish separate routes",
        "route_url": "https://www.co.strafford.nh.us/county-information/county-employment-opportunities",
        "source_url": "https://www.co.strafford.nh.us/",
        "lead_basis": "Official county employment-opportunities route surfaced by search; page not opened.",
        "route_type": "employer_career_lead",
        "route_status": "discovery_lead_only",
    },
    {
        "lead_id": "NH-CITY-DOVER-EMPLOYMENT",
        "employer_name": "City of Dover",
        "employer_scope": "City employer",
        "route_url": "https://www.dover.nh.gov/government/city-operations/executive/human-resources/employment/",
        "source_url": "https://www.dover.nh.gov/",
        "lead_basis": "Official City HR employment route surfaced by search; route and application portal not opened.",
        "route_type": "employer_career_lead",
        "route_status": "discovery_lead_only",
    },
    {
        "lead_id": "NH-ASSOCIATION-NHGFOA-POSTING-POLICY",
        "employer_name": "New Hampshire Government Finance Officers Association job postings",
        "employer_scope": "Limited job categories: finance, accounting, and administrator/manager roles in cities, towns, and counties",
        "route_url": "https://www.nhgfoa.org/home/files/job-posting-policy",
        "source_url": "https://www.nhgfoa.org/",
        "lead_basis": "Association's published job-posting policy defines municipal/county role categories; not a general-purpose job board.",
        "route_type": "association_aggregator",
        "route_status": "discovery_lead_only",
    },
]
EMPLOYER_ROUTE_BY_ENTITY = {
    ("1", "BELKNAP"): "NH-COUNTY-BELKNAP-EMPLOYMENT",
    ("1", "CHESHIRE"): "NH-COUNTY-CHESHIRE-CAREERS",
    ("1", "STRAFFORD"): "NH-COUNTY-STRAFFORD-EMPLOYMENT",
    ("2", "DOVER"): "NH-CITY-DOVER-EMPLOYMENT",
}

def norm(s: object) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(s or "").upper().replace("&", "AND"))

def name_without_prefix(s: object) -> str:
    v = str(s or "").strip().upper()
    for prefix in ("COUNTY OF ", "CITY OF ", "TOWN OF ", "PLANTATION OF "):
        if v.startswith(prefix):
            return v[len(prefix):]
    return v

def sha(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for b in iter(lambda: f.read(1024 * 1024), b""):
            h.update(b)
    return h.hexdigest()

def read_seed() -> dict[str, dict[str, str]]:
    with SEED.open(encoding="utf-8-sig", newline="") as f:
        return {r["census_unit_id"]: r for r in csv.DictReader(f)
                if r["source_sheet"] == "General Purpose" and (r["state"] == "NH" or r["fips_state"] == "33")}

def main() -> None:
    with zipfile.ZipFile(GUL_ZIP) as z:
        xlsx_name = next(n for n in z.namelist() if n.lower().endswith(".xlsx"))
        workbook_bytes = z.read(xlsx_name)
    wb = openpyxl.load_workbook(io.BytesIO(workbook_bytes), read_only=True, data_only=True)
    ws = wb["General Purpose"]
    values = ws.iter_rows(values_only=True)
    headers = [str(x).strip() for x in next(values)]
    raw_nh = []
    for row in values:
        r = dict(zip(headers, row))
        if r.get("CENSUS_ID_PID6") is not None and (str(r.get("STATE", "")).strip().upper() == "NH" or str(r.get("FIPS_STATE", "")).strip() == "33"):
            raw_nh.append(r)

    with MUNICIPAL_CSV.open(encoding="utf-8-sig", newline="") as f:
        municipal_rows = list(csv.reader(f))
    municipalities = [{"name": x[0].strip(), "county": x[1].strip(), "planning_region": x[2].strip()}
                      for x in municipal_rows if len(x) >= 3]
    assert all(r["name"] and r["county"] and r["planning_region"] for r in municipalities)
    mun_by_norm = {norm(r["name"]): r for r in municipalities}
    assert len(municipalities) == 234 and len(mun_by_norm) == 234
    county_by_norm = {norm(n): n for n in COUNTY_NAMES}
    uninc_by_norm = {norm(n): n for n in UNINCORPORATED}
    route_by_id = {r["lead_id"]: r for r in CAREER_LEADS}

    # Preserve source-workbook rows as Census-origin records and append the full
    # state-only unincorporated-place frame with no fabricated GUL identifier.
    out_rows = []
    for r in raw_nh:
        ident = str(r["CENSUS_ID_PID6"]).strip()
        nm = str(r["UNIT_NAME"] or "").strip()
        unit_type = str(r["UNIT_TYPE"] or "").strip()
        code = unit_type.split(" - ", 1)[0]
        short = name_without_prefix(nm)
        fips_state = str(r["FIPS_STATE"] or "").zfill(2)
        state_conflict = "match" if str(r["STATE"] or "").strip().upper() == "NH" and fips_state == "33" else "state_field_fips_conflict"
        if state_conflict != "match":
            match = None
            roster_status = "state_field_fips_conflict_not_matched_to_nh_roster"
            roster_name = ""
        elif code == "1":
            match = county_by_norm.get(norm(short))
            roster_status = "exact_county_roster_match" if match else "unmatched_county"
            roster_name = match or ""
        elif code == "2":
            match = mun_by_norm.get(norm(short))
            roster_status = "exact_municipal_roster_match" if match else "unmatched_city"
            roster_name = match["name"] if match else ""
        elif code == "3":
            match = mun_by_norm.get(norm(short))
            roster_status = "exact_municipal_roster_match" if match else ("unincorporated_place_exact_name" if norm(short) in uninc_by_norm else "not_in_municipal_roster")
            roster_name = match["name"] if match else (uninc_by_norm.get(norm(short), ""))
        else:
            roster_status, roster_name = "unexpected_type", ""
        route_id = EMPLOYER_ROUTE_BY_ENTITY.get((code, norm(roster_name))) if state_conflict == "match" else None
        route = route_by_id.get(route_id or "")
        out_rows.append({
            "record_id": f"census-gul:{ident}", "record_origin": "2026_census_gul_general_purpose",
            "census_id_pid6": ident, "census_unit_name": nm, "census_unit_type": unit_type,
            "census_title": str(r.get("TITLE") or ""), "census_state_field": str(r.get("STATE") or ""),
            "census_fips_state": fips_state, "census_fips_county": str(r.get("FIPS_COUNTY") or "").zfill(3),
            "census_fips_place": str(r.get("FIPS_PLACE") or "").zfill(5),
            "census_county_area_name": str(r.get("COUNTY_AREA_NAME") or ""),
            "census_active_flag": str(r.get("ACTIVE") or ""), "source_vintage": "2026 Census Government Units Listing; release 2026-09-24",
            "state_roster_name": roster_name, "state_roster_type": ("county" if code == "1" else ("city" if code == "2" else ("town" if roster_status == "exact_municipal_roster_match" else "not_matched_due_to_fips_conflict" if state_conflict != "match" else "unresolved_township_type"))),
            "state_roster_county": (match["county"] if code in ("2", "3") and isinstance(match, dict) else (roster_name if code == "1" else "")),
            "state_roster_source": COUNTY_STATUTE if code == "1" else OPD_MUNICIPAL_CSV,
            "state_roster_source_vintage": ("NH RSA 22:1 current online text retrieved 2026-11-05" if code == "1" else "NH OPD municipal CSV retrieved 2026-11-05; publication date not stated"),
            "reconciliation_status": roster_status, "state_fips_conflict": state_conflict,
            "homepage_candidate_url": str(r.get("WEB_ADDRESS") or ""), "homepage_fetch_status": "not_fetched",
            "career_route_lead_reference": route_id or "", "career_route_status": "discovery_lead_only_search_indexed_unfetched" if route else "not_reviewed_per_entity", "career_route_url": route["route_url"] if route else "",
            "robots_status": "not_checked", "terms_status": "not_reviewed",
            "reuse_authorization": "not_established", "posting_page_fetch_status": "not_fetched",
            "reconciliation_note": "Raw Census row retained. Homepage URL is an unverified Census candidate; no employer page or redirect was requested." + (" State field/FIPS conflict is retained; FIPS identifies an out-of-state record. It is not matched to a similarly named NH entity." if state_conflict != "match" else ""),
        })

    for place in UNINCORPORATED:
        # Some historical geographic names can overlap township records; retain
        # the official state roster separately without assigning a Census ID.
        if any(norm(x["state_roster_name"]) == norm(place) and x["record_origin"] == "2026_census_gul_general_purpose" for x in out_rows):
            status = "official_unincorporated_place_also_has_gul_row"
        else:
            status = "supplemental_unincorporated_place_not_independent_municipality"
        out_rows.append({
            "record_id": "nh-opd-unincorporated:" + norm(place), "record_origin": "nh_opd_unincorporated_places_roster",
            "census_id_pid6": "", "census_unit_name": "", "census_unit_type": "", "census_title": "",
            "census_state_field": "", "census_fips_state": "", "census_fips_county": "", "census_fips_place": "",
            "census_county_area_name": "", "census_active_flag": "", "source_vintage": "NH OPD unincorporated-place roster; retrieved 2026-11-05; publication date not stated",
            "state_roster_name": place, "state_roster_type": "unincorporated_place", "state_roster_county": "",
            "state_roster_source": OPD_UNINCORPORATED_PDF, "state_roster_source_vintage": "NH OPD unincorporated-place roster retrieved 2026-11-05; publication date not stated", "reconciliation_status": status,
            "state_fips_conflict": "not_applicable_no_census_id", "homepage_candidate_url": "",
            "homepage_fetch_status": "not_fetched", "career_route_status": "not_applicable_no_independent_employer_established",
            "career_route_url": "", "robots_status": "not_checked", "terms_status": "not_reviewed",
            "reuse_authorization": "not_established", "posting_page_fetch_status": "not_fetched",
            "reconciliation_note": "Official state list classifies this as an unincorporated place. It is retained as a geographic/source row, not counted as a separate municipality or employer; Census ID and county crosswalk not invented.",
        })

    fields = list(out_rows[0])
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields); w.writeheader(); w.writerows(out_rows)

    route_fields = ["lead_id", "employer_name", "employer_scope", "route_url", "source_url", "lead_basis", "route_type", "route_status", "route_page_fetch_status", "posting_page_fetch_status", "redirect_followed", "robots_status", "terms_status", "reuse_authorization", "notes"]
    with ROUTES.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=route_fields); w.writeheader()
        for lead in CAREER_LEADS:
            w.writerow({**lead, "route_page_fetch_status": "not_fetched", "posting_page_fetch_status": "not_fetched", "redirect_followed": "no", "robots_status": "not_checked", "terms_status": "not_reviewed", "reuse_authorization": "not_established", "notes": "Search-indexed official lead only; no page request or redirect was followed. Not evidence of feed availability, completeness, or access permission."})

    seed = read_seed()
    seed_nh = {k: v for k, v in seed.items() if v.get("state") == "NH" or v.get("fips_state") == "33"}
    raw_by_id = {str(r["CENSUS_ID_PID6"]).strip(): r for r in raw_nh}
    seed_by_id = {k: v for k, v in seed_nh.items()}
    common = set(raw_by_id) & set(seed_by_id)
    identity_fields = [("census_unit_id", "CENSUS_ID_PID6"), ("entity_name", "UNIT_NAME"), ("entity_type_label", "UNIT_TYPE"), ("state", "STATE"), ("fips_state", "FIPS_STATE"), ("fips_county", "FIPS_COUNTY"), ("fips_place", "FIPS_PLACE"), ("county_area_name", "COUNTY_AREA_NAME")]
    mismatches = []
    for ident in sorted(common):
        for sf, rf in identity_fields:
            a = str(seed_by_id[ident].get(sf, "") or "").strip()
            b = str(raw_by_id[ident].get(rf, "") or "").strip()
            if sf == "entity_type_label":
                b = b.split(" - ", 1)[-1].strip()
            if sf == "fips_state": a = a.zfill(2); b = b.zfill(2)
            if sf == "fips_county": a = a.zfill(3); b = b.zfill(3)
            if sf == "fips_place": a = a.zfill(5); b = b.zfill(5)
            if a != b: mismatches.append({"id": ident, "field": sf, "seed": a, "gul": b})
    counts = Counter(str(r["UNIT_TYPE"]).split(" - ", 1)[0] for r in raw_nh)
    census_nh = [r for r in raw_nh if str(r.get("FIPS_STATE") or "").zfill(2) == "33"]
    census_types = Counter(str(r["UNIT_TYPE"]).split(" - ", 1)[0] for r in census_nh)
    municipal_gul = [r for r in census_nh if str(r["UNIT_TYPE"]).startswith("2 -") or str(r["UNIT_TYPE"]).startswith("3 -")]
    gul_municipal_names = {norm(name_without_prefix(r["UNIT_NAME"])) for r in municipal_gul}
    roster_names = {norm(r["name"]) for r in municipalities}
    roster_only = sorted(roster_names - gul_municipal_names)
    gul_only = sorted(gul_municipal_names - roster_names)
    county_gul = {norm(name_without_prefix(r["UNIT_NAME"])) for r in census_nh if str(r["UNIT_TYPE"]).startswith("1 -")}
    county_only = sorted(county_gul - {norm(x) for x in COUNTY_NAMES})
    county_missing = sorted({norm(x) for x in COUNTY_NAMES} - county_gul)
    source_hashes = {p.name: sha(p) for p in [GUL_ZIP, MUNICIPAL_CSV, UNINCORP_PDF]}
    metrics = {
        "snapshot_date": "2026-11-05", "census_worksheet": "General Purpose", "raw_worksheet_rows_including_header": ws.max_row,
        "census_candidates_state_field_NH_or_fips_33": len(raw_nh), "census_in_state_fips_33_rows": len(census_nh),
        "census_candidate_type_counts": dict(counts), "census_in_state_type_counts": dict(census_types),
        "census_state_field_fips_conflict_count": sum(1 for r in raw_nh if str(r.get("STATE") or "").strip().upper() != "NH" or str(r.get("FIPS_STATE") or "").zfill(2) != "33"),
        "official_municipal_roster_rows": len(municipalities), "official_municipal_roster_unique_names": len(roster_names),
        "municipal_roster_only_names": roster_only, "census_municipal_only_names": gul_only,
        "official_county_roster_count": len(COUNTY_NAMES), "census_county_only_names": county_only, "official_county_only_names": county_missing,
        "official_unincorporated_place_count": len(UNINCORPORATED), "row_level_csv_rows": len(out_rows),
        "raw_gul_ids_unique": len(raw_by_id) == len(raw_nh), "seed_ids_equal_raw_gul_ids": set(seed_by_id) == set(raw_by_id),
        "seed_to_gul_identity_fields_checked_per_id": len(identity_fields), "seed_to_gul_mismatch_count": len(mismatches), "seed_to_gul_mismatches": mismatches,
        "csv_census_ids_unique": len([r for r in out_rows if r["census_id_pid6"]]) == len({r["census_id_pid6"] for r in out_rows if r["census_id_pid6"]}),
        "career_leads": len(CAREER_LEADS), "career_route_pages_fetched": 0, "posting_pages_fetched": 0, "redirects_followed": 0,
        "db_or_production_writes": 0, "source_sha256": source_hashes,
        "sources": {"census_dataset": CENSUS_URL, "census_download": GUL_URL, "nh_opd_municipal_page": OPD_MUNICIPAL_PAGE, "nh_opd_municipal_csv": OPD_MUNICIPAL_CSV, "nh_opd_unincorporated_pdf": OPD_UNINCORPORATED_PDF, "county_statute": COUNTY_STATUTE},
    }
    SNAPSHOT.parent.mkdir(parents=True, exist_ok=True)
    SNAPSHOT.write_text(json.dumps(metrics, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({k: v for k, v in metrics.items() if k not in ("source_sha256", "sources", "seed_to_gul_mismatches")}, indent=2))
    assert len(raw_nh) == 246 and len(census_nh) == 244
    assert counts == Counter({"3": 223, "2": 13, "1": 10})
    assert not roster_only and not gul_only and not county_only and not county_missing
    assert len(UNINCORPORATED) == 25 and len(out_rows) == 271
    assert len(raw_by_id) == len(raw_nh) and set(seed_by_id) == set(raw_by_id) and not mismatches
    assert metrics["csv_census_ids_unique"]

if __name__ == "__main__":
    main()
