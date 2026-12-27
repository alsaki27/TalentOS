# Georgia jurisdiction reconciliation — 2026-11-05

**Lane:** Georgia (GA) state/local government identity reconciliation against the 2026 Census Government Units Listing (GUL) General Purpose frame.  
**Snapshot:** 2026-11-05.  
**Branch:** `codex/public-sector-board-coverage`.  
**Scope:** all Georgia county and municipal government rows in the Census 2026 GUL, including towns and consolidated governments classified in that frame; compare with state and association rosters; preserve unmatched and conflicting source rows. This is an identity/coverage reconciliation, not an assertion that each unit separately hires employees.

## Deliverables and retained inputs

- Row-level reconciliation: ../data/public-sector-coverage/GA_jurisdiction_reconciliation_2026-11-05.csv
- Census 2026 Georgia General Purpose source rows (raw source fields retained): ../data/public-sector-coverage/GA_source_inputs_2026-11-05/GA_census_gul_general_purpose_2026-11-05.csv
- Georgia DCA “All Active Governments by Type” 2022 source rows: ../data/public-sector-coverage/GA_source_inputs_2026-11-05/GA_dca_active_governments_by_type_2022.csv
- GMA member-city directory rows captured 2026-11-05: ../data/public-sector-coverage/GA_source_inputs_2026-11-05/GA_gma_member_cities_2026-11-05.csv
- Robots preflight record: ../data/public-sector-coverage/GA_source_inputs_2026-11-05/GA_source_robots_preflight_2026-11-05.csv
- Deterministic count and crosswalk metrics: ../data/public-sector-coverage/reports/GA_reconciliation_validation_metrics_2026-11-05.json

The DCA/GMA inputs retain the displayed source names and identifiers. The row-level reconciliation retains every Census source ID and adds source-side identifiers/statuses; the two DCA-only 2022 municipality rows are appended with blank Census IDs rather than dropped or assigned invented Census identifiers.

## Frame totals and scope

| Source frame | Source total | Breakdown and interpretation |
|---|---:|---|
| 2026 Census GUL, Georgia General Purpose | **689** | 152 `1 - COUNTY`; 537 `2 - MUNICIPAL`; all 689 rows have `ACTIVE=Y`; zero township rows. |
| Census municipal-name forms | **537** | 430 `CITY OF` names, 100 `TOWN OF` names, and seven consolidated/unified-government names. These remain Census municipal-type records; the names are preserved as published. |
| Georgia DCA “All Active Governments by Type” | **689 displayed source rows** | 151 county rows, 530 municipality rows, eight consolidated-government rows. The PDF is dated February 14, 2022 and explicitly notes that consolidated-government FIPS shown are the county FIPS before consolidation. |
| DCA 2026 published count context | **689 local governments** | DCA’s January 2026 financial-highlights note describes 530 cities/towns and 159 counties; it says consolidated governments are typically included in the county count. This is a statewide count, not a newer name-and-ID roster. |
| GMA “Member Cities” directory | **536** | Association member-city listings as observed on 2026-11-05, not a Census-complete municipality frame. |
| ACCG county information | **159** | ACCG states Georgia has 159 counties. Its published count corroborates county-equivalent scope; the current full ACCG directory was not directly harvested into a row-level crosswalk. |

The Census and DCA totals should not be interpreted as identical classifications. The Census frame has 152 county records and 537 municipal records. The older DCA roster has 151 ordinary county rows plus the Echols County consolidated-government row, seven other consolidated governments, and 530 municipal rows. The seven city-county consolidations appear as Census municipal-type rows; Echols appears as a Census county row. Thus the frame represents **159 county-equivalent governments** as 152 county rows plus seven municipal-type consolidated county equivalents, alongside 530 non-consolidated city/town governments. The exact Census record and source-side classifications remain visible in the CSV.

## Reconciliation results

### DCA

- **151** Census county rows match a DCA `COUNTIES` record by county FIPS. The remaining Census county row, Echols County (FIPS 13-101), matches DCA’s `Echols County CG` entry by county FIPS while retaining the DCA consolidated-government label.
- **Seven** DCA consolidated-government rows map by documented organization-name aliases to seven Census municipal-type consolidated/unified rows. Their DCA codes are pre-consolidation county FIPS and are intentionally not compared as municipal-place FIPS.
- **527** ordinary municipal rows match the DCA municipality list by place FIPS.
- **Tucker** is retained as a same-name, different-FIPS candidate: DCA 2022 `Tucker City` code `1377625` (place component `77625`) versus Census 2026 `CITY OF TUCKER`, Census ID `245195`, FIPS place `77652`. GMA’s 2026 listing aligns with Census place code `77652`. The DCA code is not overwritten, and the row is marked as a conflict.
- **Ranger Town** (DCA code `1363560`) and **Sunny Side City** (`1374572`) appear in the 2022 DCA roster without an exact Census/GUL match or unique Census name match. They remain separate DCA-only rows. Their absence from the 2026 frame does **not** prove legal dissolution or inactivity; current status is unverified.
- The 2026 Census frame contains **Mableton** and **Mulberry** municipal records that have no DCA row in the 2022 listing. These are preserved as Census records without a DCA match; the source vintage difference is material.

### GMA

- **535** GMA entries match a Census municipal row by FIPS place.
- The GMA entry `Athens-Clarke County`, FIPS code `03440`, is retained against the same-name Census unified-government candidate, Census ID `161834`, place FIPS `03436`, as a **name candidate with a FIPS conflict**. The DCA consolidated-government row separately uses county FIPS `13059` before consolidation. No identifier is silently selected as a replacement for another.
- **Webster County Unified**, Census ID `201573`, place FIPS `81128`, has no GMA member-city row by FIPS or normalized name. This is a membership-frame mismatch only; it is not an inactivity finding.
- GMA lists 536 entries; the one Athens-Clarke name candidate plus 535 exact place-code matches account for all 536 association records. The Census frame has one remaining municipal record without a corresponding GMA member-city listing (Webster County Unified).

### County site and career-route evidence carried forward

The existing Georgia county review ledger was inspected and reused rather than duplicated or recrawled. It contains **22** Census county rows with first-party site review evidence and **13** official career-route URLs. The 22 reviewed county robots checks comprise 18 HTTP 200 responses and four HTTP 404 responses. Existing crawl-delay and path notes are retained verbatim in the row-level CSV; no new request was made to those county destinations. The 13 URLs are discovery leads, not proof of current vacancies, complete countywide coverage, employer-of-record for every indexed role, or a reusable feed. The CSV retains the original row-level hiring-scope/currentness notes, including separate court, nonprofit, state-agency, industrial-development, and joint-emergency-service hiring clues.

For the other Census rows, this task did not assert that a career page is absent. Entity-specific career-route review is marked not reviewed; destination robots are marked not checked/held; destination pages were not fetched. Career-source discovery also surfaced the Georgia Local Government Access Marketplace (GLGA) as a statewide career-marketplace lead. Its `/robots.txt` returned HTTP 404, so no rules were inferred and neither the board root nor job postings were fetched. Participant coverage remains unverified; GLGA is not represented as covering every Census jurisdiction.

## Robots, terms, and reuse authorization

These fields are separate in the row-level CSV:

- `robots_preflight_status`, `robots_url`, `robots_http_status`, and `robots_policy_summary` record crawl policy or a fail-closed hold.
- `terms_review_status` and `terms_url` record terms review separately.
- `reuse_authorization_status` records whether automated reuse permission was established.

No terms or reuse grant was established for the entity-level career material. `not_reviewed` and `not_established` are explicit states, not implied permission. Robots allowance does not establish terms compliance or authorization. For GLGA and ACCG, HTTP 404 robots responses are recorded as “no rules inferred”; the absence of a robots file was not treated as permission. This reconciliation fetched **zero** entity destination career pages, boards, application pages, or job postings. The GMA member-city index and the official Census/DCA source files were used only as roster sources; their use does not establish permission for downstream automated posting collection.

## Validation

Validation was run against the exact Census 2026 General Purpose worksheet and the retained official-source rows:

1. Recounted Georgia GUL rows: **689**, with **152** county and **537** municipal types; all `CENSUS_ID_PID6` values are unique and all source rows are active.
2. Confirmed no Georgia township record appears in this GUL state/type slice.
3. Confirmed the output contains all **689** exact Census IDs once each, plus exactly **two** unmatched DCA-only historical rows, for **691 output rows** total.
4. Reconciled all **689** DCA 2022 source rows: 686 exact or expected classification/name-alias crosswalks, one Tucker same-name FIPS conflict, and two DCA-only records.
5. Reconciled all **536** GMA directory rows: 535 exact place-FIPS matches and one Athens-Clarke same-name FIPS conflict candidate. No GMA row was discarded.
6. Confirmed career/robots fields are separate from terms and reuse fields; `destination_page_fetch_status` is `not_fetched_in_this_reconciliation` for every output row.
7. Source totals and exceptions are also retained in the validation metrics JSON linked above.

## Source and access limitations

- The DCA by-type name-and-code PDF is dated **2022-02-14**. The current DCA 2026 count publication corroborates broad totals but does not provide an equally current public, row-level roster in the reviewed materials. DCA’s restricted Local Government Contact Database requires a DCA-issued CICOID/password, so it was not accessed.
- GMA’s directory is an association **member** list, not a legal-incorporation or complete active-government register. A missing member listing is not a missing government.
- ACCG’s official page states the 159-county count; its robots endpoint returned 404. No ACCG destination page or county-specific site was fetched, and no full ACCG-to-Census row crosswalk is claimed.
- GUL active status is source-specific. A DCA-only historic row is reported as current-status-unverified, not “inactive.”
- Census/FIPS disagreements are preserved as conflicts or expected pre-consolidation-code cases. No name-only candidate is silently merged as an exact FIPS match.

## Official sources

- U.S. Census Bureau, [2026 Government Units Listing](https://www.census.gov/data/datasets/2026/econ/gus/public-use-files.html), released September 24, 2026; General Purpose worksheet.
- Georgia Department of Community Affairs, [Research and Surveys source catalog](https://dca.georgia.gov/community-assistance/government-authority-reporting/research-and-surveys/research-and-surveys) and [All Active Georgia Governments by Type PDF](https://dca.georgia.gov/document/publications/all-active-georgia-governments-type/download), dated February 14, 2022.
- Georgia DCA, [FY2024 Financial Highlights / interpretive note](https://dca.georgia.gov/document/document/fy2024-financial-highlights/download), which reports 689 local governments and describes 530 cities/towns and 159 counties.
- Georgia DCA, [Local Government Contact Database](https://dca.georgia.gov/community-assistance/coordinated-planning/local-government-contact-database), access requires an official CICOID/password.
- Georgia Municipal Association, [Member Cities directory](https://www.gacities.com/gma-cities-districts/gma-member-cities), 536 displayed member entries in the 2026-11-05 source snapshot.
- Association County Commissioners of Georgia, [About Counties / county information](https://www.accg.org/about_counties2.php), states Georgia has 159 counties.
- Georgia Local Government Access Marketplace, [GLGA](https://www.glga.org/), held after its robots endpoint returned HTTP 404; no board page or posting fetched.

**Disposition:** row-level statewide identity reconciliation complete for the 2026 Census GUL Georgia General Purpose frame. Unmatched, source-vintage, consolidated-government, and FIPS-conflict cases remain explicit. Career-route review is partial and discovery-only; no automated collection or reuse permission is established. No shared master plan, database, source import, activation, production change, push, or deployment was performed.

