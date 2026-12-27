# Indiana township source lane

Snapshot date: 2026-11-05. Scope: Indiana general-purpose Census township records and the statewide DLGF county/township index. This lane is an employer-discovery index only; it does not identify hiring authorities or job sources.

## Finding

**The DLGF list is a supplementary index, not a verified complete legal roster.** The official SBOA Townships page currently states 1,005 Indiana townships. The DLGF county list is dated 2023-05-04 and contains 1002 rows in the published PDF. The 2026 Census snapshot contains 1003 rows classified as general-purpose township governments (1003 marked active in that source). Those three totals disagree. The state list does not provide an active/inactive field, and this comparison does not establish legal dissolution, consolidation, or employer status.

## Reconciliation

- `matched_name_and_county`: 999
- `state_roster_only`: 3
- `unmatched_in_state_index`: 3
- `unmatched_possible_name_variant`: 1

Rows marked as possible name variants or roster-only remain unresolved. Matching uses county plus normalized township name; normalization removes common `Township of`/`Civil Township of` wording and punctuation. It does not auto-correct spelling or make fuzzy matches. Census active flags are copied verbatim; no Census record is dropped. State-only records are preserved and are not labeled inactive.

## Sources and scope limits

- Census Bureau, 2026 Government Units Listing, general-purpose-government sheet; source registry vintage says released 2026-09-24. The lane snapshot contains only Census ID, Census name, county, county FIPS, township classification, and source active flag.
- Indiana Department of Local Government Finance, [Townships by County](https://www.in.gov/dlgf/files/Townships-by-County.pdf), published as a state data listing and dated 2023-05-04. The lane snapshot contains only county/township codes and names.
- Indiana State Board of Accounts, [Townships](https://secure.in.gov/sboa/political-subdivisions/townships/), current page states there are 1,005 townships. This count is a current cross-check, not a row-level roster.
- Indiana DLGF, [Township Look Up](https://www.in.gov/dlgf/township-look-up/), links the county and city township lists. Its linked county list is the same dated 2023 PDF reviewed here.

No township websites, career pages, ATS endpoints, or job postings were fetched or reviewed. No contact or employment records were included. No database, shared README, or gap register was changed.

## Reproduction

Run `python scripts/public_sector/reconcile_in_township_roster.py` from the repository root. The script reads the two `in_township_*_snapshot.csv` inputs and writes the CSV, JSON, and Markdown outputs offline.
