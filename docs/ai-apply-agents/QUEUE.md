# M3 work queue

| ID | Task | Owner | Check | State |
|---|---|---|---|---|
| X1 | Rewrite 12 agent golden sets with realistic categories, negative cases, and wrong variants | Server builder | T15 + offline evaluator + 10-case verifier audit per agent | In progress |
| X2 | Build local schema-backed stack, synthetic seed, portal simulator, visible Brave profiles, and S1–S21 evidence | Lab/worker builder | T16 + `m2-check.ps1` + K1–K6 | In progress; lab run not started |
| X3 | Complete candidate-question send, AE thread binding, parsed-answer learning, exactly-once requeue | Server builder | Focused API/service/UI tests; S3/S4-style loop | In progress |
| X4 | Replace contradictory progress report with current status and preserve history | Lead | Verifier audit and evidence links | In progress |
| W8 | Execute the authorized 90-day read-only ATS-family aggregate | Lead | Schema checked, read-only transaction, bounded output | Query complete; audit pending |
| T15 | Independent fixture-quality and per-category evaluator check | Verifier | Fails baseline first; enforce counts/categories/distinctness/negative ratio/targets | In progress |
| T16 | Require current-head S1–S21 evidence with PASS/SKIP rules | Verifier | Fails baseline first; full-head evidence path | In progress |
| K6 | Worker local-lab/simulator safety gate | Verifier | Loopback-only simulator, zero submit, visible-run evidence | In progress |
| Gate | Full T1–T16, K1–K6, both CI runs, verifier sign-off, honest report | Lead + Verifier | Final M3 goal gate | Not started |