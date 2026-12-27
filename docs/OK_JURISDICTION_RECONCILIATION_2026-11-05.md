# Oklahoma General-Purpose Jurisdiction Reconciliation

**Reviewed:** November 5, 2026 (America/New_York)  
**Branch:** `codex/public-sector-board-coverage`  
**Scope:** Oklahoma FIPS 40 county-equivalent/counties, municipalities (Census city/town name designators), and townships in the 2026 Census Government Units Listing (GUL), plus preserved source-only crosswalk exceptions.  
**Disposition:** Complete Census-frame reconciliation; identity exceptions retained; no local-government career destination or posting fetched.

## Reconciled denominator

The controlling frame is the Census Bureau's [2026 Government Units Listing](https://www.census.gov/data/datasets/2026/econ/gus/public-use-files.html), published September 24, 2026. The repository's Census-derived seed retains the Census unit ID and source sheet. Filtering its General Purpose sheet by FIPS state `40` yields **77 counties/county-equivalents** and **595 municipal records**. The municipal rows comprise **591 active** and **4 inactive** source records. There are **0 township records**. Thus the complete FIPS-40 General Purpose frame in these requested classes is **672 Census rows**, of which **668 active rows** are in the active denominator.

| Census class / disposition | Rows | Denominator treatment |
|---|---:|---|
| County (type code 1) | 77 | Active; all 77 unique county FIPS/name pairs reconciled |
| Municipality (type code 2), active | 591 | Included in active denominator; Census name designators: 172 City, 419 Town |
| Municipality (type code 2), inactive | 4 | Preserved row-by-row; excluded from active denominator |
| Township (type code 3) | 0 | No Oklahoma FIPS-40 rows in the 2026 GUL frame |
| State-field/FIPS conflict | 1 | Preserved; excluded from Oklahoma FIPS-40 denominator |

The Census frame is an inventory of government-unit records, not a count of distinct HR organizations, employers, career sites, or job feeds. “City” and “Town” above are derived from Census entity-name designators; the Census type code remains `MUNICIPAL`.

## Official-source reconciliation and exceptions

The [Oklahoma Historical Society county-seat list](https://www.okhistory.org/research/counties) enumerates 77 named counties. Each FIPS-40 Census county row matches one county name in that 77-name list, and its county FIPS is unique. The [Association of County Commissioners of Oklahoma](https://www.okacco.com/about-acco.html) independently describes ACCO as representing county commissioners in all 77 Oklahoma counties. County association membership/counts are corroboration, not a separate Census denominator.

The State of Oklahoma's [ARPA/LFRF Municipality Directory](https://oklahoma.gov/arpa/lfrf/directory.html) describes itself as an NEU point-of-contact directory. It is therefore a partial recipient/contact source, not a complete or controlling roster of incorporated municipalities. The observed directory has **521 records** (154 City, 367 Town). Against the Census frame, **506** FIPS-40 municipal records have an exact normalized name-and-City/Town-label counterpart; **15** active FIPS-40 records have a same-name counterpart with the City/Town label reversed; **70** active Census municipal rows and **4 inactive rows** have no entry in this NEU directory. Those 74 absences are explicitly *not* treated as unmatched or nonexistent jurisdictions because the source is not a complete municipal roster. The 15 type conflicts and both sides of every conflict are preserved as separate CSV rows and are not merged.

One additional Census row, **Census unit ID 176366, CITY OF TEXHOMA**, has Census state field `OK` but FIPS state `48`, county `421`, place `72464`. It conflicts with the state/FIPS geography and is excluded from Oklahoma counts. It remains in the CSV with its exact original fields. The directory has a `Town of Texhoma` contact entry, which matches the in-state FIPS-40 Census Town of Texhoma (ID 111402); it does not resolve or override the conflicting City/FIPS row.

## Career-route leads and access gates

The existing discovery queue carries **158 unverified homepage candidates** across the 77 counties and 591 active municipalities (21 county and 137 municipal). It records **zero entity-level career URLs** and `not_discovered` for each of the 668 active local-government rows. These homepages remain leads; the rows are not verified employer sites or career routes.

A pre-existing **state-level** route is kept separate from the county/municipal denominator: the Oklahoma Office of Management and Enterprise Services [Job Openings page](https://oklahoma.gov/omes/omes-careers/job-openings.html) identifies the State of Oklahoma Careers route at `https://okgov.wd1.myworkdayjobs.com/okgovjobs`. This route is already recorded in the state jurisdiction discovery and public-sector board-test ledger; it is a state-employer lead, not county/municipal coverage. No posting, search endpoint, API, or destination career page was requested for this lane.

**Robots:** Before the single State ARPA directory request, `https://oklahoma.gov/robots.txt` returned HTTP 200 with `User-agent: *`, `Allow: /`, and no crawl-delay directive. No delay was specified for that request. This result is limited to the Oklahoma.gov host and the state directory path. Robots status for local county/municipal career destinations remains `not_reviewed`; no such destination was fetched. The existing Workday state career destination's robots policy remains `not_reviewed`.

**Terms and reuse:** The Oklahoma.gov policies linked from the directory were reviewed for reuse terms. The policy/disclaimer and copyright notice do not provide an applicable directory-data reuse licence or explicit automated-content reuse authorization. Consequently source-roster reuse authorization is `not_established`. This is recorded separately from the directory's robots allowance. For every local-government career route, terms are `not_reviewed` and automated content reuse authorization is `not_established`; the Workday route also retains its pre-existing `terms_and_robots_pending` status. A robots allowance is not a reuse grant.

## Row-level file, provenance, and validation

The [row-level CSV](../data/public-sector-coverage/OK_jurisdiction_reconciliation_2026-11-05.csv) contains **688 rows**: all **673** Oklahoma-labeled/FIPS-40 Census General Purpose candidate records (including the one FIPS conflict and four inactive records) plus **15 source-only State NEU directory rows** for unresolved same-name City/Town-type conflicts. It preserves exact Census IDs and zero-padded FIPS fields, source active status, route/homepage candidates, robot/terms/reuse state, candidate crosswalk IDs, and explanatory notes. Contact-person names were not retained.

Validation assertions passed: 673 unique Census unit IDs retained; 77 county rows; 595 FIPS-40 municipal rows (591 active, 4 inactive); zero township rows; 668 active FIPS-40 county/municipal rows; one state/FIPS conflict retained and excluded; 506 exact state-directory name/type links; 15 unresolved type conflicts; 74 Census municipality records absent from the partial NEU directory; 15 corresponding source-only rows retained; zero entity-level career URLs; and zero career destination fetches. All identity exceptions remain visible; there are no silent merges.

Inputs used from the repository: `data/public-sector/public_employer_inventory_seed_2026.csv` and `data/public-sector/public_employer_discovery_queue_2026.csv` (Census vintage is recorded as 2026 GUL, released 2026-09-24). The State NEU directory was reviewed once on 2026-11-05 after its host robots preflight; only municipality labels and recipient codes were parsed, and no raw page, point-of-contact names, destination links, or postings were retained. No shared master plan, database, source imports, activation, production setting, push, or deployment was changed.

## Source references

- Census Bureau, [2026 Government Units Listing public-use files](https://www.census.gov/data/datasets/2026/econ/gus/public-use-files.html) (published 2026-09-24).
- Oklahoma Historical Society, [Oklahoma Counties / county seats](https://www.okhistory.org/research/counties).
- Association of County Commissioners of Oklahoma, [About ACCO](https://www.okacco.com/about-acco.html).
- State of Oklahoma, [ARPA/LFRF Municipality Directory](https://oklahoma.gov/arpa/lfrf/directory.html); [Policy Disclaimers](https://oklahoma.gov/about/policy-disclaimers.html); [Copyright and Protection Acts](https://oklahoma.gov/about/copyright-and-protection-acts.html).
- Oklahoma OMES, [Job Openings](https://oklahoma.gov/omes/omes-careers/job-openings.html) (pre-existing state-level career lead; destination not fetched).
