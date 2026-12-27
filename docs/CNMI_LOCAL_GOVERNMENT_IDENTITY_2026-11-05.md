# CNMI local-government and employer identity frame

**Research date:** 2026-11-05  
**Scope:** identity/governance only; no career pages, job boards, postings, or contact details.

## Finding

Article VI of the CNMI Constitution defines four mayor/council service areas: Saipan; Rota; Tinian and Aguiguan; and the islands north of Saipan (Northern Islands). It establishes local-government agencies, elected mayors, and municipal councils. It specifically establishes chartered municipality forms for Rota and Tinian/Aguiguan. That constitutional distinction means the four areas must not be assumed to share identical legal form.

Census identifies municipality as a CNMI geographic level. It is not an employer list. The Northern Islands and individual islands are geographic jurisdictions served by a mayor; they are not separate hiring employers on the evidence reviewed.

## Identity frame

The four canonical constitutional groups and employer-status finding are in `../data/public-sector-coverage/territory-identity-2026-11-05/CNMI_local_government_identity_frame.csv`.

| Entity class | Count | Interpretation |
|---|---:|---|
| Mayor/council areas | 4 | Constitutional local-government authorities.
| Expressly chartered municipal forms | 2 | Rota and Tinian/Aguiguan.
| Separate local payroll employers verified | 0 | The sources establish local authorities but do not settle payroll-employer identities.

## Uncertainties and next source needed

1. Confirm current CNMI Commonwealth Code and local laws for each municipality, including whether Saipan and Northern Islands have separate legal/employer form or are administered through the Commonwealth.
2. Confirm hiring authority, payroll/tax employer identity, and personnel-system ownership for each mayor/council. Constitutional mayor authority to administer programs and budget requests does not alone prove a separate payroll employer.
3. Obtain a current official municipal roster/identifier crosswalk and reconcile it to the 2020 Census municipality geography; do not create one employer per island.

## Reproducible validation

Count four unique rows in `../data/public-sector-coverage/territory-identity-2026-11-05/CNMI_local_government_identity_frame.csv`; verify they correspond exactly to the four island or island-group mayoral areas in Article VI §2. Verify that only Rota and Tinian/Aguiguan are marked as expressly chartered in §8. Expected checks are recorded in `validation_summary.json`.

## Primary sources

- [CNMI Constitution, Article VI](https://cnmilaw.gov/constitution), §§2, 3, 6, 8.
- [2020 Census Island Areas data products](https://www2.census.gov/programs-surveys/decennial/2020/program-management/glance_island_areas_data_products.pdf).
