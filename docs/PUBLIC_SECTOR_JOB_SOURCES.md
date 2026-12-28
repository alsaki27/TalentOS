# Public-sector job sources

`scripts/public_sector_ingest.py` reads government job boards and sends postings
to Job CEO, the same way `actalent_ingest.py` does. The workflow
`public-sector-sources-ingest.yml` runs it daily at 23:30 UTC.

## What gets sent

Postings are matched to the fields and states of the candidates being placed
now (status `active`, stage `applying`), read at run time from
`GET /api/job-ceo/active-fields`, which returns totals only. Matching is the job
pool's (senior roles, internships, faculty posts and roles asking for more than 5
years are left out). Postings that need a security
clearance, or that only a U.S. citizen may take, are left out. Ones open to
permanent residents are kept, and residency wording alone drops nothing. Kept postings are marked `prematched`, so Job CEO keeps them without the QA
Bouncer. There is no daily cap. If the totals cannot be read, nothing is sent.

- Actalent's fiber/CAD/GIS title filter instead: set the repository variable
  `PUBLIC_SECTOR_MATCH` to `titles`.
- To cap a run: repository variable `PUBLIC_SECTOR_LIMIT`.
- Matches are sent every 25 while the run reads. It stops reading after 230
  minutes (`--max-minutes`), because the workflow is cut off at 300.
- Listing one board stops after 40 minutes. Virginia is slow enough to hit this,
  so only the first part of its list is read.

## Sources

Checked 2026-12-27: listings are public, robots.txt allows the pages read, and
no terms forbidding automated access or reuse were found. None of these has
given written permission.

| id | Board | Postings listed |
|---|---|---|
| ar, fl, vt | State boards of Arkansas, Florida, Vermont | 227, 929, 163 |
| az, va | State boards of Arizona, Virginia (5 s between requests) | 434, 3,974 |
| ct, md | State boards of Connecticut, Maryland (JobAps) | 144, 278 |
| de | State of Delaware (JobAps), added 2026-12-28 | 210 |
| il, in | State boards of Illinois, Indiana (SuccessFactors), added 2026-12-28; no terms seen on the boards | 366, 470 |
| nc, ne | State boards of North Carolina, Nebraska (Workday), added 2026-12-28; no terms seen on the pages read | 922, 317 |
| 22 more | Cities, counties, universities and authorities on Workday, PageUp and SuccessFactors, added 2026-12-28 (ids end in the state code) | not counted |
| ny | New York State | 1,742 |
| tasa | Texas school districts (TASA Career Center) | 306 |
| nyc | City of New York open data | 1,472 |
| karnes-tx, guadalupe-tx | County PDF postings | 8, 19 |
| 64 more Texas counties (`*-tx` in the sources file) | County PDF postings, added 2026-12-28. Listings were read with a page fetcher; robots.txt was not readable beforehand | varies, often none |
| usajobs | Federal jobs; needs a free API key | not tested |

The script reads a county only if its robots.txt allows the page or the site has
none; one that refuses or does not answer is skipped. A county that lists
nothing or fails gives a warning, not a failed run.

NYC publishes no page per job, so its link is the dataset record and the way to
apply is in the description.

## Turning on USAJOBS

1. Request a key at <https://developer.usajobs.gov/apirequest/>.
2. Add the repository secrets `USAJOBS_API_KEY` and `USAJOBS_EMAIL` (the address
   the key was registered with).

It is written from the API documentation and has not run against the API.

## Left out

- NEOGOV / GovernmentJobs boards: their terms forbid automated access.
- ESC13's job board: its terms bar copying and commercial use.
- Minnesota: the board blocks automated clients.
- Oklahoma and Oregon (Workday): their robots.txt answered 429 (too many
  requests) to the script on 2026-12-28.
- Georgia: the search page has a bot check.

The 2026-12-28 additions were tested with `--check` on GitHub. Terms were
looked for briefly, mostly on the employer's own website, so "none found" is
thin evidence. Left out because their terms bar copying or commercial reuse:
Hillsborough County Sheriff, New Jersey Institute of Technology, New Mexico
State University, Research Foundation of CUNY, SEPTA, CPS Energy, Metropolitan
Washington Airports Authority and Waukesha County. Many Workday sites answered
"too many requests" to GitHub and were not added.

## Adding a source

Check robots.txt and the terms first. Then add a line to
`scripts/public_sector_sources.json`, using an existing `kind` or a new one in
the script, and run:

```bash
python scripts/public_sector_ingest.py --source <id> --check
python scripts/public_sector_ingest.py --source <id> --dry-run --limit 3
python -m unittest scripts/test_public_sector_ingest.py
```
