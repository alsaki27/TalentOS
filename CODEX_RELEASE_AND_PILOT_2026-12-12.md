# Release and real-candidate pilot: instructions for Codex

The owner asked for everything merged and running, without breaking what TalentOS does today, and a live test with real candidates. Claude is merging the code. Codex does the steps that need the owner's machine, which can reach the production database and Cloudflare. Do these in order, and stop at the first failure.

Release branch: `claude/release-ai-apply-20261212` (PR #169 into `neon-cloudflare-migration`). It contains PRs #164, #168 and #167, an ordered migration script, and the Automation Control Center (`/automation`).

## Safety rules for every step

- Production is touched only by the exact commands below. No other writes.
- Never print, commit or paste the database URL, Cloudflare tokens, or any password.
- If any check fails, stop, write what happened in `C:\TalentOS-Release\RELEASE-LOG.md`, and report. Do not improvise a fix on production.
- Final Apply is never clicked by anything.

## R1. Production database (do this before the code is merged)

Wait for Claude's message that the release branch head includes migration `182_automation_controls.sql` (the Control Center). Then:

1. `git fetch origin claude/release-ai-apply-20261212` and check it out in a new worktree. Record the commit SHA.
2. **Read-only inventory.** With `DATABASE_URL` taken from the owner's local `.env.local` (set it in the shell only):
   `bash scripts/release/apply-ai-apply-schema.sh --check`
   Save the output to the release log.
3. **Rehearsal.** Read-only `pg_dump --schema-only --no-owner --no-privileges` of production into a disposable local PostgreSQL, then run the script against that local database (apply mode). It must finish with "applied and verified". Run it a second time; it must also succeed. Record timings.
4. **Backup.** `pg_dump -Fc --no-owner` of production to a folder the owner chooses on this machine (not in any repo, not uploaded anywhere). Record the file name, size and SHA-256.
5. **Apply.** Run the script against production (apply mode). It stops at the first failure.
6. **Verify.** Run `--check` again (every table present), and these read-only checks:
   - `SELECT key, enabled FROM automation_controls ORDER BY key;` → 7 rows, all `false`.
   - `SELECT mode, count(*) FROM ai_apply_agent_settings GROUP BY mode;` → all `shadow`.
7. Report the release log to the owner and tell Claude the database is ready.

If step 5 fails partway: stop. The completed migrations are additive and harmless to the running site. Report which file failed and the error.

## R2. Deploy (Claude does this)

After R1, Claude marks PR #169 ready and merges it once CI is green. CI then deploys automatically. Every new automation is off, so production should behave exactly as before.

**Smoke check right after the deploy.** Codex runs this with a browser on the owner's machine, signed in as the owner. Read-only: open each page, no form submissions.
- login; dashboard; candidates list and one candidate profile;
- the résumé tailoring page and one existing application packet;
- AI Apply Queue; Application Queue; `/ae-assist`;
- `/automation`, which shows "Off" everywhere with no errors;
- the inbox.

Record anything broken immediately. **Rollback:** Claude reverts the merge commit on `neon-cloudflare-migration`, and CI redeploys the previous build, which works on the new schema.

## R3. Allow the new automations in Cloudflare (still nothing turns on)

Each new automation needs its Cloudflare variable to allow it **and** its switch on `/automation` to be on. Setting these variables only allows; every switch on the page stays off until the owner turns it on.

1. List the Worker's current variable and secret **names** (never values) with Wrangler under the owner's Cloudflare login. Record whether each name below already exists and the current value of `AI_APPLY_ROLLOUT` (that value is not secret).
2. Set these as Worker secrets (so the next code deploy keeps them), one at a time:
   - `AI_APPLY_TICKET_EVENTS_ENABLED=true`
   - `AI_APPLY_AGENTS_ENABLED=true`
   - `AE_LIVE_HANDOFF_ENABLED=true`
   - `AI_APPLY_ATS_PREPARATION_ENABLED=true`
   - `ACCOUNT_RECOVERY_ENABLED=true`
   - `ACCOUNT_RECOVERY_ORIGINS`, using the same origin format the recovery broker expects (read its code). Include only the supported ATS families. Never include LinkedIn or Indeed.
   - `AI_APPLY_PILOT_SOURCE=database`
3. Only if `AI_APPLY_ROLLOUT` is not already `pilot` or `all`, ask the owner before changing it. It affects the existing AI Apply queue.
4. Reload `/automation`. Each control should now show its Cloudflare ceiling as allowed, with the switch still off.

## R4. Lab PC (the testing chat, as lab operator)

1. After Claude merges the worker PRs into `main`, update the lab PC worker to `main`: build, then run the unit and browser tests.
2. For the 2–3 pilot candidates the owner names, enroll their **real** Brave profiles using the roster scripts. Install the tab-status and Credential Assist extensions into those profiles. Verify candidate UUID ↔ profile against the verified map.
3. Start the worker visibly (interactive scheduled task, session check), pointing at production TalentOS. Turn on only the worker flags the pilot needs (tab status, account recovery, form navigator in shadow).

## R5. Real-candidate pilot

Only after R1–R4 pass. The owner names the candidates in chat.

1. In `/automation` (owner or a manager), with a reason for each change:
   - add the pilot candidates under Pilot candidates, then turn on "Pilot candidates managed in TalentOS";
   - turn on ATS form preparation, AE live browser help, ticket timeline events, and the AI agent dispatcher (agents stay in shadow, so they run on real data with GLM 5.3 Flash but change nothing);
   - turn on the password-reset bot last, after the first clean ticket.
2. Route 3–5 real tickets for those candidates on Greenhouse, Lever, Ashby or Workday through the normal AI Apply Queue action. No LinkedIn, no Indeed.
3. The operator watches the lab PC:
   - AEs answer missing questions in `/automation` → Needs you;
   - CAPTCHAs park and are solved by a person;
   - every ticket stops at the blue "Ready for your Apply click" tab, and the owner clicks Apply.
4. Emergency: **Pause all AI Apply** on `/automation` stops new claims, dispatch, recovery and routing at once.
5. Daily report to the owner:
   - tickets, outcomes and time to Review;
   - human touches by type;
   - account signups, verifications and resets;
   - blockers;
   - agent shadow results compared with what the AEs did;
   - agent cost in the last 24 hours;
   - any error.
