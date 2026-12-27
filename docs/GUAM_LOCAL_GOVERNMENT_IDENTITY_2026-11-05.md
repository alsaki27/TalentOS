# Guam local-government and employer identity frame

**Research date:** 2026-11-05  
**Scope:** identity/governance only; no career pages, job boards, postings, or contact details.

## Finding

The statutory chapter reviewed (a 2018 compilation with amendment references through 2006) names 19 municipal/village mayoral districts. These are geographic and administrative offices, not 19 proven legal employers. The same statute establishes the Mayors Council and says the Council hires two maintenance employees per mayor, at the mayor’s request, assigning them to villages. Treat the Mayors Council as the evidenced hiring organization for that statutory staffing lane; do not create 19 independent employer records absent payroll/legal-entity proof.

The Census 2020 product labels Guam’s municipality and census-designated-place levels. Those labels are geography, not proof of separate employer status.

## Roster and employer classification

The exact labels printed in that chapter are in `../data/public-sector-coverage/territory-identity-2026-11-05/GU_mayoral_identity_frame.csv` (19 rows); the Mayors Council hiring entity is separately recorded in `../data/public-sector-coverage/territory-identity-2026-11-05/GU_employer_identity_frame.csv`. The table uses the labels as printed, including older spellings and combined-village names. Do not normalize aliases into separate entities.

| Entity class | Count | Interpretation |
|---|---:|---|
| Mayoral municipal/village districts | 19 | Legal/geographic service areas and mayoral offices; not 19 proven separate employers.
| Mayors Council of Guam | 1 | Statutorily established council; §40106 assigns it hiring for village maintenance staff.
| Government of Guam | 1 | Territorial parent/employer frame; establish exact payroll relationship before deduplicating positions.

## Uncertainties and next source needed

1. Confirm the current consolidated text and amendments to 1 GCA §403 for canonical names and boundaries; the Chapter 40 roster itself cites older amendments.
2. Confirm whether each Mayor’s Office has separate payroll/FEIN or all staff are employees of the Mayors Council/Government of Guam. This study finds the Council’s hiring role for §40106 staff, not every possible appointment or position.
3. Keep municipality boundaries, Census election districts, and census-designated places as separate geography layers.

The Census robots endpoint for TigerWeb/API returned a request-rejected response; this report uses the accessible Census geography-level documentation and 2020 product geography labels only, not a current GEOID roster.

## Reproducible validation

Count 19 unique rows in `../data/public-sector-coverage/territory-identity-2026-11-05/GU_mayoral_identity_frame.csv`; verify every row has `separate_employer_finding` stating no separate employer is established. Check the source-access record for the robots result and 10-second wait. Expected checks are recorded in `validation_summary.json`.

## Primary sources

- [5 GCA Chapter 40, Mayors of Guam](https://mcog.guam.gov/sites/default/files/5%20GCA%20Chapter%2040.pdf), §§40101-40106.
- [2020 Census Island Areas data products](https://www2.census.gov/programs-surveys/decennial/2020/program-management/glance_island_areas_data_products.pdf).
