# Public-sector job-source coverage handover

## Objective

Build and maintain comprehensive coverage of public hiring organizations across the United States. The work needs source-specific denominators, authorized career-board discovery, safe integrations, and representative end-to-end validation. Continue on `codex/public-sector-board-coverage`. The current user has authorized pushing this work to a pull request. Do not merge, deploy, or write to production systems.

## Current repository state

- Repository `TalentOS`
- Branch `codex/public-sector-board-coverage`
- Current base ref `origin/neon-cloudflare-migration`
- Public-sector report `docs/PUBLIC_SECTOR_JOB_SOURCE_PROGRAM.md`
- This handover `docs/PUBLIC_SECTOR_COVERAGE_HANDOVER.md`
- Pull request: https://github.com/alsaki27/TalentOS/pull/270

Most data and source reviews in this branch are dated November 5, 2026. The eight Texas homepage checks recorded in `data/public-sector/source-snapshots/texas_remaining_county_homepage_review_2026-12-27.json` and the five search-indexed route leads in `data/public-sector/source-snapshots/texas_county_career_route_search_review_2026-12-27.json` were reviewed on December 27, 2026. Refresh time-sensitive sources before making present-day claims.

## Coverage snapshot

The active Census queue has 96,969 records. Its generated geography table has 513 state and source-class groups. The source-frame denominator register has 90 source frames, and overlapping frames are not additive.

| Measure | Current count |
| --- | ---: |
| Homepage candidates | 41,590 |
| First-party homepage verifications | 315, including 313 county records and 2 Michigan townships |
| County career URLs | 228 |
| Records with parseable robots rules | 115 |
| Texas general-purpose counties | 254 |
| Texas homepage candidates | 254 |
| Texas first-party verified sites | 252 |
| Texas county career URLs | 186 |
| Texas unverified site candidates | 2 |

The December 27, 2026 review verified first-party homepage identity for Kleberg, Randall, Willacy, Williamson, Wilson, Winkler, Young, and Dimmit. The current Texas unverified candidates are Aransas and Bell. Aransas remains under its explicit written-permission hold. Bell remains unverified because the previously recorded county robots policy disallows the wildcard user agent, and a first-party homepage request was not made. Dimmit's root homepage identity is now supported by the live County homepage and state court-directory evidence. The previously noted mail-subdomain results were not reviewed or treated as County content. No career, application, or job page was opened in this review. Five search-indexed durable County career routes were subsequently recorded for Randall, Williamson, Wilson, Winkler, and Young without opening those pages. The Texas route count is 186 and the nationwide county route count is 228. No job payload was retained and no access permission was inferred.

## Main artifacts

- `data/public-sector/public_employer_inventory_seed_2026.csv` contains the five Census Government Units Listing worksheets and 97,390 source rows.
- `data/public-sector/public_employer_discovery_queue_2026.csv` contains 96,969 active Census entities with source class, homepage lead, career URL, parentage, permissions, and integration status.
- `data/public-sector/public_employer_inventory_coverage_2026.csv` summarizes source-workbook denominators and coverage stages.
- `data/public-sector/public_employer_geography_coverage_2026.csv` is the generated 513-group geography summary.
- `data/public-sector/public_sector_source_frame_denominators_2026.csv` carries 90 source-frame denominators and current evidence. Regenerate it with `scripts/public_sector/build_source_frame_denominator_register.py` after queue or source changes.
- `data/public-sector/public_employer_site_verification_ledger.csv` records site evidence, career paths, robots outcomes, terms, and limits.
- `data/public-sector/public_sector_source_registry.csv` and `data/public-sector/public_sector_board_test_ledger.csv` record source and test evidence.
- `data/public-sector/public_sector_dotgov_domain_seed.csv` and the associated CISA crosswalk files preserve .gov leads separately from accepted employer matches.
- `data/public-sector/source-snapshots/` preserves robots and other source evidence. Treat snapshots as dated evidence, not current authorization.
- `data/public-sector-coverage/` contains state, township, jurisdiction, and source-specific reconciliation work.
- `scripts/public_sector/` contains 120 Python workflows for inventory construction, reconciliation, source discovery, and coverage summaries.
- State and territory findings are collected in `docs/`, including the main program report and jurisdiction-specific reconciliation reports.

## Integration work and access limits

NYC Open Data is the representative job-source integration with a fetched and parsed feed and a schedule assessment. A Montgomery County legacy dataset was reviewed and found stale. Most local-government sources remain discovery leads rather than functioning integrations.

The current project records access and attribution limits for USAJOBS, NEOGOV/GovernmentJobs/SchoolJobs, CORA, WSAC, Oracle, and other sources. Resolve each source's terms, robots rules, rate limits, employer identity, API rights, and redistribution terms before fetching or integrating job payloads. Robots rules do not grant permission. Preserve role-level parentage for Sheriff, courts, probation, districts, authorities, schools, and shared HR arrangements.

For the Texas cohorts, career and job pages were not fetched. Discovery used search-index evidence and direct robots endpoints, and vacancy details were not retained. Continue that method unless the user's task or an authoritative access grant changes the allowed method.

## Continuation priorities

1. Preserve the Aransas permission hold and Bell robots hold. Revisit either only if first-party written permission or an authoritative access route changes.
2. Discover and verify durable career routes for counties that have a verified homepage but no career URL. Confirm hiring parentage and avoid counting stale single-posting clues as durable boards.
3. Expand local-government source frames beyond the current Alabama, North Carolina, Georgia, Texas, Illinois, Missouri, Kansas, Arkansas, and Michigan township work. Prioritize comparable authoritative rosters for counties, municipalities, townships, school districts, authorities, special districts, and tribal governments.
4. Crosswalk the 307 court leads against actual hiring employers and shared boards. Keep federal, state, county, municipal, tribal, education, and special-district relationships distinct.
5. Reconcile the 597 USA.gov entries, 431 node IDs, 473 Federal Register records, CISA .gov candidates, and the 140 directory crosswalk pairs without treating domains or source IDs as canonical employers.
6. Resolve the NCES data-use agreement before using the 2025–26 directory for employer discovery or matching.
7. Establish written API or redistribution rights where needed. Then build source-specific adapters and run representative end-to-end checks that capture source identity, final URL, fetch and parse results, payload evidence, schedule behavior, and permission status.
8. Keep the goal active while any in-scope employer class, denominator, source access gate, or required integration validation remains incomplete.

## Rebuild and verification commands

Run from the repository root after changing queue or source records.

```powershell
python scripts/public_sector/summarize_inventory_geography_coverage.py
python scripts/public_sector/build_source_frame_denominator_register.py
git diff --check
```

Tests were not run during the handover turn. Do not describe the full nationwide integration objective as complete based on inventory or search-index coverage.

## Pull request and continuation chat

Continue from the pushed branch and this document. The pull request is https://github.com/alsaki27/TalentOS/pull/270. The user identified existing TalentOS public-sector continuation chats and authorized another AI to continue the work. Resume the existing nationwide continuation chat when handing off. Share the pull request, this file, the main program report, current branch, and the remaining Texas verification list. Avoid starting a parallel integration run in a second continuation chat.
