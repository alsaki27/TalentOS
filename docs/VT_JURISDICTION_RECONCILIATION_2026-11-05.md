# Vermont jurisdiction reconciliation — 2026 Census GUL

**Snapshot:** 2026-11-05  
**Branch:** `codex/public-sector-board-coverage`  
**Scope:** Vermont county, municipal, town, and township rows in the 2026 Census Government Units Listing (GUL) General Purpose sheet. This is an identity reconciliation and career-route discovery register; it is not a hiring-employer inventory or collection authorization.

## Result

The 2026 GUL contains **290** Vermont-FIPS general-purpose records: **14 COUNTY, 39 MUNICIPAL, and 237 TOWNSHIP**. Census describes its 2026 file as an independent-government listing. The 2025–2026 Vermont State Manual reports 14 counties, 10 cities, and 237 towns; its published 31-village figure is not directly concordant with the Census municipal type or the Secretary of State (SOS) guide's village index. The source counts are therefore recorded separately rather than combined into a single “municipality” total. ([Census 2026 GUL](https://www.census.gov/data/datasets/2026/econ/gus/public-use-files.html), [VT State Manual, Local Government Jurisdictions](https://outside.vermont.gov/dept/sos/VSARA/Publications/Vermont_LegislativeDirectory_StateManual_current.pdf), [VT SOS 2026 Clerk Guide](https://outside.vermont.gov/dept/sos/Elections_Division/voters/guide_vermonts_town_clerks_treasurers_county.pdf))

The statewide town and city comparison uses the SOS guide’s January 2026 clerk directory and the State Manual’s jurisdiction counts. Its explicit city list is ten cities. A normalized name-and-county comparison reconciled 233 town rows to guide headings; four rows remain individually ambiguous in the PDF text extraction, although the Census town count (237) equals the State Manual’s published total. Those four are retained and flagged in the CSV. This is a source-extraction limitation, not evidence that the towns are absent.

All **14 county** rows match the SOS county-clerk directory by county name and Census county FIPS. All **10 cities** match the SOS guide’s city list. **29 of the 39 Census MUNICIPAL rows are village-labelled** and match entries marked `V` in the SOS guide’s Village, Place & Post Office Name Cross-Reference Index. The Census uses the entity type MUNICIPAL for both city and incorporated-village units; names such as villages are not folded into their host town.

Seven additional names marked `V` in the SOS guide index have no corresponding 2026 GUL MUNICIPAL row: **Cabot, Jericho, Lyndonville, North Westminster, Northfield, Perkinsville, and Waterbury**. They are included as supplemental rows with no invented Census ID. The State Manual summary says 31 villages, whereas the Jan. 2026 SOS reference index contains 36 `V` entries. Since the sources do not provide a matched, equivalent independent-government roster for this difference, the seven rows remain unresolved reference leads and are not added to the 290-row Census denominator. ([SOS village index](https://outside.vermont.gov/dept/sos/Elections_Division/voters/guide_vermonts_town_clerks_treasurers_county.pdf), [State Manual counts](https://outside.vermont.gov/dept/sos/VSARA/Publications/Vermont_LegislativeDirectory_StateManual_current.pdf))

## Census frame and validation

The frame includes every General Purpose record with Vermont FIPS state `50` or source state field `VT`. Using both fields preserves **two state/FIPS conflicts** rather than filtering them away:

| Census ID | Census name | State field | FIPS state / county | Reconciliation |
|---|---|---|---|---|
| `140626` | TOWN OF BLOOMFIELD | NH | 50 / 009 | Retained as a Vermont-FIPS Census row. The SOS guide lists Bloomfield in Essex County, Vermont; its mailing address is in New Hampshire. |
| `176637` | TOWN OF SUDBURY | MA | 50 / 021 | Retained as a Vermont-FIPS Census row. The SOS guide lists Sudbury in Rutland County, Vermont. |

The Census GUL General Purpose worksheet was downloaded from the official Census URL and checked row by row against the 290 Census-origin CSV rows. **All 290 Census IDs matched exactly; all eight checked identity/geography fields matched; zero ID or field mismatches.** The checked fields were Census ID, unit name, type, state, state FIPS, county FIPS, place FIPS, and county-area name. The official workbook has 38,693 data rows on the General Purpose sheet (38,694 including the header; 19 columns). Source ZIP and workbook SHA-256 hashes, the sorted Census-ID-set hash, counts, and validation result are in the snapshot JSON.

The General Purpose worksheet has no `ACTIVE` column. The existing repository seed marks these source rows `Y`; that derived value is retained but is not represented as a separate raw GUL activity flag. Consequently, there are no inactive-status values to reconcile from this sheet, and this review does not infer inactive or dissolved entities from absence. The seven SOS-only village-index rows have blank Census IDs and are not counted as inactive Census rows.

## Career-route discovery and access controls

VLCT (Vermont League of Cities and Towns) publishes **Vermont Town Careers** as a discovery lead for local-government employment and says its Classifieds and Vermont Town Careers listings cross-post. VLCT also describes all towns and cities as members, but the sources reviewed do not provide a board participant roster or denominator. The route is not crosswalked to any individual Census unit; it cannot be interpreted as proof that a particular town, city, village, or county hires through the service. ([VLCT recruitment services](https://www.vlct.org/recruitment-services), [VLCT launch announcement](https://www.vlct.org/news/vermont-league-cities-and-towns-launches-vermont-town-careers-strengthen-municipal-workforces))

The VLCT `www` host’s `robots.txt` returned HTTP 200. The wildcard rules do not disallow `/vtc/jobs` or `/classifieds`, and contain no `Crawl-delay` directive. The bare `vlct.org/robots.txt` request redirected to the same canonical `www` robots file. This is a robots result only: **terms were not reviewed and content-reuse authorization is not established**. No route page, job listing, posting detail, or application flow was requested. The external brand-domain lead `https://vermonttowncareers.org/` was not robots-checked and remains fail-closed; no request was made to it. Full route-by-route policy fields and the robots body hash are in the separate career-route CSV.

Career-route searches surfaced indexed result snippets that included posting text. Those snippets were not opened as destination pages, copied into the artifacts, or used as job evidence. No direct posting or destination request was made. The row-level register carries individual route status, robots, terms, and reuse authorization in separate columns; it does not equate a robots allowance with permission.

## Unresolved items and limits

- Four town names (Addison, Hinesburg, Albany, and Waitsfield) did not resolve in the automated PDF heading extraction. The source count reconciles at 237, and the four Census rows remain present with an ambiguity status; confirm them against a machine-readable or visually reviewed SOS roster before using the crosswalk as a certified row-by-row state roster.
- The SOS State Manual’s 31-village total and the January 2026 guide’s 36 `V` index entries are not reconciled to independent Census government status. Keep all seven guide-only names and their parent-town reference in the CSV; do not assign a Census ID or assume separate hiring authority.
- Vermont counties are retained because the Census identifies them as COUNTY general-purpose rows. County-clerk listings establish a state roster match, not countywide hiring authority; no county career route was established here.
- VLCT is a statewide discovery lead, not a complete board-coverage claim. No employer participation count, site terms review, or reuse grant was identified. Individual municipal homepages and career destinations were not reviewed, and no vacancy freshness or posting completeness was assessed.
- The source General Purpose worksheet provides no inactive flag. No claim is made about entities omitted from that official Census frame.

## Artifact paths

- Row-level Census and supplemental roster reconciliation: `data/public-sector-coverage/VT_jurisdiction_reconciliation_2026-11-05.csv` — 290 Census rows plus seven SOS-only village-reference rows.
- Separate career-route and robots/terms/reuse register: `data/public-sector-coverage/VT_career_route_leads_2026-11-05.csv` — two VLCT paths with robots preflight and one external-domain lead left unreviewed/fail-closed.
- Validation and source snapshot metadata: `data/public-sector/source-snapshots/VT_reconciliation_snapshot_2026-11-05.json`.
- Offline builder: `scripts/public_sector/build_vt_jurisdiction_reconciliation.py`.
- This report: `docs/VT_JURISDICTION_RECONCILIATION_2026-11-05.md`.

The builder reads the repository’s existing Census-derived seed and makes no network requests. No shared master plan, shared register, DB, imports, activation, production configuration, push, or deployment was changed.
