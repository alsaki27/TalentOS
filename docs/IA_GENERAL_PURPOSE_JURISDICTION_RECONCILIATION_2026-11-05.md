# Iowa general-purpose jurisdiction reconciliation

**As of:** 2026-11-05 (America/New_York)  
**Worktree:** `codex/public-sector-board-coverage`  
**Scope:** Iowa general-purpose county and municipal governments in the 2026 Census Government Units Listing (GUL), plus explicit Census FIPS-conflict and association-only exception rows. This is an identity and discovery reconciliation, not a complete career-page audit or authorization to collect vacancies.

## Reconciled frame

| Measure | Rows | Treatment |
|---|---:|---|
| Census GUL records with Iowa state FIPS 19 | 1,038 | Included frame: 99 COUNTY + 939 MUNICIPAL |
| County-equivalents distinct from counties | 0 | Iowa frame contains 99 counties and no separate county-equivalent type |
| Census records typed TOWN | 0 | Iowa incorporated units are classified as MUNICIPAL in this GUL slice |
| Census records typed TOWNSHIP with FIPS 19 | 0 | Iowa townships are administrative subdivisions, not separate Census governments |
| Iowa-labeled Census rows with non-Iowa state FIPS | 3 | Retained in CSV, excluded from Iowa FIPS denominator: one MUNICIPAL (FIPS 29) and two TOWNSHIP (FIPS 46) |
| Total Census rows retained for Iowa-state review | 1,041 | 1,038 in-frame + 3 FIPS conflicts; IDs are unique |
| Iowa League city-list rows parsed | 947 | 937 exact normalized matches + 2 probable name variants + 6 unmatched municipality candidates + 2 county-named scope anomalies |
| County directory cross-check | 99 of 99 | ISAC county names reconcile to the 99 Census county records |
| Total CSV rows | 1,047 | 1,041 Census-derived records + 6 unmatched League entries |

The 939 municipal IDs have 939 unique Census place codes; the 99 county records have 99 unique county codes. Every included record has state label `IA` and FIPS state `19`. There are no duplicate Census IDs in the 1,041 Iowa-labeled General Purpose rows reviewed. The Census-derived discovery queue does not expose a row-level active/inactive flag; the CSV marks activity status as **not explicitly coded** and does not infer inactive status from a missing roster match.

The two probable name variants remain visible rather than being merged silently: Census `CITY OF SUMNER CITY` (ID `207994`, county area Bremer) vs. League `Sumner` (League counties Bremer, Fayette); and Census `CITY OF DECATUR CITY` (ID `164366`, Decatur County) vs. League `Decatur`. County context is compatible, but the League list is not a certified legal roster, so both remain `probable_name_variant_county_compatible`. Six League entries have no matching Iowa FIPS-19 MUNICIPAL record in the local 2026 GUL queue: Center Junction (Jones), Delphos (Ringgold), Hepburn (Page), Millville (Clayton), Mount Union (Henry), and Pioneer (Humboldt). They are preserved as association-only records without Census IDs and without an inferred inactive/active status. The League page also contains `Appanoose County` and `Clayton County` under its city-list source; these are noted as scope anomalies on their corresponding county rows and do not inflate the municipality count.

## Iowa townships and town labels

The GUL has **zero** Iowa general-purpose TOWNSHIP records when scoped to FIPS state `19`. The two Iowa-labeled records typed TOWNSHIP have South Dakota FIPS state `46` and are preserved as conflicts, not Iowa township entities. The Legislative Services Agency's township reference states that Iowa townships are administrative subdivisions, are not counted as separate Census governments, and numbers 1,586. That statewide administrative count is contextual only: this lane did not obtain a row-level township roster, and township units are not appended as Census GUL identities. The distinct Census type label `TOWN` is also absent; incorporated cities/towns appear under `MUNICIPAL`.

## Career-route leads, robots policy, terms, and authorization

These gates are recorded separately. A source listing or robots allowance is not permission to reuse job content.

- **Statewide route lead:** Iowa DAS's [State Employment page](https://das.iowa.gov/state-employment) describes public openings across 16 state agencies and directs applicants to the Iowa GovernmentJobs/NEOGOV tenant. This is a verified statewide applicant-route lead, not a route for the 99 counties or 939 municipalities. The statewide source was already present in the shared source registry, reviewed 2026-11-04; it was not copied into or used to update that register.
- **County and municipal leads:** the [ISAC County Directory](https://www.iowacounties.org/member-resources/county-directory/) and [Iowa League of Cities directory](https://iowaleague.org/cities-in-iowa/) are identity/homepage leads only. Census homepage candidates and League website links were not followed to employer destinations. No local career route is asserted from directory membership or a homepage URL.
- **Robots preflight:** robots.txt was requested first for `iowaleague.org`, `iowacounties.org`, `das.iowa.gov`, `legis.iowa.gov`, `iowa.gov`, and `census.gov`; each returned HTTP 200. The reviewed identity-source paths were allowed for the `User-agent: *` rules. These rules show no applicable general-agent crawl delay on those paths. The Census file's 15-second delay is specific to Googlebot; Yahoo/Bing delays are agent-specific. No robots files for linked local-government destination hosts were checked. No linked city/county career destination, posting, job-detail, application page, or GovernmentJobs tenant page was requested.
- **Vendor terms:** NEOGOV's [Terms of Use](https://www.neogov.com/terms-of-use) (effective 2025-08-22) expressly prohibit page-scraping, robots, spiders, and similar automated access, and state the restriction also covers customer content hosted on public-facing GovernmentJobs career pages. Consequently the Iowa statewide tenant is a terms hold for automated collection; robots permission was not treated as a substitute and the tenant's robots file was not fetched.
- **Other destination terms:** not reviewed. A robots allowance, public homepage link, Census homepage candidate, or association directory entry does not establish reuse rights.
- **Reuse authorization:** no written permission or API/feed grant for automated job-content reuse was found for the local-government candidates. The League's [membership information usage statement](https://iowaleague.org/wp-content/uploads/ILOCMembershipInformationUsageStatement.pdf) describes controlled access to membership contact data and limited external sharing; it is not a blanket reuse grant for the directory or municipal job content. Do not infer authorization from public visibility.

No career destinations or postings were fetched, no crawl delay was incurred at destination hosts, and no unauthorized requests were attempted. Any later local career-route discovery must preflight each destination's robots.txt, honor its applicable crawl delay, then review terms and obtain an appropriate reuse authorization separately before any automated job-content access.

## Sources and provenance

1. **Identity denominator:** U.S. Census Bureau, [2026 Government Units Listing public-use files](https://www.census.gov/data/datasets/2026/econ/gus/public-use-files.html), released 2026-09-24. The local discovery queue records vintage `2026 Government Units Listing, released 2026-09-24`, retrieved 2026-11-04. Source registry records the original workbook SHA-256 `50e8d4c0905d2637897b1a68c887e9b19ee8cdcb226d1852e6fb067f50f6b421`; this reconciliation consumed the existing queue, not the original workbook. Queue SHA-256: `47424dca2ee7319e73fa9e4487d20b9ede82399d18dc51aead3c3322e2bd370a`.
2. **County check:** ISAC, [County Directory](https://www.iowacounties.org/member-resources/county-directory/) (all 99 names) and [About ISAC](https://www.iowacounties.org/about/) (says all 99 counties operate under county board of supervisors).
3. **Municipal cross-check:** Iowa League of Cities, [Cities in Iowa](https://iowaleague.org/cities-in-iowa/), whose page describes the list as all incorporated cities. The observed 947 table rows include the two county-named scope anomalies noted above. This association directory is used as a cross-check and not elevated to an official statutory roster.
4. **Township classification:** Iowa Legislative Services Agency, [2020 U.S. Decennial Census by Township](https://www.legis.iowa.gov/docs/publications/MOW/1230366.pdf).
5. **Route and reuse:** Iowa DAS [State Employment](https://das.iowa.gov/state-employment); NEOGOV [Terms of Use](https://www.neogov.com/terms-of-use); Iowa League [Membership Information Usage Statement](https://iowaleague.org/wp-content/uploads/ILOCMembershipInformationUsageStatement.pdf).
6. **robots evidence:** direct robots-only requests on the six hosts listed above; statuses and decisions summarized in this report. Source and destination policy are not conflated.

## Artifact and validation

Row-level reconciliation: `data/public-sector-coverage/reports/IA_GENERAL_PURPOSE_JURISDICTION_RECONCILIATION_2026-11-05.csv`.

Deterministic validation performed while building this file: 1,041 unique Iowa-state-labeled Census IDs retained; 1,038 exact FIPS-19 rows; 99 unique county FIPS and 939 unique municipal place codes; no duplicate IDs; all three FIPS conflicts retained; all six League-only candidates retained; output row count 1,047. No shared plan/register, database, imports, activation, production settings, push, or deployment was changed.
