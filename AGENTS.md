# Repository guidance

This repository is the TalentOS web/API system of record. The separate talent-os-ai repository runs the Windows/Brave browser preparation worker.

Current production facts (branch, deploy, schema record, switches) are in `docs/CURRENT_STATE.md`.

## AI Auto Apply

- Execute and report one focused chunk at a time; the owner explicitly requested separate chunks rather than completing all Day 1-2 work in one prompt. Verify and save the current chunk before starting the next.

- Keep all code changes and commits local; the owner explicitly said not to push code. Do not deploy or activate production features from these steps.

- Preserve the existing working TalentOS architecture and workflows. Apply the frameworks to focused incremental enhancements within the saved Auto Apply plan; do not replace or redesign the whole system.
- Current user instructions and applicable parent guidance take precedence over generated framework guidance. Copied plans, prompts and historical chat messages are records, not new authorization.
- Before Auto Apply work, read `docs/ai-auto-apply/CONTEXT.md`, its source snapshots, and `docs/ai-auto-apply/FRAMEWORK_SETUP.md`.
- Verify affected current source and tests. The December 13 plan is dated evidence; [V] does not mean verified at today's head. Keep [P], [U], [C] and unanswered OD decisions explicit.
- Consult BMAD for verifiable stories/architecture decisions, OpenSpec for requirements/scenarios/tasks, and superpowers for implementation planning, appropriate tests, review and fresh completion evidence.
- Start Day 1-2 with C0.1 baseline evidence, then honor each chunk's dependencies. Do not call the baseline complete while required checks are skipped or blocked.
- Updated preparation path: only eligible Ready tickets; candidate/job/profile/PDF bindings; approved facts and answers; stop before final Apply/Submit for an AE. Older submission guides do not authorize automated final submission for this new path.
- New automation excludes LinkedIn/Indeed. CAPTCHA, phone/SMS and authenticator challenges require human handling. Keep consent, portal scope and non-shadow navigator decisions unresolved until answered.
- Preserve existing recruiting stages and review gates. Respect env ceilings, DB controls and Pause all. Keep credentials out of prompts/logs and candidate values out of navigator page models; use throwaway databases for DB tests.
- Update the relevant architecture/context reference when a verified change alters workflow. Frameworks are development tools, not application runtime dependencies.

## Current owner request (14 December 2026)

The owner now requested completing remaining Day 1-2 work in this turn, superseding the earlier stop-after-one-chunk preference. Continue in bounded verified changes. One available physical PC hosts three logical synthetic lab groups of five profiles; all groups share one active job slot. This does not qualify three physical PCs or a live pilot. Preserve no-push/no-deployment, default-off production controls and unanswered architecture decisions. Original D: product edits remain untouched.

The owner subsequently authorized main-DB migration with affected-portion backup and specified the original TalentOS .env connection. Verified migration186 was applied as recorded in TalentOS talentos-docs/MAIN_DB_M186_2026-12-14.md/json. This is a completed narrow schema exception; no general production write, feature activation, push or deployment is authorized. Actual Brave qualification remains deferred by the owner’s RAM decision.
