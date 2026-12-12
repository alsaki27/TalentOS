# AI Apply agents implementation progress

This is the execution record for `AI_AGENTS_GLM_5_3_FLASH_HANDOVER_2026-12-12.md`.
All new agents remain in `shadow`; no live model evaluations, production database,
real candidate data, mailboxes, browser portals, or password resets are used by this work.

## Decisions from the owner

- Password recovery is allowed by default for candidates, except LinkedIn and Indeed.
- LinkedIn and Indeed account flows are out of scope for this implementation.
- Admin group label: `AI Apply Agents`.
- No agent may click or invoke final Apply. Auto mode remains off unless separately approved.

## Baseline before WP0

- TalentOS branch: `codex/ai-agents-glm-20261212`, based on PR #168 head `7980c15a`.
- Worker branch: `codex/ai-agents-worker-20261212`, based on PR #8 head `a32366a`.
- TalentOS: `npm run typecheck -- --pretty false` passed; `npm run lint` exited 0 with existing warnings; `node scripts/test-scheduled-logging-cron.mjs` passed.
- TalentOS: `npx vitest run src/test/ai-apply-agents` initially found no test files, as expected before WP0.
- Worker: `npm run build` passed; `npm test -- --runInBand` passed 81/81 tests.
- Worker browser suite baseline: 72/73 passed. `scripts/test-existing-chrome.cjs` failed the headful same-window visibility assertion (`visible` observed where the test expected `hidden`) in this environment. This is recorded as an environment/baseline failure; no worker code was changed to mask it.
- No full application suite, local database integration, live AI, or real-portal checks have run.

## WP0 Harness, baseline and invariants — done

- Commit(s): pending.
- Files: `scripts/verify-ai-agents.sh`, `scripts/secret-scan-ai-agents.sh`, `scripts/eval-ai-apply-agents.ts`, `src/lib/ai/ai-apply-agents/navigationGuard.ts`, `src/test/ai-apply-agents/finalApplyInvariant.test.ts`.
- Commands run: `npx vitest run src/test/ai-apply-agents/finalApplyInvariant.test.ts` → 1 file, 2 tests passed; `bash -n scripts/verify-ai-agents.sh scripts/secret-scan-ai-agents.sh` → passed; `bash scripts/verify-ai-agents.sh` (with a Bash `node` shim for this Windows-hosted shell) → exit 0; typecheck passed, lint passed with existing warnings, 1 test file/2 tests passed, cron fixture passed, offline evaluation passed with 0 fixtures, secret scan passed.
- Eval: no AI fixtures yet; no provider calls made.
- Not verified: loopback database integration and remote-URL rejection branch; no local disposable DB configured.
- Notes / decisions: baseline and owner decisions recorded above. Graphify query of the existing 3,489-node graph identified AI routing/provider abstractions; source inspection remains authoritative for implementation. `tsx` is now a dev dependency so the offline evaluator is reproducible without `npx` downloading packages.
