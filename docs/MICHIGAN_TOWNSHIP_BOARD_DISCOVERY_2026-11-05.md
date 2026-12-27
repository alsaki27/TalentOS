# Michigan township website and career-route discovery

Checked at 2026-11-05 (America/New_York). Scope: active Michigan general-purpose township records in the 2026 Census Government Units Listing. This is discovery evidence, not an approved feed inventory.

## Counts

| Measure | Count | Interpretation |
|---|---:|---|
| Census general-purpose townships | 1240 | Michigan FIPS 26, General Purpose sheet, type TOWNSHIP |
| Active flags | 1240 | Source flag copied verbatim |
| Census homepage candidates | 561 | Candidates only, not independently validated |
| Township URLs published by official county directories | 92 | Seven counties; ten sampled robots-first, three homepages reviewed |
| Vacancy boards confirmed | 0 | Moffatt and Macon homepage reviews found no vacancy board; Cambridge content remains on hold and seven homepages were not fetched |
| Exact normalized name + county MICR matches | 1236 | State Police code index |
| Possible spelling variants | 3 | Williamstown/Williamston, Leonidas/Leondias, Paw Paw/Paw |
| Census townships unmatched in MICR | 1 | Dorr Township, Allegan County |
| MICR-only rows | 4 | Williamston, Lake, Leondias, Paw; no Census ID assigned |

The Michigan crosswalk has 1,244 records: 1,240 Census rows plus four MICR-only rows. The Census side has 1,236 exact normalized matches and four unresolved records: three possible variants and Dorr. Twelve additional Census rows labelled TOWNSHIP occur on the Public Pension Sys sheet and are excluded from township-government scope. The MICR source is an administrative code index, not a certified legal-roster attestation. The State of Michigan overview independently states 1,240 townships as a count check, not row-level identity proof.

The denominator uses Census FIPS state 26, not only the source's two-character state field. This preserves Fawn River Township (St. Joseph County; FIPS 26) even though its source state field says ND. A separate `TOWNSHIP OF GARFIELD` row says MI but carries FIPS state 20 and Finney County codes, so it is excluded from this Michigan FIPS 26 frame and remains a Census geography inconsistency requiring separate resolution. The 1,240 FIPS 26 Census IDs in the review CSV match the corresponding active discovery-queue IDs exactly.

## Website evidence

The CSV contains all 1,240 active Census township records and distinguishes:
- county_directory_publishes_url_unfetched: an official county directory publishes a township website link. This proves the county published the link; most destinations remain unreviewed. Moffatt and Cambridge now have row-level sample outcomes below.
- census_candidate_unverified: Census contains a homepage candidate; no direct county-directory link was recorded for that row in this tranche.
- no_census_homepage_candidate: Census candidate is blank and no township URL was captured in the seven-county review. This does not mean no website exists.

The 561 Census candidates and 92 county-published links overlap on 54 township records. Therefore, the row statuses partition the 1,240 records into 92 county-linked, 507 Census-only candidate, and 641 with neither candidate in this evidence set. The CSV records the checked date on every row.

Official county directory URLs reviewed and now attached to each applicable county-published URL row in the CSV:
- Arenac: https://arenaccountymi.gov/City-Village-Township-and-County-Directories/
- Clinton: https://www.clinton-county.org/quicklinks.aspx
- Grand Traverse: https://www.gtcountymi.gov/899/List-of-Townships
- Lenawee: https://lenawee.mi.us/286/Cities-Townships-Villages
- St. Joseph: https://stjosephcountymi.gov/government/local-government-directory/
- Tuscola: https://www.tuscolacounty.org/localgov/
- Wayne: https://www.waynecountymi.gov/Government/Departments/Management-Budget/Assessment-Equalization/Local-Municipalities-Directory

## Career routes and access controls

No job posting or application form was fetched. The local Census inventory has no career URL candidates for the 1,240 township rows. Robots-first sampling has now covered ten of the 92 county-published destinations. Moffatt Township has a verified homepage linking a general application form only; Macon Township has a verified homepage with no employment link identified; Cambridge Township is on an identity/control hold after its county-published URL redirected to an unrelated gambling site. Clayton robots allowed the root but its homepage request failed before HTTP status; Northville, Bath, and Mendon robots returned 403; Peninsula returned 406; Green Lake hostname resolution failed; Fawn River returned no HTTP status. No outage is inferred for sites that could not be reviewed. The remaining 82 county-published destinations were not sampled.

Robots, terms, and authorization are separate row-level columns: township robots and terms are not_reviewed; automated-access authorization is not_established. A county-published URL or publicly visible page does not authorize automated job collection. No vacancy discovery, posting fetch, import, source activation, database write, push, or deployment occurred. Robots permission is not reuse authorization; terms remain unreviewed for sampled sites.

## Robots-first sample review (November 5, 2026)

Ten county-published destinations were selected across two sample tranches. Four destination robots checks returned HTTP 200 (six endpoint responses because Moffatt and Macon www/bare hostnames were both checked); three returned HTTP 403, one returned HTTP 406, one hostname did not resolve, and one robots request failed before HTTP status. Three sites proceeded to homepage review. Moffatt Township (Census ID 166863) resolved a `www` to bare `.gov` redirect and the bare `.gov` homepage identified the township. Its homepage links a general Job Application PDF, which was not opened; no vacancy board or opening list was found. Cambridge Township (Census ID 167105) redirected to `https://africanconservationleaders.org/acln-about`, an unrelated gambling site; identity and current control are unresolved, so employment content was not reviewed. Northville Township returned HTTP 403 for robots; Green Lake Township's hostname did not resolve; Fawn River Township's robots request failed before an HTTP status. No homepages were requested for these three. In the second tranche, Clayton Township robots returned HTTP 200 with root allowed and a lightbox-query exception, but the homepage request failed before HTTP status; Bath and Mendon robots returned HTTP 403, and Peninsula Township returned HTTP 406, so their homepages were not fetched. Macon Township robots returned HTTP 200 on both the published `www` host and bare-host redirect target; the `www` homepage redirected HTTP 301 to `https://macontwp.com/` after its robots file was checked. The bare homepage returned HTTP 200 and identified “Macon, Township (Lenawee, MI)”; no employment/careers link was identified on that homepage. The only crawl delay observed there was specific to msnbot.

The two review summaries are preserved in `data/public-sector/source-snapshots/michigan_township_sample_site_review_2026-11-05.json` and `data/public-sector/source-snapshots/michigan_township_sample_site_review_2_2026-11-05.json`. Moffatt and Macon are also in the first-party verification overlay and board ledger as homepage-only evidence; Moffatt has an application-form link, while Macon’s homepage showed no employment link. No job details, postings, or form contents were retained; terms and automated reuse permission remain unresolved.

## Identity and source references

- 2026 Census Government Units Listing: https://www.census.gov/data/datasets/2026/econ/gus/public-use-files.html (released 2026-09-24); General Purpose/TOWNSHIP/FIPS 26.
- Michigan State Police MICR County and City/Township Code Combinations: https://www.michigan.gov/msp/divisions/cjic/micr/micr-county-and-city-twp-code-combinations (snapshot accessed 2026-11-05); administrative index, not legal roster attestation.
- State of Michigan Government: https://www.michigan.gov/SOM/Government/ (accessed 2026-11-05); statewide count 1,240.
- Michigan LARA Statewide Jurisdiction List: https://www.michigan.gov/lara/-/media/Project/Websites/lara/bcc-media/ASD/StatewideJurisdictionList.pdf?hash=922BCD3339C5E63791F653CE267A66E4&rev=62c2b4f5d61e426a906ba83c26c5b676 (accessed 2026-11-05). It includes township rows in licensing programs but repeats government units across sections and is not used as a unique roster.

## Limits and next tranche

This is statewide identity coverage plus township URL leads from seven counties, not statewide verified website or job-board coverage. The other 76 counties need official county-directory review. Next, continue robots-first homepage sampling, resolve the Cambridge Township identity/control hold through an authoritative source, and review employment routes without opening postings; then review terms, vendor/API rules, and authorization before automated access. Keep separate employers (police, fire, libraries, authorities) distinct unless official evidence establishes township parentage.

Full row-level register: data/public-sector-coverage/michigan_township_board_discovery_2026-11-05.csv (1240 rows plus header).
