# W8: 90-day ATS-family aggregate

- Query time: 2026-12-12 19:12 UTC (14:12 EST)
- Database: `talentos`, via TLS; connection value read from the owner's local `.env.local` and not printed or copied.
- Scope: application rows created in the previous 90 days, joined to jobs, using `apply_url` then `source_url` because the schema has no `jobs.url` column.
- Guard: read-only transaction, local statement timeout 60 seconds. Output contains counts only.
- Reported joined tickets: **11,102**.
- Reconciliation: the family rows below sum to **11,103**, one more than the reported joined-ticket count. The retained evidence does not identify which row is off. No second production aggregate was run; treat the family totals and M4 shortlist as provisional until the source output is recovered or a follow-up query is authorized.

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

## HiringCafe destination sample (M4 prerequisite)

- **Method:** used the existing active-jobs view, selected only `id`, `apply_url`, and `source_url`, preferred `apply_url` then `source_url`, kept unique effective URLs on `hiringcafe.com` or its subdomains, removed query strings and fragments, then chose 200 without replacement using seeded Fisher–Yates shuffle seed `20261212`.
- **Sample shape:** one host; 199 URLs had a `/job/{one-segment}` path and one had a root path. Raw paths and slugs were not retained.
- **Frame limitation:** this is a sample of active HiringCafe-linked job rows, not an exact sample of the 1,424 HiringCafe application tickets in the 90-day aggregate. The connected read-only data interface cannot join the 90-day application rows to jobs; no arbitrary SQL or second production aggregate was used. No candidate columns or values were read.
- **Fetch:** ran the M3 deterministic destination resolver against all 200 URLs using bounded HTTPS GET requests only (no browser, AI/model call, or candidate data). The resolver has the `hiringcafe.com` root and subdomain allowlist.
- **Result:** **0/200 resolved**, **0/200 ambiguous**, **200/200 unresolved** (100% unresolved). No destination ATS family was identified; every result was `method: none`.
- **Diagnostic limitation and follow-up:** the captured sample predates resolver diagnostic codes, so the 200 results do not reveal whether requests failed, returned blocked/non-HTML pages, or contained no extractable Apply link. The M3 branch now adds fixed, redacted reason codes to unresolved results and agent-run summaries; tests ensure response bodies and exception text are not retained. This instrumentation has not been replayed against the sample, so the family mix remains unknown. No production data was queried again and no second HTTP sample was run.
- **Decision:** the sample does not support finalizing the two M4 families. Keep Workday (50) and UKG (26) provisional; investigate why the deterministic resolver cannot extract a destination from HiringCafe pages before choosing adapters. Do not infer an ATS mix from this unresolved sample.

This sample is separate from and does not alter the retained 90-day aggregate above. It used no candidate-specific data and made no changes to TalentOS.
