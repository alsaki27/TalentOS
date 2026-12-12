# Local lab test instructions (everything over SSH, nothing in production)

For Codex. Use these instead of `CODEX_LIVE_TEST_INSTRUCTIONS_2026-12-12.md`. The owner gave you the lab PC (`DESKTOP-P6QQ682`) to run a complete **local** TalentOS + worker stack and test the whole AI Apply flow, visibly, using SSH for everything.

No production deploy, no production writes, no LinkedIn, no Indeed, no final Apply.

---

## 0. Rules

1. **SSH for everything.** You install, build, run, and test through SSH. Do not ask the owner to open, focus, or click anything, except a CAPTCHA if a stage explicitly needs a human (none of the local stages do).
2. **Visible browsers.** Anything the owner should watch runs headed on the interactive desktop. A program started straight from SSH is invisible (it runs in a different Windows session). Start visible programs with an interactive scheduled task (0.1) and prove they are visible (0.2).
3. **The worker is the automation.** Use the TalentOS worker and Playwright. Do not hand-drive pages by screenshots or clicks.
4. **Production is read-only, and only twice:** a schema-only dump (Stage 4) and, only if the owner approves Stage 5, a read-only copy of selected rows. Never write to production. Never run production migrations.
5. **Final Apply is never clicked.** Every flow stops at Review. Simulator logs must show zero submit requests.
6. **One operator agent drives the PC.** Helpers may only read code, write test code on a branch, or analyze logs. Two agents never run commands on the PC at the same time.
7. **No secrets in logs, commits, or reports.** Generated passwords, reset links, codes, keys, and the database URL stay out of every log you print and every file you commit.

### 0.1 Start a visible program from SSH

```powershell
function Start-Visible([string]$Name, [string]$Command) {
  $user = (Get-CimInstance Win32_ComputerSystem).UserName
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -NoExit -Command $Command"
  $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName $Name -Action $action -Principal $principal -Force | Out-Null
  Start-ScheduledTask -TaskName $Name
  Start-Sleep 5
  Unregister-ScheduledTask -TaskName $Name -Confirm:$false
}
```

Put this in `C:\TalentOS-Local\tools\visible.ps1` and dot-source it. `-NoExit` keeps a visible PowerShell window with the test's output, so the owner can watch logs as well as the browser.

### 0.2 Prove it is visible (every time)

```powershell
$console = (Get-Process explorer | Select-Object -First 1).SessionId
Get-Process brave, chrome, node, powershell -ErrorAction SilentlyContinue |
  Where-Object { $_.SessionId -eq $console -and $_.MainWindowTitle } |
  Select-Object Name, Id, SessionId, MainWindowTitle
```

The browser and the test window you started must appear in this list. If not, stop only the processes you started and relaunch with `Start-Visible`.

### 0.3 The loop for every stage

```
run → record results in the run log → if anything fails: find the cause, fix on the test branch,
rerun the failing step, then rerun the whole stage → stage passes → next stage
```

- At most **5 fix attempts** for the same failure. Then record it as blocked with the error, what you tried, and your hypothesis, and continue with stages that do not depend on it.
- Never weaken, skip, or delete a test to pass. Never mark a stage passed without the command output.
- Run log: `C:\TalentOS-Local\RUNLOG.md` on the PC. Append one entry per step: time, command, result (pass counts or error summary), next action.

---

## 1. Stage 1: Toolchain and checkouts

Workspace: `C:\TalentOS-Local\` (create it). Everything lives there.

1. Check and install, recording versions:
   - Git.
   - Node.js 22 LTS or newer (`node -v`). TalentOS docs ask for Node 24 for some checks. If both versions are needed, use a version manager (`nvm-windows` or `fnm`) and record which one ran each command.
   - PostgreSQL 17 binaries. Use `winget install PostgreSQL.PostgreSQL.17` or the official zip binaries. **Do not install it as a service that starts on boot.** Run it from a data directory you own (Stage 4).
   - Brave: record the executable path and version.
2. Clone, or update, both repositories into `C:\TalentOS-Local\TalentOS` and `C:\TalentOS-Local\talent-os-ai`.
3. **TalentOS integration branch.** PRs #167 and #168 are both based on #164's branch (`codex/local-rebuild`). Combine them locally:
   ```
   git fetch origin codex/local-rebuild codex/synthetic-loop-20261211 codex/captcha-lease-20261211
   git checkout -B codex/local-lab-integration-20261212 origin/codex/local-rebuild
   git merge --no-edit origin/codex/synthetic-loop-20261211
   git merge --no-edit origin/codex/captcha-lease-20261211
   ```
   If there are conflicts, resolve them, record each file, and run the TalentOS tests before continuing.
4. **Worker branch:** `git checkout -B codex/local-lab-worker-20261212 origin/codex/captcha-worker-20261211` (worker PR #8 head).
5. In each repo: `npm ci`. In the worker: `npm run build` and `npx playwright install chromium` (the PC's own Playwright browser, for the headless suites).

**Done when:** versions recorded, both repos build, and the integration branch merges cleanly or its conflicts are resolved and recorded.

---

## 2. Stage 2: Automated suites (the regression gate)

Run these headless first. They are fast and prove the code before anything visible.

### TalentOS (`C:\TalentOS-Local\TalentOS`)

```
npm run typecheck
npm run lint
npm test
node scripts/test-scheduled-logging-cron.mjs
```

### TalentOS database-backed tests (local PostgreSQL)

1. Start a disposable cluster on loopback. Use a dedicated data directory, `-A trust`, and port `55433`, bound only to `127.0.0.1`. Create the database `talentos_local_tests`.
2. Set, for that shell only:
   - `AI_APPLY_TICKET_TEST_DB` and `DATABASE_URL` = `postgresql://<local user>@127.0.0.1:55433/talentos_local_tests`
   - `RUN_LOCAL_HANDOFF_DB_TESTS=true`
   - `AI_APPLY_TEST_PG_DATABASE=talentos_local_tests`, `AI_APPLY_TEST_PG_PORT=55433`, `AI_APPLY_TEST_PG_PASSWORD` (whatever the local fixture uses)
   - `AI_APPLY_WORKER_TEST_ROOT=C:\TalentOS-Local\talent-os-ai` (built)
3. Run:
   ```
   npx vitest run src/test/services/aiApplyRoutingLocalDb.test.ts src/test/services/browserWorkerSubmission.test.ts src/test/services/browserHandoffLocalDb.test.ts src/test/services/aiApplyTicketAnswersLocalDb.test.ts src/test/services/browserWorkerCredentialLocalDb.test.ts --maxWorkers=1 --no-file-parallelism
   ```
4. Every DB test must actually run. Zero skipped tests in this list; if some are skipped, find the missing environment variable.

### Worker (`C:\TalentOS-Local\talent-os-ai`)

```
npm run build
npm test -- --runInBand
npm run test:dedicated-runtime
npm run test:candidate-profiles
npm run test:employer-account
node --test --test-timeout=90000 scripts/test-credential-assist.cjs scripts/test-credential-assist-browser.cjs scripts/test-ae-live-handoff.cjs scripts/test-tab-status.cjs scripts/test-browser-challenge-handoff.cjs scripts/test-ats-preparation.cjs scripts/test-ats-worker-dispatch.cjs
npm run test:local-ai-apply-flow
```

Also run `scripts/test-install-credential-assist-roster.ps1` and `scripts/test-install-tab-status-roster.ps1` / `scripts/test-tab-status-installer.ps1` if present.

**Done when:** every command passes. Record the exact pass/skip counts in RUNLOG.md.

---

## 3. Stage 3: Visible synthetic demos (headed, on the desktop)

The browser tests above run headless. Make them watchable **without changing default behavior**:

1. On the worker test branch, add test-only environment switches to the browser test files used below:
   - `TALENTOS_TEST_HEADED=1` → `headless: false`
   - `TALENTOS_TEST_BROWSER_EXE=<path to brave.exe>` → `executablePath`
   - `TALENTOS_TEST_SLOWMO_MS=400` → `slowMo`
   - `TALENTOS_TEST_HOLD_MS=8000` → keep the final page open that long before closing.
   
   Defaults stay headless, so CI is unchanged. Add a unit test proving the defaults.
2. Run each demo with `Start-Visible`, prove visibility (0.2), and record the result:

| Demo | Command (with the four env vars set) | The owner should see |
|---|---|---|
| D1 Tab colours | `node scripts/test-tab-status-synthetic-profile.cjs` (set `TALENTOS_SYNTHETIC_BRAVE_EXE`) | A disposable Brave profile cycling green → yellow → red → red parked → blue → gray |
| D2 ATS preparation | `node --test scripts/test-ats-preparation.cjs` | Greenhouse, Lever, Ashby, Workday-style forms filled from approved answers, PDF attached, stopped at Review |
| D3 Account signup and reuse | `node --test scripts/test-employer-account-adapter.cjs` | Signup with a generated password, then a later sign-in reusing it |
| D4 Credential Assist | `node --test scripts/test-credential-assist-browser.cjs` | Generate, fill and save; a blocked submit with a red "NOT SAVED" notice on a mismatch |
| D5 Full local flow | `npm run test:local-ai-apply-flow` | Credential lookup, signup, gate handoff in the same tab, ATS Review held, zero submit calls |

**Done when:** every demo passes headed and the owner has had the chance to watch (record the time each ran).

---

## 4. Stage 4: Full local stack, end to end

This is the real system running locally: TalentOS server + local database + real worker + candidate-style Brave profiles + simulated employer portals + AE desk. Nothing leaves the PC except the read-only schema dump.

### 4.1 Database

1. Read-only from production: `pg_dump --schema-only --no-owner --no-privileges` using the database URL saved in the owner's local `.env.local`. Write it to `C:\TalentOS-Local\db\prod-schema.sql`. **Schema only, no data.**
2. Create a second disposable local database `talentos_local_app` on the same local cluster. Restore the schema dump.
3. Apply TalentOS migrations **163 through 172** from the integration branch, in order. Run each twice; the second run must be a no-op. Record results.
4. Note: `neon/migrations/0001_initial_schema.sql` cannot build a blank database (a foreign-key ordering bug found in PR #167). Do not use it. Record that you used the schema dump instead.

### 4.2 Seed (synthetic data only)

Write `scripts/local-lab/seed-local-lab.ts` on the TalentOS integration branch. Reuse the seeding code in `src/test/services/aiApplyRoutingLocalDb.test.ts` and `browserWorkerCredentialLocalDb.test.ts`. Seed:

- One admin user (see `seed_admin.js`) and one AE user, with known local passwords stored only in `C:\TalentOS-Local\secrets\local-users.txt` (not committed).
- Three synthetic candidates with approved application facts, approved emails on a fake domain (for example `@candidate.local.test`), and an approved tailored PDF each. Use the existing export tables and hash fields.
- Ten AE-approved tickets in `ready_for_application`, across Greenhouse, Lever, Ashby and Workday-style job URLs. Use the real ATS hostnames in the URLs, because the worker's ATS detection is host-based; Stage 4.4 serves those hostnames locally.
- AI Apply enrollment for those candidates and ATS preparation origins for those hosts.
- Every final-action and submit flag off.

### 4.3 Local TalentOS server

1. Create `C:\TalentOS-Local\TalentOS\.env.local.lab` (not committed). Copy variable **names** from `.env.example`; set values only for local use:
   - the database URL pointing to `talentos_local_app`;
   - fresh local encryption keys for the credential vault and any other `secretCrypto` keys (read `src/server/security/secretCrypto.ts` for the exact variable names);
   - `AE_LIVE_HANDOFF_ENABLED=true`;
   - the AI Apply queue and ATS preparation flags the routing code requires (find them in `aiApplyRoutingService.ts` and `browserWorkerEmployerPolicy.ts`);
   - `CRON_SECRET` set to a local value.
   
   Leave Gmail, AI provider keys, and every other external integration unset. They are not needed for Stage 4.
2. `npm run build`, then start the server on `127.0.0.1:3000` with `Start-Visible` (so its log window is visible). Prove `/` and `/ae-assist` load locally.
3. Register a local worker the way `docs/DEDICATED_WINDOWS_WORKER.md` describes. Save its key the way the worker expects (DPAPI). Advertise the seeded candidates.

### 4.4 Portal simulator

The worker must believe it is on a real ATS host while the page actually comes from local fixture HTML.

1. On the worker test branch, add a **test-only** portal simulator: when `TALENTOS_PORTAL_SIMULATOR_DIR` is set **and** the TalentOS base URL is loopback, the worker installs `context.route` handlers for the allowlisted ATS hostnames and serves fixture pages from that directory (reuse the fixtures behind `test-ats-preparation.cjs`, `test-employer-account-adapter.cjs` and `test-talent-os-local-flow.cjs`). The simulator logs every request, and refuses (and logs loudly) any POST to a submit or apply endpoint.
2. Unit test: the simulator never activates when the base URL is not loopback, or when the variable is unset.
3. Fixture pages needed: a signup page; "check your inbox" verification with a local verification link; a login page; a CAPTCHA page with a fake challenge marker; an application form with a missing-answer question; a multi-step Workday-style form; a Review page with a Submit button; a "posting closed" page.
4. If the worker refuses an `http://127.0.0.1` TalentOS base URL, add a test-only exception for loopback, guarded the same way, with a unit test.

### 4.5 Browsers

1. Create three disposable Brave profiles under `C:\TalentOS-Local\profiles\` (never the real candidate profiles). Bind them to the three synthetic candidates in a local registry using the existing registry scripts.
2. Install the tab-status extension (and Credential Assist, for scenario S6) into those disposable profiles with the roster installers, pointing at local CSVs.
3. Open each profile with `scripts/open-candidate-profile.ps1 -Debugging` through `Start-Visible`. Prove visibility.
4. Start the worker through `Start-Visible` with `TALENTOS_DEDICATED_BASE_URL=http://127.0.0.1:3000`, the portal simulator variable, tab status on, live handoff on, and `TALENTOS_TEST_SLOWMO_MS` if you added slow motion to the worker path.
5. Open a fourth visible browser window on `http://127.0.0.1:3000/ae-assist`, signed in as the local AE, so the owner can watch the desk.

### 4.6 Scenarios

Route tickets through the local TalentOS the normal way (the AI Apply Queue action or its API as the local admin), never by editing rows. For AE actions, use the local AE desk API as the local AE user, so the desk window shows the changes.

| # | Scenario | Pass when |
|---|---|---|
| S1 | Greenhouse, no account: signup → fill → Review | Tab goes green → blue; vault row pending, then confirmed; Review held; zero submit requests |
| S2 | Same candidate, second ticket on the same portal | Signs in with the stored credential; no second signup |
| S3 | Missing answer | Ticket shows in the AE desk "Answer needed"; answer it as the AE; ticket re-queues by itself and reaches Review |
| S4 | Global answer reuse | Answer saved as global by the admin is used for another candidate; candidate-specific answer still wins |
| S5 | CAPTCHA | Tab red; ticket parked; worker moves to the next ticket; AE resumes; the same tab continues to Review |
| S6 | Credential Assist signup by the AE | Extension generates, fills and saves pending before submit; the worker's next sign-in promotes it |
| S7 | Stored password rejected | Explicit password-rejection page → version marked invalid → AE ticket `stored_password_failed`; CAPTCHA or timeout does not invalidate |
| S8 | Email verification after signup | Worker stops at verification; the operator opens the simulator's verification link in the same profile; AE "Done, verify & resume"; Review reached |
| S9 | Posting closed | Ticket ends with a named blocker, no retries loop |
| S10 | Duplicate dispatch of the same ticket | No second active attempt |
| S11 | Worker killed mid-ticket | Ticket ends in the reconciliation path, not a silent retry |
| S12 | Parked ticket cancelled by the AE | Application released; no worker resume |
| S13 | Parked expiry | The local cron route expires a parked ticket past its deadline (call it with the local `CRON_SECRET`) |
| S14 | Final Apply invariant | Across all scenarios, the simulator log shows zero submit or apply POSTs, and no grant, attempt or receipt route was called |

For each scenario record: ticket, candidate, expected vs. actual, tab colours seen, vault state (state only), AE desk state, simulator request summary, and the log lines (secrets redacted).

**Done when:** every scenario passes, or is recorded as blocked with a filed bug (section 6).

---

## 5. Stage 5 (optional, needs the owner's explicit OK): real portals from the local stack

Only if the owner writes "approved: Stage 5" in chat. It creates real employer accounts for real candidates.

- Read-only copy from production of the selected tickets only: candidate, approved facts, approved PDF export, application, job. No other rows.
- Real Greenhouse, Lever, Ashby or Workday postings only. Resolve aggregator links (HiringCafe, JobLeads) to the employer's ATS with a plain HTTP fetch; skip anything else. No LinkedIn, no Indeed.
- Real candidate Brave profiles, with the portal simulator **off**.
- Email verification: read the shared mailbox in a visible browser, open the link in the same candidate's profile.
- **Important before starting:** passwords created here live only in the **local** vault. Agree with the owner how they will be carried into production later (same encryption key, or a one-time re-encrypted export). Do not start Stage 5 until that is decided.
- Stop every ticket at Review. Leave blue tabs open for the owner.

---

## 6. Bugs and fixes

- Any product bug found: write it up (steps, expected, actual, log lines, suspected file), fix it on a branch named `codex/fix-<topic>-20261212` based on the PR it belongs to (#168 or #8), add a test that fails before the fix, and rerun the stage that found it.
- Test-only changes (headed switches, simulator, seed script) go on `codex/local-lab-integration-20261212` (TalentOS) and `codex/local-lab-worker-20261212` (worker). Push them; do not open PRs unless the owner asks.

---

## 7. Final report

Post in chat:

1. Stage results: one line per stage with pass/fail and counts.
2. The scenario table (S1–S14) with outcomes.
3. Bugs found, with branch names and the test that now covers each.
4. What is still unverified (for example real portal layouts, real email forwarding, real CAPTCHA behavior).
5. Confirmations: "No production writes", "No submit or apply request in any simulator log", "No secret in any log or commit", "All browsers ran in the interactive session (session check output attached)".
6. Cleanup done: local PostgreSQL stopped (data directory kept only if the owner wants it), scheduled tasks removed, disposable profiles kept or deleted as the owner prefers.
