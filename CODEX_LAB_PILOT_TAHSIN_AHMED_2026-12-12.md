# Lab PC pilot: Tahsin Mahi and Ahmed (2026-12-12)

This is for the TESTING / lab-operator Codex chat, working over SSH (`talentos-lab-pc`, DESKTOP-P6QQ682).

The owner chose two real pilot candidates: **Tahsin Mahi** and **Ahmed**.

## Hard rules

- **Never click final Submit or Apply.** Stop at the Review page every time. The owner clicks.
- **No LinkedIn. No Indeed.** Do not advertise either origin. Do not open either site in a pilot profile.
- CAPTCHA, SMS codes and authenticator codes always go to a human, through "browser help" (red tab).
- Never print passwords, keys, reset links or codes in chat, logs or files.
- Only TalentOS tickets in **Ready for AE Application** are in scope. Do not move any ticket's stage.

## Step 1: clean the PC (report before and after)

1. List every running Brave process with its profile directory. List every other user-facing app as well (`Get-Process | Where-Object MainWindowTitle`).
2. Close everything that is not needed. Keep only:
   - the TalentOS worker service or process;
   - AEFocusHelper (tray);
   - the Brave windows for the **Tahsin Mahi** and **Ahmed** profiles.

   Close Brave windows for every other candidate profile, stray tabs, other browsers, editors and terminals that Codex opened, and old test windows.
3. In each of the two pilot profiles, leave one blank or TalentOS-status tab only. Close every LinkedIn, Indeed, job board and Gmail tab.
4. Report the before and after lists as process name plus window title. Leave out anything sensitive in titles.

## Step 2: worker config, pilot scope only

Edit the worker's env file on the PC (the file the worker service loads):

- `TALENTOS_BROWSER_SUBMIT_ORIGINS`: remove every LinkedIn and Indeed origin. If nothing remains, leave it empty.
- `TALENTOS_ATS_PREPARATION_ORIGINS`: set exactly to
  `https://boards.greenhouse.io,https://job-boards.greenhouse.io,https://jobs.lever.co,https://jobs.ashbyhq.com`
- Advertised profiles: **only** Tahsin Mahi and Ahmed. Use the roster scripts; do not hand-edit IDs. The profile list must include no other candidate.

Then:

- Pull worker `main` at `353e74a` or later, if it is not already there, and rebuild.
- Reload the tab-status and Credential Assist extensions in both profiles.
- Restart the worker.
- Confirm the heartbeat on `/automation` → Lab PCs shows this PC with 2 profiles and no LinkedIn origin.

## Step 3: wait for the owner

Do **not** touch `/automation` switches. The owner will:

1. Add Tahsin Mahi and Ahmed under Controls → Pilot candidates (find by name).
2. Turn on, in this order:
   1. "Pilot candidates managed in TalentOS"
   2. Ticket events
   3. ATS preparation
   4. AE live help
   5. Agent dispatcher (shadow mode)
   6. Account recovery
3. Check that the readiness panel is all green, or that its gaps are understood.

## Step 4: the run (real tickets only)

For each ticket the worker claims, record the following. Write it to `LAB_PILOT_LOG_2026-12-12.md` on the PC, with no secrets.

- The application ID and the ticket journey link `/automation/tickets/<applicationId>`.
- The employer host and its portal family.
- Each tab colour in order, with a timestamp:
  - green: Working
  - blue: Ready for your Apply click
  - amber: Answer needed in TalentOS
  - red: Needs AE at browser
  - red: Parked, CAPTCHA
  - gray: Idle
- Every answer-needed question, plus where it was answered.
- Every browser-help event, with its reason.
- Account events: signup, sign-in, reset or verify by bot.
- Whether it reached the Review page, and the time.
- **Stop there.** Leave the tab blue and notify the owner.

If something fails, stop on that ticket and record the exact error text. Do not retry more than twice. Never bypass a gate.
