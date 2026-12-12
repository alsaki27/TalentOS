# TalentOS AI Apply: master plan with multi-agent loop (M3 → M7)

For Codex. This file is the plan from now until AI Apply runs at scale. It replaces nothing: `CODEX_GOAL_M3_2026-12-12.md` is milestone M3 below, and every earlier safety rule still applies (handover section 0, `CODEX_GOAL_M1_M2_2026-12-12.md` sections 2, 5 and 7).

Work milestone by milestone. Each milestone has a goal check, a team layout, and a gate. Do not start the next milestone until the current gate passes. Two gates (M5, M6) need the owner's explicit approval; stop there with a readiness packet.

---

## Part A. How the team works (applies to every milestone)

### A1. Four agents, fixed roles

| Role | Owns | May not |
|---|---|---|
| **Lead** (integrator) | The milestone plan, `docs/ai-apply-agents/QUEUE.md`, merges, pushes, PROGRESS.md, BLOCKERS.md, the final report | Mark anything done without the Verifier's sign-off |
| **Verifier** (independent) | `scripts/goal-check*.sh`, fixture-quality rules, `m2-check.ps1`, evidence audits, CI log reading | Write product code or fixtures that its own checks grade |
| **Builder S** (server) | TalentOS server code, migrations, agents, fixtures for server agents | Edit goal-check scripts or quality rules |
| **Builder W** (worker and lab) | Worker repo, lab PC scripts, simulator, Brave profiles, the local stack | Edit goal-check scripts or quality rules |

The split exists because the last report's fixtures were numbered copies of one example and still passed. The agent that grades must not be the agent that is graded.

### A2. The cycle

Repeat until the milestone's goal check passes:

```
1. PLAN    Lead writes or updates QUEUE.md: each failing check or work item → one task with owner, check ID, status.
2. CHECK   Verifier writes or extends the checks for the tasks first (they must fail now, for the right reason).
3. BUILD   Builders take tasks they own; each task ends with its focused check passing locally.
4. VERIFY  Verifier runs the full goal check from a clean checkout of the integrated branch and audits evidence (A4).
5. MERGE   Lead integrates, pushes. CI is the external judge; a CI failure becomes a task.
6. RECORD  Lead updates PROGRESS.md "Current status" (one table: item, state, evidence link, verified commit).
```

Keep cycles short (aim for 60–90 minutes) and push at the end of each, so CI runs often.

### A3. Loop rules

- A task is done only when its check passes **and** the Verifier signs it in PROGRESS.md (`Verified by Verifier at <sha>`).
- Never weaken, delete or skip a check or test. If a check is wrong, the Verifier fixes it in a separate commit with the reason.
- Attempt cap: 5 failed fix attempts on one task → BLOCKERS.md (task, error, attempts, hypothesis, exact owner decision needed), then continue with other tasks.
- Never claim "no database available": start a disposable loopback PostgreSQL. Never claim a scenario ran unless its evidence file exists.
- One final report per milestone, after the gate, in the format of M1/M2 section 7. State plainly what is not done.

### A4. Evidence audit (Verifier, every cycle)

- Re-run every check from a clean clone; compare pass counts to what Builders reported.
- Fixtures: read 10 random cases per agent; reject sets that are templated, numbered copies, or lack the required categories.
- Lab evidence: every scenario claim needs a log or database extract in `docs/ai-apply-agents/goal-runs/<sha>/`, with the commit SHA it ran on.
- CI: read the job log for the final head, not just the status.

---

## Part B. Milestones

### M3. Real evidence and the full local stack (in progress)

Scope: everything in `CODEX_GOAL_M3_2026-12-12.md` (X1 real golden sets with T15, X2 full local stack S1–S21 with `m2-check.ps1` and T16, X3 candidate question loop, X4 honest status) **plus W8, now authorized** (section C).

Team split: Builder S → X1 server agents' fixtures, X3, W8 query; Builder W → X2 lab stack, simulator, seed, `m2-check.ps1`; Verifier → T15, T16, fixture audit; Lead → X4, integration.

Gate: T1–T16 and K1–K6 pass on the pushed heads, both CIs green, Verifier sign-off on every item, W8 counts recorded.

### M4. Portal coverage where the volume is

Purpose: the worker only fills Greenhouse, Lever and Ashby reliably. Account-heavy portals (Workday, iCIMS, Paycom, UKG) are where resets and signups matter. W8 decides the order.

Scope:
1. Rank ATS families by 90-day ticket volume (W8) minus families already supported. Take the **top two** unsupported families (if Workday is in the top two, finishing it counts as one).
2. For each family:
   - collect **redacted** page structures (labels, control types, step flow; no candidate values) from 3–5 real postings, by a plain HTTP fetch where possible and, only where a page needs a browser, in a disposable Brave profile with no candidate data and no account creation;
   - build simulator fixtures from them (signup, sign-in, verification, reset, every application step, Review with a Submit decoy);
   - implement or finish the adapter, account flow (orchestrator, reset bot, email codes) and navigator plan memory for it;
   - golden-set cases for the navigator on that family (at least 15).
3. Add each family's scenarios to the local stack run (S1-style happy path, signup, reset, verification code, missing answer, CAPTCHA park).

Team split: Builder S → server-side portal knowledge, forwarded-mail sender→portal mapping for the new families, recovery senders; Builder W → adapters, simulator fixtures, lab scenarios; Verifier → new checks (T17: per-family simulator scenarios pass; K7: adapter contract tests including submit decoys never clicked); Lead → integration.

Gate: T1–T17, K1–K7 pass; both new families reach Review in the local stack with account flows; zero submit requests; Verifier sign-off.

### M5. Production readiness (owner gate at the end)

Scope:
1. **Migration rehearsal**: restore a production **schema-only** dump into a disposable database, apply 163 → latest, run twice (no-op), time it, write the exact order and rollback notes.
2. **Flag matrix**: every flag, default, owner, and the order to turn them on (schema verified → web deployed with all AI Apply flags off → worker installed → events on → dispatcher on → agents shadow → pilot enrollment). Include each flag's kill-switch effect.
3. **Capacity and cost**: estimate OpenCode pool load from shadow agents at current ticket volume (W8 numbers) and set per-agent hourly caps so the resume pipeline is never starved; estimated cost per 100 tickets from `pricing.ts`.
4. **Monitoring**: ops supervisor alerts wired; a dashboard query set for the funnel, outbox failures, agent run outcomes, recovery outcomes.
5. **Security review**: credential vault (encryption, write-only paths, audit), recovery links (single use, TTL, lease binding), extension keys, forwarded-mail rule, secret scans over a full lab run, LinkedIn/Indeed hard blocks, final-Apply invariant.
6. **Runbooks**: deploy, rollback, AE desk guide, lab PC setup (remote access method, profile enrollment, extension install), incident handling (worker crash, stuck parked tickets, recovery failures).

Gate (**owner approval required**): stop and post a readiness packet: rehearsal log, flag matrix, capacity and cost numbers, security review findings and fixes, runbooks, and the exact deploy commands. Do not deploy, migrate production, or enable any flag until the owner writes "approved: M5 deploy".

### M6. Supervised live pilot (owner gate at the start)

Starts only after the owner writes "approved: M6 pilot" with the named candidates and PC.

Scope:
1. Deploy per the M5 runbook. Agents in shadow. Pilot enrollment: one lab PC, 2–3 named candidates, supported families only, no LinkedIn or Indeed.
2. Run real tickets visibly on the lab PC. Every ticket stops at Review. The owner clicks Apply.
3. Daily pilot report: tickets, outcomes, human touches by type and minutes, account flows (signups, verifications, resets), blockers, agent shadow results vs. what humans did, errors.
4. **Live evaluation** of GLM 5.3 Flash agents on real pilot inputs with `benchmarkMode` (owner-approved): per-agent accuracy against the human decisions recorded in the pilot.
5. Propose mode promotions (shadow → suggest) per agent with the evidence; the owner approves each.

Gate: 10 consecutive pilot tickets reach Review or a correct named blocker with zero wrong-candidate actions, zero submit actions, zero secret leaks; the owner approves continuing.

### M7. Scale

Scope (each item its own cycle with checks):
1. More PCs and candidates using the M5 runbooks; per-PC concurrency: several background attempts plus one interactive handoff, with a configurable cap.
2. Agents promoted to `suggest`, then `auto` only where acceptance ≥ 95 % over ≥ 100 decisions and the owner approves.
3. Phase-2 agents from `CODEX_AGENT_SYSTEM_V2_2026-12-12.md`: question forecaster, candidate questionnaire, portal knowledge base, Apply board, confirmation observer, global answer curator, quality auditor, metrics page.
4. Remaining adapters by volume.

Gate per item: its checks pass, metrics show improvement (human touches per 100 tickets down, time to Review down), no safety regressions.

---

## Part C. W8 query (authorized by the owner, run once in M3)

The owner authorized **one bounded, read-only aggregate query** on production to count tickets by ATS family. Rules:

- Use the database URL already stored in the owner's local `.env.local` on the owner's machine. Never print it, commit it, or copy it elsewhere.
- First confirm column names read-only via `information_schema.columns` for `applications` and `jobs` (the apply URL may be `apply_url`, with `source_url` and a job URL column as fallbacks).
- Run inside a read-only transaction with a timeout:

```sql
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '60s';
WITH recent AS (
  SELECT a.job_id, COALESCE(a.application_stage, a.ae_stage) AS stage
  FROM applications a
  WHERE a.created_at >= now() - interval '90 days'
), hosts AS (
  SELECT r.stage,
         lower(substring(COALESCE(NULLIF(j.apply_url, ''), NULLIF(j.source_url, ''), j.url) from '^https?://([^/:?#]+)')) AS host
  FROM recent r JOIN jobs j ON j.id = r.job_id
), families AS (
  SELECT stage, host, CASE
    WHEN host ~ '(^|\.)myworkdayjobs\.com$|(^|\.)myworkday(site)?\.com$' THEN 'workday'
    WHEN host ~ '(^|\.)icims\.com$' THEN 'icims'
    WHEN host ~ '(^|\.)greenhouse\.io$' THEN 'greenhouse'
    WHEN host ~ '(^|\.)lever\.co$' THEN 'lever'
    WHEN host ~ '(^|\.)ashbyhq\.com$' THEN 'ashby'
    WHEN host ~ 'paycom' THEN 'paycom'
    WHEN host ~ 'paylocity' THEN 'paylocity'
    WHEN host ~ 'ultipro|ukg' THEN 'ukg'
    WHEN host ~ 'taleo|oracle(cloud)?' THEN 'oracle_taleo'
    WHEN host ~ 'successfactors|sapsf' THEN 'successfactors'
    WHEN host ~ 'smartrecruiters' THEN 'smartrecruiters'
    WHEN host ~ 'jobvite' THEN 'jobvite'
    WHEN host ~ 'bamboohr' THEN 'bamboohr'
    WHEN host ~ 'linkedin\.com$' THEN 'linkedin'
    WHEN host ~ 'indeed\.' THEN 'indeed'
    WHEN host ~ 'hiring\.cafe|jobleads' THEN 'aggregator'
    WHEN host IS NULL THEN 'no_url'
    ELSE 'other' END AS family
  FROM hosts
)
SELECT family,
       count(*) AS tickets,
       count(*) FILTER (WHERE stage = 'ready_for_application') AS ready_now
FROM families GROUP BY family ORDER BY tickets DESC;
COMMIT;
```

- Also run the same CTEs with `SELECT host, count(*) ... WHERE family = 'other' GROUP BY host ORDER BY 2 DESC LIMIT 30` to classify the largest unknown hosts. Hosts are employer domains, not candidate data.
- Adjust the column names to the real schema if they differ; keep it read-only and aggregate-only. No candidate identifiers, names, emails, or job titles in the output.
- Record the result tables in PROGRESS.md under W8 with the timestamp, and use them to pick M4's two families.

---

## Part D. Report format per milestone

1. Gate result and goal-check outputs (both repos), with head SHAs and CI links.
2. QUEUE.md final state: every task, owner, status, evidence.
3. Verifier's audit notes (fixture samples reviewed, evidence files checked, discrepancies found and fixed).
4. BLOCKERS.md with the exact owner decisions needed.
5. The standing confirmations: no production writes (except the authorized W8 read), no live model calls unless approved, no submit or apply anywhere, no secrets in logs or commits, lab browsers only in the interactive session.
