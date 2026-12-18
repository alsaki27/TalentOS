# Day 1-2 team test runbook — 14 December 2026

Use this guide with the release owner. Times and evidence use Asia/Dhaka.
Worker ZIP: `TalentOS-AI-Worker-Lab-Setup-2026-12-14-Credential-Fix.zip` (provided with this guide; verify its manifest/checksum).
This guide gives instructions; it does not claim a deployment or a live test occurred.
Earlier instructions prohibit pushing code; no push/deployment is implied by this document.

**1. Confirm the release before touching the main site**

- [ ] Release owner records the exact deployed TalentOS commit and worker ZIP commit/checksum.
- [ ] Credential compatibility regression is fixed and its old/new-worker transport tests pass.
- [ ] A code deployment is separately authorized and completed through the normal release process.
- [ ] Database migration 186 already has a recorded main-DB receipt and scoped backup; do not rerun a broad schema installer for this test.
- [ ] Record the current controls, environment ceilings and previous deploy version for rollback. Never paste secret values into notes.
- [ ] Owner chooses one real candidate, one eligible Ready ATS application, the assigned lab PC, and the exact approved portal origin. Do not guess these.

The last read-only supply count found zero structurally Ready tickets among the six supported ATS families. That is dated evidence, not today's count. If no eligible approved ticket exists, record **BLOCKED: no pilot ticket**; do not alter a candidate's stage or create a fake production ticket to force a test.
The local credential fix does not establish browser, three-PC or pilot readiness. No zero-impact promise is made for production changes.

**2. Install the worker without starting it**

Use a separate new installation folder on each Windows PC. Keep the previous worker folder.
Required: PowerShell 5.1+, installed Brave, Node.js 22+ (24 recommended by the current worker), and internet for npm dependencies.
Extract the ZIP, open PowerShell in the folder containing `package.json`, then run:

```powershell
node --version
npm.cmd ci
if ($LASTEXITCODE -ne 0) { throw 'Dependency install failed' }
npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
node --test .\scripts\test-worker-runtime-preflight.cjs
if ($LASTEXITCODE -ne 0) { throw 'Runtime checks failed' }
node --test .\scripts\test-credential-transport-compat.cjs
if ($LASTEXITCODE -ne 0) { throw 'Credential compatibility checks failed' }
```

Expected: build succeeds, eight runtime checks pass, and eight old/current credential transport checks pass. The latter are offline synthetic checks, not live login or ATS qualification. These commands do not start polling or open Brave. The ZIP supplies no worker key, browser data or real candidate registry. Do not use `--omit=dev` before building. The source bundle includes only its documented commands, not every repository developer tool.

**3. Bind five candidates to this PC**

Use one worker registration/key, one registry and one running worker per physical PC. Three PCs may each have one job slot; three registries on one PC are not three physical slots. The launcher's mutex is per registry, so do not run extra workers with other registries.
An admin/manager can use `/application-queue` → **LinkedIn worker setup** → **Register worker** to register a PC. This is the existing registration UI; it does not authorize LinkedIn automation in this pilot. Each PC needs its own key. Do not share DPAPI key files across PCs.

For each candidate, manually verify the right Brave profile and portal identity. Copy **Profile Path** and **Executable Path** from `brave://version`. Use the TalentOS candidate UUID, not the displayed C# number.

```powershell
$registry = '.\var\brave-lab.json'
$brave = Read-Host 'Exact Brave Executable Path on this PC'
$candidate = Read-Host 'Exact TalentOS candidate UUID'
$profile = Read-Host 'Exact Profile Path from this candidate brave://version'
.\scripts\add-candidate-profile.ps1 -CandidateId $candidate -ChromeProfilePath $profile -BraveExecutablePath $brave -ExistingChrome -RegistryPath $registry -Check
```

Review the result, then repeat the same command without `-Check` to save a NEW binding. Repeat for all five candidates in this registry. Saving writes local configuration and profile-local extension files. Preserve the profile version for an existing mapping; do not use `-Replace` casually or recreate mappings from another PC.

```powershell
.\scripts\check-brave-lab.ps1 -RegistryPath $registry
.\scripts\run-dedicated-worker.ps1 -SaveKey
```

Expected: metadata validation succeeds; the private key prompt stores a key encrypted for this Windows account/PC. Neither command starts jobs. Do not publish the key or `var` folder.
Do not add `-VerifyWindows` yet: it opens/closes Brave and is a separate browser qualification. The owner previously deferred actual browser testing after low-memory blocks. This written guide does not claim that qualification passed or run it automatically.

**4. Smoke-test the website with automation off**

Sign in to `https://talent.skarion.com` with the team's normal authorized account.

- [ ] Open Candidates, a permitted candidate profile, `/application-queue` and an application detail page; verify normal navigation/data access.
- [ ] Using an approved test record/PDF, follow the existing resume-upload flow; confirm the intended PDF opens and stays bound to the correct record. Do not overwrite another candidate's resume. No new upload fix is claimed: the earlier failure did not reproduce in scoped rechecks.
- [ ] Open `/automation` → **Automation Control Center**. Inspect **Overview**, **Controls**, **Lab PCs**, **Needs you** and **Activity** for load errors.
- [ ] In **Controls**, confirm the intended initial feature settings/effective states are off. The **Environment ceiling** and database **Setting** must both allow a feature before it is effective.
- [ ] An authorized admin/manager uses **Pause all AI Apply** → enter the reason → **Confirm pause**. Expect **Status: Paused**. Do not turn every control on to clear readiness warnings.

Read **Pilot readiness** as a diagnostic. Some checks expect broader future automation; a red/unknown item is not permission to enable unrelated features. Record missing prerequisites for the release owner.

**5. Release owner enables only the approved single-ticket pilot**

Pause existing automation before changing rollout configuration and inspect existing queued work/enrollments. `-Once` claims one eligible request, not a requested ticket by ID; it is not isolation by itself. Verify that the selected ticket is the only eligible queued request in the worker's effective scope before starting. Release owner confirms the required deployed configuration and selected ticket; the tester must not invent environment values:

| Boundary | Verify for this pilot |
|---|---|
| Queue | `BROWSER_WORKER_QUEUE_ENABLED=true`, `AI_APPLY_QUEUE_ENABLED=true` and `AI_APPLY_ROLLOUT=pilot`, with the required database controls approved for this single-ticket test. Never select rollout `all` for qualification. |
| Exact pilot scope | Release owner sets `AI_APPLY_PILOT_CANDIDATE_IDS` to the selected candidate UUID and `AI_APPLY_PILOT_APPLICATION_IDS` to the selected application UUID. These environment lists use comma-separated UUIDs; do not omit the application list. Keep **Pilot candidates managed in TalentOS** off for this environment-scoped test: database pilot candidates are additive and candidate-wide, not a restriction of that one-application list. |
| ATS | `AI_APPLY_ATS_PREPARATION_ENABLED` and the **ATS form preparation** database dial permit the approved portal. `AI_APPLY_ATS_PREPARATION_SITES` contains its exact `{ "origin": "…", "portal": "…" }` configuration. |
| Worker | `TALENTOS_ATS_PREPARATION_ONLY=true`; `TALENTOS_ATS_PREPARATION_ORIGINS` is a JSON-array string of exact approved/server-configured HTTPS origins. |
| Human final action | Final submission remains with the AE. The owner verifies the preparation-only server policy and denies automated final actions for this pilot. |
| Other features | Navigator/active execution, recovery and live help remain off unless separately approved for their own test. Do not copy a legacy worker-ID allowlist setting from an old guide. |

Supported code families are Greenhouse, Lever, Ashby, Workday, Paycom and Paylocity; this list does not approve any portal or consent scope. LinkedIn/Indeed are excluded from the updated Auto Apply pilot.
For example, `TALENTOS_ATS_PREPARATION_ORIGINS` expects a JSON array, not comma-separated hostnames. Ask the release owner for the actual approved array; do not use a sample origin as authorization. The option must stay on for the ATS pilot: unset/false preserves legacy pickup behavior.
ATS polling can return HTTP 400 when the server is older, its configured origins differ, or ATS controls are off/paused. Record that configuration state and stop; do not disable ATS-only isolation to make pickup work.

The owner must authorize the actual attended browser test after checking available RAM, the desktop/session and the target PC. Multiple profiles consume RAM/CPU and do not guarantee unaffected continuous operation. Do not run a hardcoded synthetic lab harness against production or use `-LocalLab`.

**6. Run one attended preparation attempt**

Confirm the selected ticket is Ready, reviews are approved/not-required with required review evidence, the candidate is correctly enrolled/bound, and its approved PDF and exact approved answers are present. Stop if the UI offers no eligible action; do not bypass it with SQL or a guessed API call.
Open the mapped candidate's Brave profile. Enable supported remote debugging and approve its connection prompt when requested. Five ordinary open profiles are not proof of unattended switching.
After owner-approved configuration, use `/automation` to resume only when ready to test. Queue the selected employer ATS ticket through `/application-queue` → **Send to AI Auto Apply** and its existing confirmation flow. Existing activity is under **AI run details**. If the action is absent, record the eligibility/configuration blocker.
Start one bounded attempt in the configured PowerShell session:

```powershell
$env:TALENTOS_ATS_PREPARATION_ONLY = 'true'
$env:TALENTOS_ATS_PREPARATION_ORIGINS = Read-Host 'Approved JSON array supplied by the release owner'
.\scripts\run-dedicated-worker.ps1 -RegistryPath $registry -Runtime scripted -Once
```

Do not add `-BraveLab`: it closes its browser per ticket and is unsuitable for retained Review/live-help testing. The normal launcher targets the main TalentOS site.
Expected: the exact candidate/profile/job/PDF is used; the form reaches verified Review or a specific correct human blocker. No automated final Apply/Submit occurs. A credential-required ticket should not fail with **invalid employer credential response** solely because the stored credential originated from worker signup.
Do not inspect/copy credential response bodies into screenshots, HAR files or chat. Do not intentionally enter a wrong password on a real account; use local synthetic regression tests for rejection/invalidation. Old-worker/new-API compatibility is established by the paired automated transport regression, not by disclosing a live password.
At Review, verify candidate, employer, posting, PDF and answers manually. End this qualification before the final submit; a real AE submission needs its separate ordinary approval.

**7. Check pause, answer handling and stop behavior**

- [ ] Press **Pause all AI Apply** and confirm the reason. Expect no new AI Apply claim; already leased work may finish/report or park according to its state. Pause is not a process-kill button and does not claim to stop legacy manual work.
- [ ] Inspect `/automation` → **Lab PCs** and **Activity**, plus **AI run details** for the exact application. At most one application job runs on the PC. A second profile must never receive the first candidate's data.
- [ ] If an approved test naturally lacks a required answer, expect a safe stop before that unsupported step. The accepted generic contact reason is `missing_required_answers` with `Email address`; do not require `missing_verified_contact` instead.
- [ ] Resolve a legitimate answer through candidate **Application Readiness and Answers** → **Save and approve**, then use the supported staff retry/requeue flow. A fresh attempt must use the newer approval. Do not delete verified production facts just to manufacture a negative test.
- [ ] CAPTCHA/SMS/MFA remain human steps. Live-help pause/park details require separate enablement and a separate attended test; do not switch them on merely to complete this checklist.

For any wrong candidate/profile, unexpected final action, exposed credential, repeated login failure, or uncertain submission state: pause immediately, press **Ctrl+C** in the worker, preserve sanitized evidence, and stop retries. Do not clear locks or reset queue rows manually.

**8. Record results and restore the agreed state**

Record time (Dhaka), website/worker commits, ZIP SHA-256, PC label, the restricted ticket reference, each step's PASS/FAIL/BLOCKED result, safe error/reason codes and redacted screenshots. Exclude passwords, API keys, .env, browser data and raw credential/network payloads.
Leave **Pause all** active and the new feature dials off unless the release owner explicitly chooses otherwise. Stop the test worker with **Ctrl+C**. Restore only the settings changed for this approved test to their recorded values; do not reset unrelated production settings.
A code rollback uses the last verified deployment through the normal release process. It is not a reason to restore the database or undo migration 186. Unknown submission state always needs staff reconciliation before another attempt.

Acceptance: existing website smoke passes; five exact local bindings/metadata checks pass; a separately authorized browser attempt uses the correct binding and reaches Review or the expected blocker; pause stops new AI claims; no automated final action or credential leak; all unrun items remain explicitly BLOCKED. Repeat the attended qualification per profile and per physical PC before continuous or three-PC operation is accepted.
