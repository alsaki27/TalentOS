# Live supervised test: real tickets to Review on the lab PC

For Codex. These instructions **replace every earlier "visible browser gate" instruction**. Read all of section 0 before doing anything.

Goal: take real, AE-approved tickets (not LinkedIn, not Indeed), let the TalentOS worker open them in the candidate's own Brave profile on the lab PC, create employer accounts where needed, fill the application from approved data, and **stop at the final Review page**. The owner watches it happen on the lab PC screen. Nobody clicks Apply except the owner.

---

## 0. Rules (these override earlier instructions)

### R1. Automation is expected. Visibility is the rule.

- The **TalentOS worker** (Node.js + Playwright over a loopback DevTools connection to Brave) **is the automation**. Use it. Do not hand-drive the browser with clicks or screenshots when the worker can do the step.
- Every browser must be a **headed Brave window on the lab PC's interactive desktop** (the session where the owner is signed in and sees the screen).
- Forbidden: headless browsers; any browser started directly from an SSH command (it lands in a hidden session); DevTools ports bound to anything other than `127.0.0.1`; LinkedIn and Indeed.

### R2. How to start anything visibly from SSH

SSH commands run in a session the owner cannot see. To start a visible program, use an **interactive scheduled task** for the signed-in user, then delete the task:

```powershell
$user = (Get-CimInstance Win32_ComputerSystem).UserName          # the signed-in console user
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -File "C:\path\to\script.ps1"'
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName 'TalentOS-Visible' -Action $action -Principal $principal -Force | Out-Null
Start-ScheduledTask -TaskName 'TalentOS-Visible'
Start-Sleep 5
Unregister-ScheduledTask -TaskName 'TalentOS-Visible' -Confirm:$false
```

Then **prove it is visible**, every time, before continuing:

```powershell
$console = (Get-Process explorer | Select-Object -First 1).SessionId
Get-Process brave, node -ErrorAction SilentlyContinue | Select-Object Name, Id, SessionId, MainWindowTitle
# Every brave/node process you started must have SessionId -eq $console, and Brave must have a MainWindowTitle.
```

If the session IDs differ, kill only the processes you started and relaunch with the task. **Do not ask the owner to bring a window into view.** That is your job.

### R3. Do not hand work back to the owner

Only ask the owner for:
1. the approvals in section 1;
2. solving a CAPTCHA or MFA prompt (automation must never solve these);
3. a secret or login you cannot obtain.

Everything else (launching profiles, enrolling profiles, installing extensions, resolving URLs, reading the database, routing tickets) you do yourself and report.

### R4. Final Apply belongs to the owner

Never click Submit, Apply, Send or Finish on an application. When the worker reaches Review, leave that tab open (it shows **blue: "Ready for your Apply click"**) and move on.

### R5. One operator, many helpers

If you run multiple agents: **exactly one "operator" agent controls the lab PC** (SSH, scheduled tasks, worker, browsers). Other agents only do read-only preparation (database queries, URL resolution, CSV building, checking evidence) and hand results to the operator. Two agents must never drive the PC at the same time.

### R6. Every ticket ends with a recorded outcome

Each ticket ends as `REVIEW_READY` or `BLOCKED(<reason>)` with evidence (section 5). Never skip a ticket silently. Never edit database rows by hand to make a ticket eligible or to clear a blocker.

### R7. Stop the whole run immediately if

- anything looks like an application was submitted;
- a page opened in the wrong candidate's profile;
- a password, reset link or code appears in any log or output;
- the production app's error rate jumps, or the worker crash-loops.

Write what happened in the run log, stop the worker, and report.

---

## 1. Approvals needed before starting (the owner states these in chat)

The worker talks to the production TalentOS. The features this test needs (ATS routing, credential vault, live handoff, AE desk, tab status) are in **unmerged PRs #164, #167, #168** and their database migrations **163–172**, which production does not have. Nothing below works until they are live.

**A1. Release approval.** Quote the owner's approval in the run log, for example: *"Approved: deploy #164 + #167 + #168 to production with migrations 163–172, pilot flags only."* Without it, stop after section 3 (read-only preparation).

When approved:
1. Confirm CI is green on the heads of #164, #167 and #168. Merge #167 and #168 into `codex/local-rebuild` (#164's branch) with normal merges. Do not force-push.
2. Read `.github/workflows/deploy.yml` and the migration docs. Deploy the way the repository deploys. Do not invent a new path.
3. Before migrating, take a backup of the production database (`pg_dump` custom format) to a location the owner names, and a schema-only dump. Record file names and sizes.
4. Apply migrations 163 through 172 **in order**. After each, run a check query that the new table, column or constraint exists. Re-running a migration must be a no-op.
5. Deploy the web app. Check the health route and the AI Apply Queue page load.
6. Flags, all scoped to the pilot:
   - ATS preparation origins: Greenhouse, Lever, Ashby, Workday only.
   - `AE_LIVE_HANDOFF_ENABLED=true`.
   - AI Apply enrollment only for the pilot candidates (section 3) and only the lab PC's worker.
   - Every final-action and submit flag stays **off**. List the effective values in the run log.
7. Rollback: flags off and redeploy the previous web build. Migrations are additive and stay.

**A2. Optional, for resets during the test.** The automatic password-reset bot is not built yet (it is planned in `AI_AGENTS_GLM_5_3_FLASH_HANDOVER_2026-12-12.md`, WP11). If an employer account already exists and needs a reset during this test, either mark the ticket `BLOCKED(existing_account_reset_needed)`, or, with the owner's approval, issue candidate-bound Credential Assist keys at `/admin/extension-keys` after the deploy and install Credential Assist (section 2.4) so the reset is captured into the vault.

---

## 2. Lab PC setup (operator)

### 2.1 Worker build

On the lab PC, in the worker checkout:

```powershell
git fetch origin codex/captcha-worker-20261211
git checkout codex/captcha-worker-20261211
git pull --ff-only
npm ci
npm run build
npm test -- --runInBand
```

Record the commit and the pass counts.

### 2.2 Enroll the pilot candidates' profiles

Only one of the six relevant candidates is registered today. Use the existing scripts, in this order, for every pilot candidate:

1. Build the verified map CSV (`candidate_number,candidate_id,status`) from a **read-only** production query. Match by candidate UUID, never by name.
2. Run `scripts/enroll-candidate-roster.ps1` with `-Check`, then `-Install`, then `-Enroll` (see `docs/TAB_STATUS_HELPER.md` and `docs/BRAVE_LAB_PC.md`).
3. Run `scripts/install-tab-status-roster.ps1 ... -Check`, `-Install`, `-Check`.
4. Confirm the worker registry now lists each pilot candidate's UUID with its profile, and the server shows those candidates as advertised by the lab PC worker.

### 2.3 Start everything visibly (R2)

1. Close any Brave window you did not start yourself only if it belongs to a pilot profile and the owner agrees. Leave the owner's LinkedIn Chrome window alone.
2. Through an interactive scheduled task, open each pilot candidate's profile with `scripts/open-candidate-profile.ps1 -Debugging` (loads the tab-status extension and a loopback DevTools port).
3. Through an interactive scheduled task, start the worker with `scripts/run-dedicated-worker.ps1` in the retained-tab mode with `-TabStatus` (or start the AE PC helper `AEFocusHelper.exe` and press Start worker, which runs it in the same session).
4. Prove visibility with the session-ID check. Confirm the tab-status bridge sees each profile's extension heartbeat.

### 2.4 Credential Assist (only if A2 was approved)

Run `scripts/install-credential-assist-roster.ps1 -Check` then `-Install` with the approved identity map (candidate number, UUID, name, approved email from a read-only query). Keys are entered per browser session; never write them to disk.

---

## 3. Choose the tickets (helper agents, read-only)

1. Query production, read-only: tickets in `ready_for_application`, not applied, active job, active candidate, approved tailored PDF present, candidate in the pilot set (section 2.2). Exclude any job URL on `linkedin.com` or `indeed.com`.
2. For each ticket, find where the application really happens:
   - If the job URL is already on Greenhouse, Lever, Ashby or Workday, keep it.
   - If it is an aggregator (HiringCafe, JobLeads and similar), fetch the posting page with a plain HTTP request (no browser) and extract the outbound Apply link. Classify the destination with `detectAts` from `scripts/ats-preparation.cjs`.
   - Check how `aiApplyRoutingService` and `pinnedJobUrlSql` decide the portal origin for a ticket. If the ticket's pinned URL is an aggregator and the product has no supported way to route it to the employer ATS, record `BLOCKED(aggregator_not_routable)` for that ticket and write down what would be needed. **Do not edit job or application rows by hand.**
3. Keep tickets whose destination is supported. Aim for 10, at most 2 per candidate in the first round. If fewer than 5 qualify, widen the pilot candidate set (repeat 2.2 for more candidates) before starting.
4. Output a table: ticket A#, candidate number, company, title, original URL, resolved ATS URL, ATS family, approved PDF present, answers likely missing.

---

## 4. Run the tickets (operator)

1. Route each selected ticket through the **normal TalentOS action** (the AI Apply Queue routing for that ticket), not through the database.
2. Watch the worker claim it. The candidate's tab turns **green (Working)**.
3. **Accounts:**
   - If the portal needs an account and none exists, the worker signs up with a generated password. It saves the password to the vault as pending before submitting, and confirms it after explicit success. Record vault state with a query that returns only state and timestamps, never the password.
   - If the portal asks to verify the email: open the shared mailbox (or the candidate's TalentOS inbox) in a visible browser, find the verification email for that candidate and portal, and open the link **in the same candidate's Brave profile**. Then use the AE desk "Done, verify & resume" so the worker checks and continues.
   - If the account already exists and no credential is stored: follow A2 (blocked, or reset through Credential Assist).
4. **CAPTCHA or MFA:** the tab turns red. A CAPTCHA parks the ticket and the PC takes the next one. Tell the owner which tab and ticket need them. Continue with other tickets meanwhile.
5. **Missing answers:** the ticket appears in the AE desk "Answer needed" section. Answer only from the candidate's approved facts or clearly established data. If the answer is a personal fact nobody has, record `BLOCKED(answer_needed: <question>)`.
6. **Review:** when the tab turns **blue**, record the evidence (section 5) and stop. Do not click anything on that page.
7. A ticket gets at most **2 attempts**. If the same blocker repeats, record it and move on.
8. Do not hotfix production during the run. Write every code problem down (section 6) for a fix branch afterwards.

---

## 5. Evidence per ticket

Store on the lab PC under `C:\TalentOS-LiveTest\<date>\` (not in git):

- ticket A#, request ID, candidate number, company, ATS family, resolved URL;
- outcome: `REVIEW_READY` or `BLOCKED(<reason>)`;
- account result: created, signed in with stored credential, verification needed, existing account blocked;
- vault state after the run: none, pending, confirmed, invalid (state only);
- tab colours seen at each step;
- one screenshot of the Review page (local only);
- time from claim to Review, number of AE or owner interventions and why;
- any error text from the worker log (secrets redacted).

---

## 6. Report

When all selected tickets have an outcome, post:

1. A results table (one row per ticket, columns from section 5).
2. Totals: tickets tried, reached Review, blocked by reason, accounts created, verifications done, CAPTCHAs, average time to Review.
3. Bugs found: one entry each with steps to reproduce, the log lines (redacted), and the file you think is responsible.
4. What the owner needs to do now: the list of blue tabs ready for the Apply click, and any red tabs waiting for a CAPTCHA.
5. Confirmation lines: "No application was submitted", "No secret appears in logs", "Only lab PC interactive-session browsers were used", "Final-action flags were off throughout" (with the flag listing).

---

## 7. Do not

- Use LinkedIn or Indeed.
- Click any final Apply or Submit.
- Solve CAPTCHAs or MFA by automation.
- Edit database rows by hand to make tickets eligible or clear blockers.
- Copy profiles, cookies or passwords between candidates.
- Run browsers headless or in the SSH session.
- Ask the owner to perform steps you can do yourself.
