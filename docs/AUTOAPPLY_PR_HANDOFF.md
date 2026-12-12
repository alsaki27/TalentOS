# TalentOS auto-apply rebuild (draft review)

For the verified work and current open tasks, see [AI Apply work orders v3](AUTOAPPLY_WORK_ORDERS_V3.md).

## Source reuse

- The paired Windows worker adapts **MIT Formwright** exact ATS host detection, option matching, and Lever value checks. It also adapts the **MIT HarshadLambate Workday** non-submit step-navigation idea. Exact commits and licenses are in its `THIRD_PARTY_NOTICES.md` and `third_party/` directory.
- Eight other reviewed repositories informed design only; no GPL, noncommercial, or unlicensed code was imported. See `docs/AUTOAPPLY_REBUILD_REVIEW.md` and the ten-repository local research report.

## Behavior

- Route only approved A# tickets with pinned posting, approved tailored PDF and facts to preparation-only ATS policies. A worker can never obtain a final submission grant from these policies. LinkedIn on-site automation requires a separate platform-authorization flag.
- Project a verified Review into a staff handoff without marking the application AE Applied. Final Submit remains with the human. Reference-required roles are excluded from auto-apply; CAPTCHA and sign-in are human prerequisites.
- Add a read-only historical form-event audit with staff-only API. It reviews latest checked/selected values against candidate identity and existing facts, flags conflicts and sensitive questions, and does not auto-promote observations to approved facts.
- Bind employer account review to candidate, A# ticket, portal, observation, approved login identity and recent same-ticket image proof. Staff can check directly addressed signup/reset email metadata through a matching connected Gmail mailbox; the UI returns category/time only and never reads a body, code or link.
- Map a closed or stale manual challenge tab to an explicit fresh-ticket retry. The paired worker reuses a challenged tab only when the exact profile, ticket, posting and PDF still match.
- No production data, deployment, or live application was changed or submitted.

## Local verification

- `npm run typecheck` passed; `npm run lint` passed with existing warnings.
- Full `npm test` after merging the advanced base: **2,278 passed**, 154 skipped across 274 files.
- Disposable loopback PostgreSQL ATS routing and claim suite: 55/55; submission lifecycle: 24 passed, 2 skipped; account-review migration/identity/proof tests: 10 targeted cases. No production database write.
- Paired worker [draft PR #6](https://github.com/skarion-dev/talent-os-ai/pull/6): build passed; focused ATS/Paylocity/challenge tests 16/16; synthetic browser regression 150/150. Legacy final-action fixtures run only in isolated local browsers; the new runtime never calls them.

## Review and release order

1. Review this branch with the worker PR as one packet. This PR targets `codex/local-rebuild` to preserve unrelated original work.
2. Apply migrations 163–183 in numeric order and verify them on a disposable database before release. Migration 163 adds the employer account ledger; 170 adds parked handoffs; 171 adds versioned AE credentials; 172 adds the shared Credential Assist limiter; 173–176 add AI Apply agent configuration, ticket events, outbox, and dispatcher support; 177 adds recovery orchestration; 178 adds destination resolution; 179 binds candidate-question email threads; 180 adds source-event idempotency; 181 records per-match answer decisions; 182 adds the Automation Control Center dials in PR #169; and 183 adds the candidate-question send/reply loop.
3. Deploy the web application and worker with `AI_APPLY_TICKET_EVENTS_ENABLED=false` and `AI_APPLY_AGENTS_ENABLED=false`. After confirming migrations 163–183 and the timeline/outbox/settings/answer-match-decision/candidate-question tables are installed and healthy, enable ticket event recording. Enable the dispatcher (`AI_APPLY_AGENTS_ENABLED=true`) only after event recording is verified.
4. Keep final-action automation disabled. Verify the installed worker and web packet contract together, then pilot selected exact ATS origins in a registered candidate profile, stopping before Submit.
5. Greenhouse, Lever, and Ashby have synthetic preparation coverage. Workday is experimental. Paycom identifies its account gate; Paylocity only preflights the observed first step and holds without edits. Real tenant layouts, account completion, and receipts need supervised validation. LinkedIn's ordinary on-site third-party automation remains off without platform authorization.
