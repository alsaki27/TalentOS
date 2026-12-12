# W8: 90-day ATS-family aggregate

- Query time: 2026-12-12 19:12 UTC (14:12 EST)
- Database: `talentos`, via TLS; connection value read from the owner's local `.env.local` and not printed or copied.
- Scope: application rows created in the previous 90 days, joined to jobs, using `apply_url` then `source_url` because the schema has no `jobs.url` column.
- Guard: read-only transaction, local statement timeout 60 seconds. Output contains counts only.
- Joined tickets: **11,102**.

## Family counts

| Family | Tickets | Ready now |
|---|---:|---:|
| LinkedIn | 6,636 | 93 |
| Indeed | 2,626 | 4 |
| Other (unclassified by supplied regex) | 1,624 | 6 |
| No URL | 54 | 9 |
| Workday | 50 | 0 |
| UKG | 26 | 0 |
| SmartRecruiters | 18 | 0 |
| Greenhouse | 18 | 0 |
| Lever | 15 | 0 |
| Paycom | 10 | 0 |
| Paylocity | 7 | 0 |
| Ashby | 7 | 0 |
| iCIMS | 5 | 0 |
| BambooHR | 4 | 0 |
| Aggregator | 1 | 1 |
| Jobvite | 1 | 0 |
| Oracle/Taleo | 1 | 0 |

## Top hosts left in `other`

| Host | Tickets |
|---|---:|
| hiringcafe.com | 1,424 |
| careers.actalentservices.com | 48 |
| www.simplyhired.com | 26 |
| www.jobs.ca | 19 |
| www.ziprecruiter.com | 9 |
| workforcenow.adp.com | 8 |
| www.dice.com | 7 |
| getfirsthire.com | 5 |
| careers.jsitel.com | 4 |
| eciusa.hire.trakstar.com | 3 |
| ucdenver.joinhandshake.com | 3 |
| dycomind.jobs.hr.cloud.sap | 3 |
| amazon.jobs | 3 |
| talent.skarion.com | 3 |
| www.wayup.com | 2 |
| builtin.com | 2 |
| www.careers-page.com | 2 |
| jobs.gsk.com | 2 |
| jobs.dayforcehcm.com | 2 |
| simplify.jobs | 2 |
| careers.ua.edu | 2 |
| careers.nttdata.com | 1 |
| haddadplumbingheating.applytojob.com | 1 |
| careers.lamresearch.com | 1 |
| gaskinslecraw.breezy.hr | 1 |
| fr.simplyhired.ca | 1 |
| hcea.applicantpro.com | 1 |
| hdr.referrals.selectminds.com | 1 |
| careers.cdmsmith.com | 1 |

`hiringcafe.com` was not matched by the plan's `hiring\.cafe|jobleads` rule; it remains in `other` in the observed query. The top two recognized unsupported families are Workday (50) and UKG (26), but this is provisional pending verifier review of unknown hosts. This file records the one authorized production aggregate; no second query was run.