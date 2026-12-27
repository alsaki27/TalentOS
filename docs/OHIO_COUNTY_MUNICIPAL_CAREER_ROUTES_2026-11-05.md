# Ohio county and municipal identity frame and career-route evidence

**Reviewed:** November 5, 2026 (America/New_York; artifact build 16:17:32 UTC)
**Worktree:** `codex/public-sector-board-coverage`
**Scope:** Ohio counties and municipalities. Township rows are deliberately excluded from this tranche because a separate Ohio township lane already exists. This is discovery evidence, not an ingestion authorization or a complete careers-directory audit.

## Findings

The existing 2026 Census Government Units Listing discovery queue contains **1,011 active Ohio general-purpose identity rows** in the requested classes: **88 counties and 923 municipalities**. The same queue contains **1,308 Ohio township records**, which are excluded here. The Census counts are source-frame counts, not counts of distinct hiring organizations or job boards. The Census Bureau describes the 2026 public-use file as a listing of local-government units; government status does not itself prove that a row has a separate HR function, careers page, or vacancy feed.

The row-level frame carries the Census unit ID, entity name/type, FIPS geography, Census homepage candidate, source vintage, and the status of career route, robots, terms, and authorization. Every unverified homepage remains explicitly a candidate. **Only five entities have a verified career-route observation in this tranche:** Cuyahoga County and Franklin County, plus the cities of Cleveland, Cincinnati, and Columbus. A separate page-level extraction of Cuyahoga County's official Local Job Postings directory observed 60 link rows. The 59 noncounty rows crosswalk exactly to 57 Census municipalities and two Census townships; the remaining row links to the County's own HR route and duplicates its separately verified route. The county page describes 59 municipalities, so the row-level Census type split is retained instead of treating all 59 as municipal-government records. These are destination leads, not 59 verified career routes, active boards, participants, or permission to fetch listings.

## Official identity sources and coverage

1. The primary identity frame is the [U.S. Census Bureau 2026 Government Units Listing](https://www.census.gov/data/datasets/2026/econ/gus/public-use-files.html), released September 24, 2026. The reproducible builder filters the existing, staged Census-derived queue by Ohio FIPS `39`, `general_purpose_government`, and Census type `COUNTY` or `MUNICIPAL`; it does not reinterpret township rows as municipalities.
2. Ohio's [Secretary of State Official Roster of Ohio Officers](https://ohioroster.ohiosos.gov/muni_townships.aspx) is an additional official check. The site labels the municipal roster edition 2024–2025 and warns that its roster is based on information submitted over the two-year period and may be outdated. The page exposes city and village XLSX downloads, but `https://ohioroster.ohiosos.gov/robots.txt` returned **HTTP 403** in a robots-only request. The workbook was not fetched. Thus the SOS roster was not used to assert complete row-level municipal names or to override the newer Census frame.
3. The SOS [county roster page](https://ohioroster.ohiosos.gov/county_list.aspx) displays all 88 counties and county-website links. The listed links are leads only: at least one link points to a tourism organization, so the roster's “Website” field is not treated as proof of official county control or a careers route.

## Official career-route observations

The route CSV records six verified page-level observations: three county-route rows covering two counties, and three municipal-route rows covering three cities. Cuyahoga County appears twice because its HR page and local-jobs directory are different route types:

- **Cuyahoga County:** County HR page directs jobseekers to current county opportunities: `https://cuyahogacounty.gov/human-resources`. The official local-job-postings page says it lists HR sites for 59 municipalities and the county, and states that each hiring unit maintains its own sites, procedures, and testing: `https://www.cuyahogacounty.gov/psjs/careers/local-job-postings`. This is strong route-discovery evidence for Cuyahoga County but not a verified row-by-row match for all directory targets.
- **Franklin County:** Official county Jobs page describes county openings by agency: `https://www.franklincountyohio.gov/County-Government/Jobs`.
- **City of Cleveland:** Official city Careers page links current openings and civil-service testing: `https://www.clevelandohio.gov/careers`. Its destination is GovernmentJobs/NEOGOV; its terms and automated reuse permission were not reviewed.
- **City of Cincinnati:** Official city Careers and Jobs pages identify city employment and current jobs: `https://www.cincinnati-oh.gov/careers/` and `https://www.cincinnati-oh.gov/careers/jobs/`. Some application flows point to NEOGOV; its terms and automated reuse permission were not reviewed.
- **City of Columbus:** Official civil-service information points applicants to the City's Job Center: `https://www.columbus.gov/Government/Jobs`. The City identifies GovernmentJobs as an external applicant-services destination; provider terms and automated reuse permission were not reviewed.

The Cuyahoga County directory's 60 link rows are also preserved in `data/public-sector-coverage/staging/cuyahoga_local_hr_directory_crosswalk_2026-11-05.csv`, with Census IDs/types and destination URLs. The county page's “Human Resource website” label does not prove each destination remains live or hosts a dedicated hiring site; the page itself says some cities may post on their homepage when openings exist. Two links are clearly department-specific (Garfield Heights Police and Seven Hills Fire) and remain subunit route leads. The county route is a duplicate reference. A robots-only check covered 58 of the 59 noncounty destination hosts; GovernmentJobs was not probed because [NEOGOV's published terms](https://www.neogov.com/terms-of-use) prohibit automated access to its public-facing career pages. Of the 58 responses, 49 were parseable (48 allowed the linked path, one disallowed it), eight returned HTTP-unavailable statuses, and one returned an HTML error page with HTTP 200. Twenty-three parseable robots files specify a crawl delay (22 at 10 seconds and one at 20 seconds). The disallowed route is East Cleveland's HR page. No destination page or job content was requested. Host-level results, redirect chain, directive hashes and per-row statuses are in `data/public-sector/source-snapshots/cuyahoga_destination_robots_review_2026-11-05.json` and the crosswalk CSV.

A separate policy-search pass now covers all 48 robots-allowed paths and records the surfaced policy URL, finding, and limits in `data/public-sector/source-snapshots/cuyahoga_destination_terms_review_2026-11-05.json` and the crosswalk CSV. This was a search-led review, not an exhaustive inspection of destination pages. Several results were privacy, public-records, or disclaimer policies; these do not grant permission to reuse job content. Gates Mills' official terms limit the license to personal, non-commercial viewing and prohibit copying, public or commercial use, and mirroring. Parma's terms permit only personal, non-commercial use and require express written permission for reuse/reposting/public/commercial use. Middleburg Heights' official site-use statement explicitly prohibits copying, data mining, robots, and commercial use without express written consent. The three routes are held from reusable content collection pending appropriate permission. Shaker Heights' official terms page surfaced no automated-reuse grant. NEOGOV's terms prohibit automated access to public GovernmentJobs pages, so the Cleveland hiring route remains on a provider-terms hold. For all other routes, automated-use authorization remains unestablished. The ten other paths (one robots-disallowed, eight HTTP-unavailable, and one HTML error page) and NEOGOV were not subject to destination-page access; their terms and route semantics remain unresolved. Search results and policy text were consulted without requesting a destination career page, job listing, or application form.

These are career routes, not confirmations that vacancies are current in a structured feed. No vacancy listing, job detail, or application form was fetched. The route evidence was gathered from official government pages and official page content exposed through search/open review. The separate 58-host robots-only review did not request career destinations; destination terms, reuse permission and route semantics remain unresolved. Where a vendor is involved, terms and authorization remain unresolved.

## Ohio SOS access result and safeguards

The Secretary of State municipal page documents the official roster edition and links city/village downloads. A direct request was made only to its `robots.txt` first; it returned 403. No spreadsheet download or further request was made. This lane therefore leaves a specific unresolved official-source gap: obtain the SOS roster through an allowed access route or with express permission, then reconcile it to the Census candidate rows without merging on name alone. For the Cuyahoga directory, the source host's wildcard robots group has an empty `Disallow`, so the single route-directory page was requested after checking robots. The county disclaimer describes its site as a public service and says external sites are not controlled by the County; it gives no explicit automated reuse grant or prohibition. The one-page extraction retained only unit labels and URLs. A 58-host robots review then followed up to five redirects and applied parseable redirected robots rules to the original host, as specified by [RFC 9309 §2.3.1.2](https://www.rfc-editor.org/rfc/rfc9309.html#section-2.3.1.2). Robots results are a preliminary gate, not automated access authorization. No destination or job page was requested.

No job-board source was activated, no postings were scraped, no production database was accessed, and no production setting or external source was changed. All source-specific automated use remains unauthorized until robots, terms, employer scope, payload/apply URLs, and an appropriate permission basis are established.

## Unresolved work

- Reconcile the 923 Census municipal records against an accessible current Ohio SOS city/village roster; determine unmatched, renamed, merged, and dependent/non-hiring units.
- Verify legal control and official homepage for county and municipality candidate URLs, including all 88 county rows. Census candidates and SOS county website links remain unverified leads.
- Discover careers routes systematically for the remaining 86 county identity rows and 920 municipal identity rows; the five verified entities are a starting cohort, not a statewide route-coverage claim.
- Verify the 59 Cuyahoga local-unit destination leads individually. The exact Census crosswalk has 57 municipalities and two townships; determine whether each linked page is a dedicated hiring route, a general homepage, or a department/subunit path, and review destination robots/terms before any further request.
- For each route, resolve the Gates Mills, Parma, Middleburg Heights, and NEOGOV permission holds; determine destination ownership and route semantics for blocked/unavailable leads; establish any needed authorization before requesting career or job content. Then assess rate limits, employer scope, stable identifiers, full descriptions, and apply URL availability.
- Expand beyond general-purpose governments to Ohio courts, school systems, authorities, special districts, and other public employers under the nationwide goal.

## Reproduction and artifact inventory

Run from the TalentOS repository root:

```powershell
python scripts/public_sector/build_ohio_county_municipal_route_inventory.py
```

The script reads only the existing Census-derived discovery queue and writes only these Ohio-specific files:

- `data/public-sector-coverage/staging/ohio_county_municipal_identity_frame_2026-11-05.csv` — 1,011 sanitized entity rows (88 county, 923 municipal).
- `data/public-sector-coverage/staging/ohio_official_career_route_evidence_2026-11-05.csv` — six row-level official route observations (three county route rows covering two counties; three municipal rows covering three cities).
- `data/public-sector-coverage/staging/cuyahoga_local_hr_directory_crosswalk_2026-11-05.csv` — 60 county-published links with exact Census ID/type crosswalks (59 noncounty local units and one county HR link).
- `data/public-sector/source-snapshots/cuyahoga_local_hr_directory_2026-11-05.json` — source/robots response hashes, page-level denominator, crosswalk counts, and access limits.
- `data/public-sector/source-snapshots/cuyahoga_destination_robots_review_2026-11-05.json` — 58 robots-only destination checks, one NEOGOV terms hold, path decisions, crawl delays and response evidence.
- `data/public-sector/source-snapshots/cuyahoga_destination_terms_review_2026-11-05.json` — official-domain policy-search findings for all 48 robots-allowed directory paths; no destination or job pages requested.
- `scripts/public_sector/record_cuyahoga_local_hr_directory.py` — checks robots before requesting the directory and records only route labels/URLs; never visits destinations.
- `scripts/public_sector/review_cuyahoga_target_robots.py` — checks only target `robots.txt` files, follows at most five redirects, skips NEOGOV, and never requests a destination page.
- `scripts/public_sector/record_cuyahoga_destination_terms_review.py` — records policy-search evidence and authorization holds without requesting destination pages.
- `scripts/public_sector/build_ohio_county_municipal_route_inventory.py` — reproducible builder; no network calls.
- `docs/OHIO_COUNTY_MUNICIPAL_CAREER_ROUTES_2026-11-05.md` — this report.

The generated route and identity rows preserve reviewed-at timestamps, source URLs, robots and terms state, posting-fetch state, and authorization limits. Shared inventories, production, and township artifacts were not modified.
