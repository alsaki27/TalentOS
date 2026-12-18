# TalentOS AI Auto Apply — Workflow Diagrams (2026-12-13)

Companion to `TalentOS AI Auto Apply - Architecture and Chunked Implementation Plan (2026-12-13).md` (same folder). Diagrams 1, 2, 3, 5 and 8, drawn, are in `TalentOS AI Auto Apply - Workflow Diagrams (2026-12-13).pdf` (5 pages).

**How to read them**
- Solid boxes = exists at the production heads (TalentOS `1ad52ad`, worker `0a92e89`).
- Dashed boxes or "PROPOSED" = not built yet; a plan chunk builds it.
- "design S-n" = from a design doc (plan §1 sources); not found in the code at these heads (grep).
- "OD-n" = waits on an owner decision (plan §6). "U" = unknown, to be checked first.
- Render the Mermaid blocks in GitHub, VS Code (Markdown preview with Mermaid) or any Mermaid viewer.

---

## 1. System parts and who calls whom

```mermaid
flowchart LR
  subgraph People
    AE["AE / recruiter"]
    CAND["Candidate"]
  end
  subgraph TOS["TalentOS — Cloudflare app + PostgreSQL"]
    DESK["AE pages: /ai-apply-queue · /ae-assist · /automation"]
    Q["AI Apply queue: READY gate · enrollment · routing · claims and leases"]
    SW["Switches + Pause all (seeded off)"]
    AG["AI agents: off / shadow / suggest / auto"]
    REC["Recovery broker (switch seeded off)"]
    DB[("PostgreSQL: tickets, queue jobs, credential ledger, handoff tickets, switches, agent runs")]
  end
  subgraph LAB["Lab PC (Windows)"]
    WK["Dedicated worker: one process per registry; one active attempt per PC"]
    BR["Brave: one profile per candidate"]
    HP["AE PC helper (tray app): starts and stops the worker, shows the live-help status"]
  end
  GM[("Shared mailbox (Gmail)")]
  LLM["LLM (agent model)"]

  WK -->|"polls for work every 5 s; TalentOS never connects into a PC"| Q
  WK --- BR
  AE -->|"works in"| DESK
  AE -.->|"remote viewer (tool: OD-5)"| HP
  HP -->|"starts and stops"| WK
  AG -->|"model calls; the navigator gets labels only, no values"| LLM
  GM -->|"recovery emails"| REC
  GM -->|"receipt emails (Gmail sync, ai_apply lane)"| Q
  CAND <-->|"candidate question loop"| AG
  Q --- DB
  SW --- Q
```

---

## 2. Ticket flow: Ready → AE Applied

```mermaid
flowchart LR
  classDef server fill:#dbeafe,stroke:#2563eb,color:#0f172a;
  classDef worker fill:#dcfce7,stroke:#16a34a,color:#0f172a;
  classDef human fill:#fef3c7,stroke:#d97706,color:#0f172a;
  classDef stop fill:#fee2e2,stroke:#dc2626,color:#0f172a;

  A0["1 · Recruiting team: normal flow until Ready (R1)"]:::human
  S1["2 · Stage ready_for_application ('Ready for AE Application')"]:::server
  S2{"3 · READY gate + pilot enrollment"}:::server
  N1["Not in AI Apply: normal manual flow"]:::human
  S3["4 · Routing creates the queue job (a manual_takeover ticket is not routed again)"]:::server
  W1["5 · A PC claims the job: lease 5 min; the candidate's own Brave profile"]:::worker
  W2["6 · Open the posting; detect the ATS (Workday stops; an unverified form stops)"]:::worker
  W3["7 · Employer account: sign in / sign up / reset / email code (recovery bot only when switched on: OD-6, OD-7)"]:::worker
  W4["8 · Fill from approved facts + answer bank; self-fix ladder (diagram 3)"]:::worker
  W5["9 · Review page reached: STOP before the final Apply (blue tab)"]:::worker
  A2["10 · AE clicks the final Apply in the live tab (remote viewer: OD-5)"]:::human
  A3["11 · AE Applied: verified receipt or manual stage change (which wins: OD-9)"]:::human
  X1["Every stop: one reason code + tab colour. AE sees it on the Needs attention tab of /ai-apply-queue (exists); also on /ae-assist? (OD-12)"]:::stop
  X5["Not automatable (form step after the ladder, phone/SMS): AE applies by hand ('AE handover' stage or lane: OD-1; phone route: OD-2)"]:::stop
  X4["Live help (when on). Sign-in, email check, MFA, human check: the PC keeps its lease and the tab, the AE fixes it there → Done, verify and resume → back to step 8. CAPTCHA: the tab is parked and the PC freed → Challenge done, resume ticket → queued again. Live help off → a normal stop."]:::stop
  X3["Answer needed: the PC is free at once; AE approves an answer newer than the stop → re-queued → back to step 5"]:::stop

  A0 --> S1 --> S2
  S2 -->|"passes"| S3
  S2 -->|"fails"| N1
  S3 --> W1 --> W2 --> W3 --> W4 --> W5 --> A2 --> A3
  W2 -.->|"unsupported or unverified form"| X5
  W3 -.->|"CAPTCHA, sign-in, MFA, email check"| X4
  W4 -.->|"question with no approved answer"| X3
  X3 -.-> W1
  X4 -.-> W4
  X1 ~~~ X5
```

Timeouts that exist today: no claim within 15 min → needs a person (`worker_pickup_timed_out`); lease expired → needs a person (`worker_lease_expired`); a CAPTCHA ticket can be parked at most 3 times or 48 h (`parked_gate_exhausted`).

---

## 3. Self-fix ladder (owner plan, Day 1–2; plan epic E3)

```mermaid
flowchart LR
  classDef worker fill:#dcfce7,stroke:#16a34a,color:#0f172a;
  classDef agent fill:#ede9fe,stroke:#7c3aed,color:#0f172a;
  classDef proposed fill:#faf5ff,stroke:#7c3aed,stroke-dasharray:5 4,color:#4c1d95;

  L1["Step 1 · Approved facts + global answer bank (exists, migration 169)"]:::worker
  L2["Step 2 · Navigator: the LLM proposes ≤ 12 page actions from a labels-only page model. Runs only on unsupported / unverified-form stops. Today: shadow proposal, 0 actions run. Running them: PROPOSED (C3.2)"]:::proposed
  L3["Step 3 · Answer help: stop missing_required_answers (the PC is freed) · matcher auto only at ≥ 0.92, never identity / eligibility / EEO / salary · drafter drafts only · AE approves → re-queued → restart from the claim (exists; live callers U)"]:::agent
  L4["Step 4 · Escalate: budget = N rounds / X minutes / confidence below c / same proposal twice (values: OD-3) → navigator_budget_exhausted (PROPOSED) → Needs AE attention with notes: steps tried, last page title, last stop reason, no values"]:::proposed
  OK["Next field or step"]:::worker

  L1 -->|"solved"| OK
  L1 -->|"not solved"| L2
  L2 -->|"page advanced"| OK
  L2 -->|"not solved"| L3
  L2 -->|"budget reached"| L4
  L3 -->|"still blocked"| L4
```

Worker guard for Step 2 (PROPOSED, chunk C3.2):

| Rule | Stop reason |
|---|---|
| The target label matches submit / apply / send / finish / complete / confirm | `navigator_action_refused` (PROPOSED) |
| A continue label is not next / continue / save and continue / review (your application) | `navigator_action_refused` (PROPOSED) |
| A fill names a fact that is not in the claim's approved facts | `navigator_action_refused` (PROPOSED) |
| The value read back differs from the value written | `navigator_readback_mismatch` (PROPOSED) |
| The page URL or the set of open tabs changes | `navigator_context_changed` (PROPOSED) |
| The page does not change after continue | `step_did_not_advance` (exists) |
| Never type free text, open a URL, or upload a file other than the approved resume | — |

Bounds that exist today: ≤ 12 actions per proposal; agent `max_attempts` 2 (a parse error is retried once); pilot ≤ 2 retries; lease 5 min; pickup timeout 15 min; hourly call cap per agent; promotion needs ≥ 3 days in shadow, and `auto` needs ≥ 95 % acceptance over ≥ 100 decisions plus owner approval.

---

## 4. A stop frees the PC; an approved answer restarts the run

```mermaid
sequenceDiagram
  autonumber
  participant W as Worker PC
  participant T as TalentOS
  participant A as AE
  participant C as Candidate
  W->>T: Poll for work (every 5 s)
  T-->>W: Job + approved facts (lease 5 min)
  W->>W: Fill · a required question has no approved answer
  W->>T: Stop: missing_required_answers + the question list
  Note over W,T: The PC can take the next job
  T->>A: The AE sees the question
  T->>C: Question (candidate question loop)
  C-->>T: Reply (parsed, then the AE reviews it)
  A->>T: Approve the answer (must be newer than the stop report)
  T->>T: resumeAnsweredAiRuns → job queued again
  W->>T: Next poll
  T-->>W: Same ticket · restart from the claim
  W->>W: Fill → stop at Review · blue tab
  A->>W: Click the final Apply in the live tab (remote viewer: OD-5)
  A->>T: Record AE Applied (receipt or manual: OD-9)
```

If the approval is older than the stop report, nothing resumes. Several held runs for one candidate resume in report order.

---

## 5. Live browser help: handoff tickets (code)

```mermaid
stateDiagram-v2
  [*] --> queued: the worker reports a gate (event detected)
  queued --> claimed: AE Claim and open live tab
  claimed --> focus_requested: open the tab (same click)
  focus_requested --> focused: the worker brings the tab to the front
  focused --> resume_requested: AE Done, verify and resume
  resume_requested --> resolved: the worker check passes
  resume_requested --> focused: still blocked (verification_failed)
  claimed --> queued: Release, or the AE claim lapses
  queued --> parked: CAPTCHA only, the worker parks the tab and frees the PC
  parked --> resumed: AE Challenge done, resume ticket
  resolved --> [*]
  resumed --> [*]
  note right of parked
    Ends without resolving, from any open or parked state:
    unresolved (Cannot resolve, Mark unresolved,
    Move to manual application, or the worker closed it)
    expired (past the deadline, the PC lease lapsed,
    or 3 parks or 48 h for a parked CAPTCHA)
  end note
```

- Code: migrations 165 and 170, `browserHandoffService.ts`, buttons on `/ae-assist` (`page.tsx:357-364`), worker `run-dedicated-worker.cjs:271-371`.
- Ticket reason = the worker's gate: `captcha_required`, `employer_sign_in_required`, `human_verification_required`, `email_verification_required`, `mfa_required`, `account_creation_required`, `password_reset_required`. With live help off, the gate is a normal stop with that reason.
- Needs `AE_LIVE_HANDOFF_ENABLED=true` and the `ae_live_handoff` switch (not paused) on the server, and `TALENTOS_AE_LIVE_HANDOFF_ENABLED=true` on the PC. While paused, every live-help call returns 404 and the expiry cron skips (EC-104, a conflict with the pause text).
- The worker's check before `resolved`: same origin as the job, not a login page, no CAPTCHA, no human-check heading, no sign-in / sign-up / reset form. The server checks the lease and the profile version.
- Two AEs claim the same ticket → one wins, the other gets 409. One open ticket per job; one interactive ticket per PC.
- An AE claim lasts 2 min and is renewed by a heartbeat; when it lapses, `claimed`, `focus_requested` and `focused` go back to `queued`. A live ticket's deadline is 20 min.
- Parked CAPTCHA: at most 3 parks; 3 parks or 48 h → `parked_gate_exhausted`; past the deadline → `parked_gate_expired` (deadline = the earlier of created + 48 h and now + 24 h). Resume is refused if a submit attempt exists.
- The handoff never changes the recruiting stage.
- Design only (S-4, not in the handoff code): states `human_in_control`, `verification_pending`, `worker_resuming`, `cancelled`, `browser_lost`, `reconciliation_required`; categories `login`, `unexpected_portal_state`; a cap on verify retries; freeze-and-reconcile after a lost heartbeat (EC-84); a claim on a busy PC waits; transfer at shift end (only Release exists, EC-87).

---

## 6. Email code and password reset through the shared mailbox

```mermaid
sequenceDiagram
  autonumber
  participant W as Worker PC
  participant T as TalentOS recovery broker
  participant G as Shared mailbox (Gmail)
  participant S as Link selector A11 (LLM)
  participant P as Employer portal
  Note over W: Recovery client only with TALENTOS_ACCOUNT_RECOVERY_ENABLED=true
  W->>T: Recovery request (password_reset or email_verification)
  T->>T: Gate checks (list below) · a failed check → a person
  P-->>G: The portal sends the email (reset link or code)
  T->>G: Find the email (code: DMARC and DKIM checks, exact sender allowlist, right recipient, within 30 min)
  G-->>T: The email
  alt reset link
    T->>S: More than one link → A11 picks one (https on the portal origin, not LinkedIn/Indeed, the raw URL never enters a prompt)
    S-->>T: auto + ok → use it · else ambiguous_link → a person
  else email code
    T->>T: Read the code · ambiguous → ambiguous_code → a person
  end
  T->>T: Re-check the switch, store encrypted, 10-min expiry, can be fetched once
  T-->>W: Link or code (switch checked again, a link must be https on the portal origin)
  W->>P: Open the link or type the code
  W->>T: Reset only: save the new password as pending before sending the portal form
  W->>P: Send the form, then sign in
  W->>T: Outcome (verified, rejected or needs_human)
  T->>T: verified → confirmed, rejected → invalid, needs_human → stays pending
  Note over T: Older than 30 min, or the secret lapsed → expired (ttl_expired), a pending password → invalid, account → blocked_human (a person)
```

Gate (code, all must pass): `ACCOUNT_RECOVERY_ENABLED=true` and the `account_recovery` switch effective for new work (Pause all stops new recoveries only) · origin in `ACCOUNT_RECOVERY_ORIGINS` and not LinkedIn/Indeed · encryption available · candidate active with an approved login email · ticket Ready, not applied, no submit attempt · no other open recovery and fewer than 2 in 24 h for this candidate + portal · shared mailbox active. Candidate consent: in the design only, not in code (OD-6). SMS and authenticator codes always go to a person through browser help (R4).

---

## 7. Switches, Pause all and the turn-on order

```mermaid
flowchart LR
  NW["New work for a feature"] --> E{"Env ceiling allows?"}
  E -->|"no"| OFF1["Off (turning the DB switch on returns HTTP 409 env_ceiling_off)"]
  E -->|"yes"| D{"DB switch on?"}
  D -->|"no"| OFF2["Off"]
  D -->|"yes"| P{"Pause all on?"}
  P -->|"yes"| PA["Paused (automation_paused): no new claims, outbox dispatch, recovery or routing; in-flight work finishes or parks"]
  P -->|"no"| ON["Effective: the work may start"]
```

```mermaid
flowchart LR
  O1["1 · Pilot candidates"] --> O2["2 · Ticket events"] --> O3["3 · ATS preparation"] --> O4["4 · AE live help"] --> O5["5 · Agent dispatcher"] --> O6["6 · Account recovery (last, after the first clean ticket)"]
```

- Missing `automation_controls` table → every switch reads off and not paused; core routing keeps working (P7). Cache: 30 s.
- Hard kill: set the env ceiling to `false` in `wrangler.toml` and merge.
- Writes: admin or manager only; reason of 3–300 characters; audited.
- Live help checks the switch and the pause on every call: while paused, an open live-help ticket gets 404 for the AE and the worker, and the expiry cron skips (EC-104, a conflict with "in-flight work finishes or parks").
- `AI_APPLY_ROLLOUT` is set in the Cloudflare dashboard; its value is unknown; `all` enrolls every candidate (OD-10). It must be `pilot` before the pilot.

---

## 8. Chunk dependency map (plan §9–§10)

```mermaid
flowchart LR
  classDef test fill:#dbeafe,stroke:#2563eb,color:#0f172a;
  classDef code fill:#faf5ff,stroke:#7c3aed,stroke-dasharray:5 4,color:#4c1d95;
  classDef ops fill:#fef3c7,stroke:#d97706,color:#0f172a;

  C01["C0.1 Baseline evidence"]:::test
  C02["C0.2 Entry gate proof"]:::test
  C03["C0.3 Switch + enrollment audit · OD-10"]:::ops
  C04["C0.4 Stop-reason map"]:::test
  C11["C1.1 Supply re-count · OD-13"]:::ops
  C12["C1.2 Lab PC access · OD-5"]:::ops
  C13["C1.3 Profiles + registry · OD-4 (scale)"]:::ops
  C14["C1.4 Worker config per PC"]:::ops
  C21["C2.1 Question loop"]:::test
  C22["C2.2 Stop, duplicates, live-help safety"]:::test
  C31["C3.1 Ladder contract"]:::code
  C32["C3.2 Navigator executor · OD-3"]:::code
  C33["C3.3 Record navigator outcomes"]:::code
  C34["C3.4 Budget + escalation · OD-3"]:::code
  C35["C3.5 Matcher + drafter"]:::test
  C36["C3.6 Shadow evaluation · OD-3 (+ C8.2 running)"]:::ops
  C41["C4.1 Credential reuse"]:::test
  C42["C4.2 Failed credentials → AE"]:::test
  C43["C4.3 Portal coverage · OD-8"]:::ops
  C51["C5.1 Consent gate · OD-6"]:::code
  C52["C5.2 Recovery safety tests"]:::test
  C53["C5.3 Enable recovery · OD-6, OD-7 (+ first clean pilot ticket)"]:::ops
  C61["C6.1 AE handover · OD-1, OD-12"]:::code
  C62["C6.2 Phone/SMS route · OD-2"]:::code
  C63["C6.3 Worker stop → AE · OD-1"]:::code
  C64["C6.4 Notices + AE notes · OD-12"]:::test
  C71["C7.1 AE Applied rules · OD-9"]:::test
  C72["C7.2 AE instructions card · OD-5"]:::code
  C73["C7.3 Tab colours"]:::code
  C81["C8.1 M5 deploy gate"]:::ops
  C82["C8.2 M6 pilot · OD-5, OD-10, OD-13"]:::ops
  C83["C8.3 M7 scale 3 labs × 5 · OD-4"]:::ops

  C01 --> C02 & C03 & C04 & C21 & C22 & C35 & C41 & C51 & C52 & C71
  C04 --> C31 --> C32 --> C33 --> C34
  C33 --> C36
  C04 --> C73
  C04 --> C61
  C22 --> C61
  C61 --> C62 & C63 & C64
  C41 --> C42 --> C43
  C51 --> C53
  C52 --> C53
  C12 --> C13 --> C14
  C13 --> C72
  C11 --> C82
  C14 --> C82
  C03 --> C82
  C81 --> C82 --> C83
```

C8.1 starts after every code chunk in scope. C3.6 also needs C8.2 running; C5.3 also needs the first clean pilot ticket in C8.2.

Critical path to a pilot: lab PC host key (owner at the console) → profiles and worker config → `AI_APPLY_ROLLOUT=pilot` → ready tickets in a supported family (0 at the W8 snapshot) → M6 pilot. M6 gate: 10 consecutive tickets reach Review or a correct named blocker; 0 wrong-candidate actions; 0 automated submits; 0 secret leaks.
