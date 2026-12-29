# Muse-stuck tickets and the lab worker

A ticket Muse cannot finish lands in the AE Queue. The lab worker may take it from there, once, and fill the form up to Review. It never clicks the final Submit.

## How a ticket is handed over

- A person presses **Send to lab worker** on the row, or **Send eligible to lab worker** for the filtered list. Both work without any switch.
- Automatic handover is on since 29 December 2026 (`AI_APPLY_MUSE_STUCK_HANDOVER = "true"` in `wrangler.toml`). Set it to `"false"` and deploy to turn it off. It acts when Muse gets stuck from then on, and only when Muse gives a reason. Older stuck tickets use the buttons.
- The ticket moves to Ready for AE Application and waits for the first free lab PC that may take it.
- "Muse stuck" is read from `application_stage_history`, so a handed-over ticket still shows as Muse stuck.
- A Muse-stuck ticket that someone only moves back to Ready is **not** picked up by the worker on its own. Use the button.

A ticket stays with the AE, with the reason on the row, when it may already be sent or started, is a possible duplicate, had an earlier worker run, was taken over by a person, is Easy Apply, is a very large company, has no employer link, is on an unsupported site, or has no eligible lab PC. See `src/lib/museHandover.ts`.

No database migration is needed.

## Portal coverage on 29 December 2026

100 open Muse-stuck tickets. **None could be sent that day.** The first thing stopping each one: no employer link 33, an earlier worker run 28 (use Reset), may already be sent or started 26, unsupported site 5, candidate not applying 4, taken over by a person 2, review not finished 1, no approved PDF 1. This was read from the production database with the handover rules, assuming the pilot rollout setting (its value is a secret).

| Final employer site | Tickets | Worker has tested form code | TalentOS approves it | What is missing |
|---|---|---|---|---|
| Workday (Gentex, Axiom Space, SJ Industries, Nidec, EVS) | 5 | Yes | Yes | All had a worker run. Use Reset |
| recruiting2.ultipro.com | 1 | Yes | Yes | Had a worker run. Use Reset |
| recruiting.ultipro.com | 1 | Yes | No | May be started. A person checks it |
| jobs.ashbyhq.com (REGENT) | 1 | Yes | Yes | Muse says the candidate is not eligible |
| ats.rippling.com | 1 | Yes | Yes (public form) | May be sent. A person checks it |
| careers.uniti.com | 1 | No | No | Job system not identified |
| dailyjobs.remotejobs.synergize.co, jobapplier.app | 2 | No | No | Aggregators. Find the employer's own link |
| LinkedIn only | 76 | No, by rule | Not for worker filling | Employer link needed |
| HiringCafe or Indeed only | 10 | No, by rule | No | Employer link needed |
| No link at all | 2 | No | No | Employer link needed |

No new site approval is recommended now. None would have freed a ticket.

For the tickets with only a job-board link, Muse's notes often name a job system (UKG, Workday, iCIMS, NEOGOV, Paylocity). Those names are not verified links.

## Lab PC commands

Run in PowerShell on the lab PC. This **replaces** the PC's saved site list with every approved site except LinkedIn.

```powershell
cd "C:\TalentOS AI APP\five-candidates"
$sites = "https://boards.greenhouse.io,https://job-boards.greenhouse.io,https://jobs.lever.co,https://jobs.ashbyhq.com,https://consertus.wd501.myworkdayjobs.com,https://job-boards.eu.greenhouse.io,https://papedawson.wd12.myworkdayjobs.com,https://verizon.wd12.myworkdayjobs.com,https://axiomspace.wd5.myworkdayjobs.com,https://wilsonco.wd5.myworkdayjobs.com,https://bakerhughes.wd5.myworkdayjobs.com,https://cableone.wd1.myworkdayjobs.com,https://ferrovial.wd3.myworkdayjobs.com,https://poet.wd1.myworkdayjobs.com,https://imeg.wd1.myworkdayjobs.com,https://nvent.wd5.myworkdayjobs.com,https://barrywehmiller.wd1.myworkdayjobs.com,https://abb.wd3.myworkdayjobs.com,https://gi.wd1.myworkdayjobs.com,https://powerdesigninc.wd5.myworkdayjobs.com,https://asml.wd3.myworkdayjobs.com,https://hp.wd5.myworkdayjobs.com,https://hargroveepc.wd12.myworkdayjobs.com,https://ercot.wd1.myworkdayjobs.com,https://sjindustries.wd1.myworkdayjobs.com,https://recurrentenergy.wd12.myworkdayjobs.com,https://nature.wd108.myworkdayjobs.com,https://nidec.wd1.myworkdayjobs.com,https://invenergyllc.wd1.myworkdayjobs.com,https://ameresco.wd5.myworkdayjobs.com,https://ameren.wd1.myworkdayjobs.com,https://solvenergy.wd1.myworkdayjobs.com,https://evs.wd108.myworkdayjobs.com,https://techwave.wd108.myworkdayjobs.com,https://gentex.wd5.myworkdayjobs.com,https://aes.wd1.myworkdayjobs.com,https://coke.wd1.myworkdayjobs.com,https://edwards.wd5.myworkdayjobs.com,https://kla.wd1.myworkdayjobs.com,https://medtronic.wd1.myworkdayjobs.com,https://vhr-otsuka.wd1.myworkdayjobs.com,https://recruiting2.ultipro.com,https://recruiting.paylocity.com,https://www.paycomonline.net,public-https"
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\run-dedicated-worker.ps1 -SaveSettings -Sites $sites
$env:TALENTOS_APPLICATION_ROUTES_ENABLED = "true"
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\run-dedicated-worker.ps1 -KeepRunning
```

The routes line lasts only for that window, so run it again before each start. A `TALENTOS_ATS_PREPARATION_ORIGINS` value in the Windows user settings wins over the saved list.
