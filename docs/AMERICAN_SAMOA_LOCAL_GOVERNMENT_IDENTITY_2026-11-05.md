# American Samoa local-government and employer identity frame

**Research date:** 2026-11-05  
**Scope:** identity/governance only; no career pages, job boards, postings, or contact details.

## Finding

American Samoa has one territorial government parent, the Government of American Samoa (ASG); its status as the payroll employer for each local-government position was not independently verified. The official territorial overview says the district government and its subdivisions are integral to the territorial government and are not separate governmental entities. It describes three administrative districts, counties, and village government, but its reported local counts appear in legacy text and are not a verified current named roster. Census labels are geographic/statistical frames, not employer IDs.

| Layer | Identity frame | Current evidence | Employer treatment |
|---|---|---|---|
| Territorial | Government of American Samoa | Central territorial frame | Keep as employer parent.
| District | Eastern, Western, Manu’a | 3 administrative districts in territorial source; Census uses district as county-equivalent for an economic-census hierarchy | Geography/administration under ASG; do not create 3 employers.
| County | Source says 14 county chiefs/county councils | Current named statutory roster not verified; source’s breakdown is not internally adequate to regenerate a 14-name roster | Do not create 14 employers.
| Village | Source reports 53 pulenu’u and describes village fono | Count/date unclear; current named roster not verified | Community/traditional local-government units, not employer identities on this evidence.
| Island geography | Swains Island | ASG source places Swains outside the three districts and directly under the Governor | Geographic unit only; no employer inference. Other Census island-level rows were not enumerated in this pass.

Census geographic conventions vary by product: its economic-census hierarchy maps district to county-equivalent and county to place-equivalent, while the 2020 island-area product lists county and village as lowest geographies. Do not merge these unlike statistical levels into one employer count.

## Uncertainties and next source needed

1. Retrieve the current American Samoa Code Annotated Title 5, Chapters 1-3 (district, county, village government), including current amendments, to verify the exact legal names and counts.
2. Obtain a current Secretary of Samoan Affairs / Office of Local Government roster of districts, counties, villages, and pulenu’u posts. A personal officeholder list is unnecessary; only unit names and legal frame IDs are needed.
3. To decide if any unit is a hiring employer, verify hiring authority, payroll/tax employer identity, and whether appointments are made by ASG. The official overview points toward one territorial employer but does not settle every statutory exception.

The Census robots endpoint for TigerWeb/API returned a request-rejected response; this report uses the accessible Census hierarchy and 2020 product-level geography labels only, not a current GEOID roster.

## Reproducible validation

Open `../data/public-sector-coverage/territory-identity-2026-11-05/AS_local_government_identity_frame.csv` and `source_access_audit.json`. Check that the CSV contains one ASG row, three named district frames, and aggregate-only county/village/island rows; no village or county row is marked a separate employer. The assertions are recorded in `validation_summary.json`. The 14/53 figures are explicitly marked as legacy/undated counts, not verified present-day totals.

## Primary sources

- [Official ASG government overview](https://www.americansamoa.gov/_files/ugd/4bfff9_bba88c7d53cc48a9af8f2473d4431bd8.pdf), section III, PDF pp. 14-17. The PDF includes unrelated legacy content; no contact data was retained locally.
- [U.S. Census Bureau geographic levels](https://www.census.gov/programs-surveys/economic-census/guidance-geographies/levels.html).
- [2020 Census Island Areas data products](https://www2.census.gov/programs-surveys/decennial/2020/program-management/glance_island_areas_data_products.pdf).
