> **Historical record.** For how things are now, see [the current state page](../CURRENT_STATE.md).

# M3 work queue

| ID | Task | Owner | Check | State |
|---|---|---|---|---|
| X1 | Rewrite 12 agent golden sets with realistic categories, negative cases, and wrong variants | Server builder | T15 + offline evaluator + 10-case verifier audit per agent | Verified: 585 fixtures; independent T15 sign-off |
| X2 | Build local schema-backed stack, synthetic seed, portal simulator, visible Brave profiles, and S1–S21 evidence | Lab/worker builder | T16 + `m2-check.ps1` + K1–K6 | In progress; visible lab run not started; 3 Brave-only checks remain |
| X3 | Complete candidate-question send, AE thread binding, parsed-answer learning, exactly-once requeue | Server builder | Focused API/service/UI tests; S3/S4-style loop | Server implementation and loopback DB tests pass; full local stack is pending |
| X4 | Replace contradictory progress report with current status and preserve history | Lead | Verifier audit and evidence links | In progress; status and W8 evidence updated |
| W8 | Retain the 90-day aggregate and resolve HiringCafe destination mix | Lead | No second production aggregate; sample 200 links with deterministic resolver | Sample done: 200/200 unresolved; family mix unknown; one-row aggregate discrepancy remains |
| T15 | Independent fixture-quality and per-category evaluator check | Verifier | Fails baseline first; enforce counts/categories/distinctness/negative ratio/targets | Verified; gates and seeded review passed |
| T16 | Require current-head S1–S21 evidence with PASS/SKIP rules | Verifier | Fails baseline first; full-head evidence path | In progress; full lab evidence not generated |
| K6 | Worker CI gate | Verifier | GitHub check-runs for the exact pushed worker HEAD; at least one run and every run completed successfully | Passed on draft PR #9 head `4ee76672`; CI evidence remains separate from the still-pending visible lab checks |
| Gate | Full T1–T16, K1–K6, both CI runs, verifier sign-off, honest report | Lead + Verifier | Final M3 goal gate | Not started |
