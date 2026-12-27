# New Hampshire local-government jurisdiction reconciliation

**Snapshot date:** November 5, 2026  
**Branch:** `codex/public-sector-board-coverage`  
**Scope:** New Hampshire counties, cities, towns, township-coded Census rows, and the state’s unincorporated-place roster. This is a jurisdiction and source-lead inventory, not a complete employer or job-board coverage claim.

## Findings

The 2026 Census Government Units Listing (GUL), General Purpose worksheet, contains **246 candidate rows associated with New Hampshire** when selected by either the GUL state field `NH` or state FIPS `33`. Two rows have a New Hampshire state field but out-of-state FIPS: `PLANTATION OF LINCOLN` (Census ID `166261`, FIPS 23 / Oxford County, Maine) and `TOWN OF BLOOMFIELD` (Census ID `140626`, FIPS 50 / Essex County, Vermont). They are retained as state-field/FIPS conflicts, not assigned to New Hampshire’s roster, and not silently counted as NH governments.

The remaining **244 FIPS-33 rows** reconcile to **10 counties, 13 cities, and 221 towns**. New Hampshire’s Office of Planning and Development (OPD) CSV lists 234 municipalities (city/town) with their counties and planning regions; all 234 normalized names reconcile exactly to the 13 GUL `MUNICIPAL` and 221 GUL `TOWNSHIP` records. The GUL label `TOWNSHIP` is its government-unit type code; in this New Hampshire source it corresponds to the state roster’s towns, not evidence of 221 separate township governments. The state’s official county statute names 10 counties; all ten Census county rows reconcile by name.

The state OPD separately lists **25 unincorporated places**. These are preserved as supplemental geographic/source rows with no Census ID and are not added to the municipal or employer denominator. They may have little or no independent government or hiring authority. New Hampshire has no independent city-county or consolidated county/city record in this reconciled GUL frame; the 13 cities and 10 counties remain distinct records.

| Reconciliation frame | Official/state-source count | Census GUL in-state count | Result |
| --- | ---: | ---: | --- |
| Counties | 10 | 10 | Exact name match; no county-only records |
| Cities and towns | 234 (13 cities + 221 towns in GUL type split) | 234 (13 `MUNICIPAL` + 221 `TOWNSHIP`) | Exact name match; no roster-only or GUL-only names |
| Unincorporated places | 25 | Not counted as a separate employer class | Supplemental rows; no Census ID assigned |
| State-field/FIPS conflicts | — | 2 among 246 candidate rows | Preserved separately: Maine and Vermont FIPS |

## Sources and validation

The 2026 Census GUL ZIP was downloaded from the [Census 2026 Government Units Listing page](https://www.census.gov/data/datasets/2026/econ/gus/public-use-files.html) and its `General Purpose` worksheet was read directly. That worksheet has 38,693 data rows (38,694 including the header). NH OPD’s [Municipal Information page](https://www.nheconomy.com/office-of-planning-development/resources/municipal-information) links the [234-municipality CSV](https://www.nheconomy.com/getmedia/1738929e-d2f2-4ce8-a158-70475da024e7/municipality-county-region.csv) and its [unincorporated-place list](https://www.nheconomy.com/getmedia/7985097c-be72-4f3c-87d6-a43ed348b419/unincorporated-places.pdf). County count/names come from [NH RSA 22:1](https://gc.nh.gov/rsa/html/II/22/22-1.htm).

Validation performed by `scripts/public_sector/build_nh_jurisdiction_reconciliation.py`:

- Selected the raw GUL rows where `STATE=NH` or `FIPS_STATE=33`, preserving the state/FIPS conflicts rather than filtering either away.
- Confirmed 246 candidate IDs are unique and that the repository’s Census-derived seed contains the same 246 NH candidate IDs.
- Compared eight identity/geography fields per ID (Census ID, unit name, type label, state field, state FIPS, county FIPS, place FIPS, and county-area name): **1,968 field comparisons, zero mismatches**. GUL type strings were normalized from `code - label` to the seed’s label representation; values were not altered in the output’s raw GUL fields.
- Crosswalked all 234 OPD municipal names against in-state city/town Census rows: **234 exact normalized matches; zero municipality-only and zero Census-only names**.
- Compared the ten RSA 22:1 county names against Census county rows: **10 exact name matches; zero unmatched names**.
- Retained the OPD unincorporated-place list as 25 additional rows. The output contains **271 rows total** (246 Census candidate rows + 25 unincorporated-place rows); the Census-ID-bearing rows remain unique.
- Recorded SHA-256 source hashes, source paths, row counts, crosswalk results, and fetch-scope checks in `data/public-sector/source-snapshots/NH_reconciliation_snapshot_2026-11-05.json`.

## Employer career and job-board leads

The separate [career-route register](../data/public-sector-coverage/NH_career_route_leads_2026-11-05.csv) records six discovery leads:

- **NH Municipal Association classifieds**: an association-hosted Employment category with city/town employers. It is a useful statewide discovery lead, but no participant roster or total employer coverage was established; NHMA is not itself the hiring employer.
- **NH Government Finance Officers Association postings**: the association’s published policy describes a narrower class of city, town, and county finance, accounting, and administrator/manager roles.
- Official employer career-route candidates for **Belknap County, Cheshire County, Strafford County, and the City of Dover**. These demonstrate that county/city hiring pages exist; they are not a representative sample or a completeness claim.
- Every Census `WEB_ADDRESS` candidate remains in the jurisdiction CSV as an **unverified homepage candidate**, not a verified careers route.
- Belknap, Cheshire, and Strafford County, plus City of Dover, have their search-indexed career-route leads cross-referenced on the corresponding GUL jurisdiction rows. Remaining jurisdictions have no careers URL verified in this bounded lane.

Only source search results and official directory/statute pages were used to identify these leads. No individual career route or posting page was requested; no redirect was followed. Robots status and employer/vendor terms were not assessed. **Robots permission would not establish reuse authorization**; no feed was tested and no job content was collected. Verify employer parentage, current route, page terms, and explicit API/reuse permission before any automated fetch or integration.

## Limits and remaining work

- The OPD municipal CSV supplies a current 234-name list and county/planning-region columns but does not state a publication date in the downloaded file. Its source vintage is recorded as `retrieved 2026-11-05; file publication date not stated`.
- RSA 22:1 is the state’s county list; it is not a comprehensive hiring-authority roster for county departments, courts, schools, authorities, or special districts.
- The unincorporated-place PDF provides names, not a complete county assignment, employer identity, or employment authority for each place. Those fields remain blank instead of inferred.
- The Census General Purpose sheet’s `ACTIVE` field is retained per row; it does not establish current hiring activity. No record is interpreted as an open vacancy.
- Search snippets can be stale and do not prove current career-page content, portal participation, feed availability, or legal reuse rights.
- No database, production configuration, import, push, or deployment was touched.

## Artifacts

- `data/public-sector-coverage/NH_jurisdiction_reconciliation_2026-11-05.csv` — row-level Census and supplemental roster crosswalk.
- `data/public-sector-coverage/NH_career_route_leads_2026-11-05.csv` — route leads, evidence basis, and access holds.
- `data/public-sector/source-snapshots/NH_reconciliation_snapshot_2026-11-05.json` — validation results and source hashes.
- `scripts/public_sector/build_nh_jurisdiction_reconciliation.py` — offline repeatable builder; it makes no network requests.
- Retained downloaded source inputs under `data/public-sector-coverage/NH_source_*_2026-11-05.*`.
