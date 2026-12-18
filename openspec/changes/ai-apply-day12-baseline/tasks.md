# Tasks

## 1. Source provenance

- [x] 1.1 Record current HEAD, branch and fetched-source ancestry using `git rev-parse`, `git branch --show-current` and `git merge-base --is-ancestor` against the architecture plan baselines; verify results in the repository baseline report.
- [x] 1.2 Read current `package.json`, goal-check scripts and affected architecture/verification files; record concrete differences from the dated plan and verify the copied source snapshot hashes.

## 2. Repository baseline

- [x] 2.1 Confirm commands against current `package.json`, run `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run cf:verify`, `npm run cf:types:check` and `npm run build`; preserve fresh outputs and exit results in the baseline report.
- [ ] 2.2 Run the plan's automation, agent and service DB suites only on disposable local PostgreSQL; record each pass or explicit missing-prerequisite blocker without production DB access.
- [x] 2.3 Run `node scripts/check-ai-apply-agent-wiring.mjs` and identify the current missing-table/core-routing test; record observed callers and named test evidence in the baseline report.

## 3. Integration evidence

- [x] 3.1 Review the repository baseline report against every C0.1 gate; leave missing, failed or skipped required checks incomplete and record exact blockers for later chunks.
- [x] 3.2 Run `openspec.cmd validate ai-apply-day12-baseline --type change --strict` and review the combined guidance/evidence diff for product changes, secret exposure and silently resolved OD decisions.

## 4. Release-verification test follow-up
- [x] Preserve newer production contact-field work and explicitly retain both failed aggregate Windows observations.
- [x] Preserve all13nativeDOMfixture/assertion tuples while reporting meaningful individual cases under bounded lifecycle/case deadlines; verify19real/mocked checks,0fail/skip plus scoped lint/diff.
- [x] Record that full normal GitHubCI, exact-head publication/deployment and automation-off reread remain the parent release gate, not a green claim for the earlier failed runs.
