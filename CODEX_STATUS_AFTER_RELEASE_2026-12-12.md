# Status after the AI Apply release (2026-12-12): read before continuing

Paste the matching section into each Codex chat.

## What is already done (do not redo)

- **R1 is done.** Migrations 163–182 were applied to production. This ran through the GitHub deploy workflow, input `apply_ai_apply_release_schema`, run 49030134499. Before the run, all 13 tables were missing; after it, all were present. Do not run these migrations again. Do not look for `DATABASE_URL` in `.env.local` for this step.
- **The release is merged and deployed.** That is alsaki27/TalentOS#169 (merge `3ebe2b6`) on `neon-cloudflare-migration`. Production deploy run 49031255655 succeeded. alsaki27/TalentOS#164, #167 and #168 are included in it; #167 and #168 are closed.
- **R2/R3 smoke check, unauthenticated.** `/` and `/login` return 200. `/automation`, `/ae-assist` and `/ai-apply-queue` redirect to login. Every `/api/automation/*` route and both AI Apply cron routes return 401 without auth.
- **Worker repo.** `skarion-dev/talent-os-ai` main is at `353e74a` (PRs #6 and #8 merged).
- **Open on TalentOS:**
  - alsaki27/TalentOS#171 adds env ceilings in `wrangler.toml`, so every automation can be turned on from `/automation`. All DB switches stay **off**. The AE review-before-submit gate moved to its own flag, `AE_REVIEW_BEFORE_SUBMIT_ENABLED`.
  - alsaki27/TalentOS#172 adds the ticket journey page, the readiness checker and the entry-gate tests.

## Rules that still hold

- The TalentOS workflow is unchanged up to `ready_for_application`. AI Apply touches only tickets that pass the `READY` gate in `browserWorkerQueueService.ts`.
- Automation never clicks final Apply. LinkedIn and Indeed are excluded. CAPTCHA and SMS/authenticator MFA always go to a human.
- Never print or commit DB URLs, passwords, reset links or codes.
- A switch is on only when the env ceiling, the `/automation` DB switch and "not paused" all agree. Do not add a code path that skips this check.
- The AE review gate is env-only (`AE_REVIEW_BEFORE_SUBMIT_*`). No DB switch may turn it off.
- `gmailSyncService` rules: a receipt event is made only for applications in the AI Apply lane. Inbox triage commits even if the receipt event fails.

---

## For the BUILD / M3 chat

1. Rebase M3 onto `origin/neon-cloudflare-migration` (it now has the release). Keep M3 on its own branch.
2. Number new migrations from **183** up. 163–182 are taken and applied.
3. Open the M3 PR into `neon-cloudflare-migration` only when the Verifier's goal-check passes. Your PR must not touch `wrangler.toml` [vars]; #171 owns it.
4. For M4, run the HiringCafe resolver on a 200-URL sample (read-only). Report: resolved, to which ATS family, failed, and why. Write no DB rows except agent suggestions in shadow mode.
5. The five-attempt cap still applies, and so does BLOCKERS.md. Tests may not be weakened.

## For the TESTING / lab-operator chat (DESKTOP-P6QQ682)

1. Pull worker main `353e74a`. Rebuild AEFocusHelper. Reload the tab-status and Credential Assist extensions in every pilot Brave profile.
2. Confirm each pilot profile is enrolled, through the roster scripts, and that its heartbeat shows on `/automation` → Lab PCs.
3. Do **not** turn on any switch. The owner turns switches on from `/automation` after choosing 2–3 pilot candidates.
4. Once switches are on, run real tickets only, no synthetic tickets. For each ticket, record:
   - its tab colour at each stage;
   - whether it reached the Review page;
   - every answer-needed or browser-help event, with its reason;
   - the ticket journey link `/automation/tickets/<applicationId>`.
5. Stop at the Review page. The owner clicks Apply.
