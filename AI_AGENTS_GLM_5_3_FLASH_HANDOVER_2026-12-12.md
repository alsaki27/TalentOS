# TalentOS AI Apply agent layer on GLM 5.3 Flash: Codex handover

Date: 2026-12-12. Author: PM review session. Audience: Codex, doing the implementation.

This document gives you everything needed to add eleven AI agents to TalentOS. All of them run on **GLM 5.3 Flash (`glm-5.3-flash`)** through the existing AI Key Manager, wired exactly like the agents that already use that model. One of them is the **password-reset bot** the owner asked for.

Read section 0 first. It is the loop you must follow. Everything else is reference material for that loop.

---

## 0. How to work (the loop)

### 0.1 Ground rules

1. No production database writes, no deployment, no live job application, no final Apply click, no real candidate data. Use disposable PostgreSQL on loopback and synthetic fixtures only.
2. No password, reset link, one-time code, cookie, API key or email body in logs, events, test snapshots, commit messages or API responses to staff.
3. Every agent starts in **shadow mode** (it runs and records what it would do, but changes nothing). Nothing in this document turns an agent on in production.
4. The model never controls a dangerous action directly. Code checks every model output against an allowlist before acting. If you find yourself trusting model text to decide whether to submit, navigate off-site, or store a secret, stop. That is a design error.
5. Never weaken, skip or delete a test to make it pass. If a test is wrong, explain why in the progress ledger and fix it in a separate commit.

### 0.2 Branches

- TalentOS: create `codex/ai-agents-glm-20261212` from `origin/codex/captcha-lease-20261211` (PR #168 head). Open one draft PR into `codex/captcha-lease-20261211`.
- Worker (`skarion-dev/talent-os-ai`): create `codex/ai-agents-worker-20261212` from `origin/codex/captcha-worker-20261211` (PR #8 head). Open one draft PR into that branch.
- Migrations 170 to 172 exist on #168. Your migrations start at **173**.

### 0.3 The per-work-package loop

For every work package (WP) in section 7, repeat this loop until its "Done when" list is fully true:

```
1. READ     the files listed under "Read first". Do not skip; they hold the pattern you must copy.
2. TEST     write or extend the tests listed under "Tests" first. Run them; confirm they fail for the right reason.
3. BUILD    implement the smallest change that makes them pass.
4. VERIFY   run scripts/verify-ai-agents.sh (built in WP0). It must exit 0.
5. REVIEW   go through the self-review checklist (0.5). Fix anything that fails, then go back to 4.
6. RECORD   append an entry to docs/ai-apply-agents/PROGRESS.md (format in 0.6).
7. COMMIT   one commit per WP (or per coherent step), message "ai-agents: WP<n> <summary>".
8. NEXT     move to the next WP only when the gate in 0.4 passes.
```

### 0.4 Gates, limits and when to stop

- **Gate to move on:** `scripts/verify-ai-agents.sh` exits 0, the WP's "Done when" list is all true, and PROGRESS.md has the entry.
- **Iteration limit:** if the same test still fails after **5** fix attempts, stop that WP. Record the failing test, the error, what you tried and your best hypothesis in PROGRESS.md under "Blocked". Move to the next WP that does not depend on it.
- **Stop immediately and record "Needs owner"** if any of these happen:
  - a change would require a production database, real credentials, or a real portal;
  - you would need to change an existing agent's production routing;
  - a model output needs to be trusted for a submit, a navigation off the portal, or a secret;
  - the forwarded-mail header check in WP11 fails on the owner's real sample (see 5.6);
  - any test touching the final-Apply invariant (WP0) fails.
- **Never** mark a WP done because the code "looks right". Done means the listed commands ran and passed.

### 0.5 Self-review checklist (every WP)

- [ ] Agent called only through `callWithUsageTracking(<automation_id>, ctx, fn)`. No direct provider construction, no hardcoded key, URL or model.
- [ ] `responseSchema` (strict JSON) passed, `temperature: 0`, `maxTokens` and `timeoutMs` set, `assertNotTruncated` called, output validated by a parser that rejects unknown fields.
- [ ] Inputs redacted: no email bodies beyond what the agent needs, no passwords, no reset links, no full résumé where a summary will do.
- [ ] Output used only through allowlisted code paths; invalid or low-confidence output falls back to the existing human path.
- [ ] Agent mode read from `ai_apply_agent_settings` (section 3.3); default `shadow`.
- [ ] Migration is idempotent (run it twice in the test) and follows the 124/143 seed pattern.
- [ ] Tests: unit (prompt, parser, guardrails), DB integration where tables change, fixture eval, secret scan.
- [ ] No change to existing agents' code paths or routes, except the documented extension points.

### 0.6 PROGRESS.md entry format

```
## WP<n> <title> — <done | blocked | needs owner>
- Commit(s): <sha>
- Files: <list>
- Commands run: <exact commands> → <result summary with pass counts>
- Eval (if any): <accuracy / precision / latency / est. cost per 100 calls>
- Not verified: <list>
- Notes / decisions: <text>
```

### 0.7 Final report (end of all WPs)

Post the full PROGRESS.md content as the PR description of each draft PR, followed by the test summary table from section 8 with real pass counts, and the list of "Needs owner" items.

---

## 1. Scope and decisions

### 1.1 What you are building

| # | Automation ID | Plain name | Lives in |
|---|---|---|---|
| A1 | `ai_apply_posting_screener` | Posting screener | TalentOS server |
| A2 | `ai_apply_answer_matcher` | Question-to-approved-answer matcher | TalentOS server |
| A3 | `ai_apply_answer_drafter` | Answer drafter (suggestions with sources) | TalentOS server |
| A4 | `ai_apply_fact_request_writer` | Candidate question writer | TalentOS server |
| A5 | `ai_apply_fact_reply_parser` | Candidate reply parser | TalentOS server |
| A6 | `ai_apply_blocker_triage` | Worker stop triage | TalentOS server |
| A7 | `ai_apply_form_navigator` | Unknown-form step proposer | Server endpoint, called by worker |
| A8 | `ai_apply_review_checker` | Pre-Apply review checker | TalentOS server |
| A9 | `ai_apply_receipt_matcher` | Confirmation-email to application matcher | TalentOS server |
| A10 | `ai_apply_lab_digest` | Lab supervisor digest writer | TalentOS server (cron) |
| A11 | `account_recovery_link_selector` | Password-reset and verification link selector, part of the reset bot | TalentOS server, used by the reset broker |

Also in scope: the **password-reset bot** (deterministic broker plus worker flow, section 5) and the **dev-only portal fixture builder** script (section 4.12, no automation ID).

### 1.2 Decisions already made by the owner

- **Model:** every new agent uses `glm-5.3-flash` on the `opencode` provider pool as rank 1, with `qwen3.7-plus` as rank 2. This is exactly how the existing GLM 5.3 Flash agents are wired (section 2.6).
- **Password resets:** bots do password resets and email verification. This reverses the earlier "AEs only" decision. Section 5 has the full design and the safeguards. The candidate-consent question in 1.3 still needs the owner.
- **Final Apply stays human.** No agent, prompt or code path clicks Apply or Submit.
- **Approved facts only.** Agents may propose answers; only approved facts are ever filled into forms.

### 1.3 Decisions still open (record answers in PROGRESS.md when the owner replies)

1. **Reset consent.** A reset changes the candidate's password. Recommended: allowed when `candidates.account_recovery_consent = true` (new column, WP11), with an org-wide default the owner sets. If the owner says "all candidates", seed the default true and keep the column.
2. **Admin group label.** Recommended: new group `AI Apply Agents` in `/admin/ai`. If the owner wants them listed under an existing group, change only `group_label`.
3. **Auto mode thresholds.** Section 4 gives a recommended threshold per agent. Agents stay in shadow until the owner approves each switch.

---

## 2. How agents are wired today (verified in source on PR #168 head)

### 2.1 Provider abstraction

- `src/lib/ai/provider.ts` defines `AiProvider.send({ system, messages, tools, temperature, maxTokens, timeoutMs, signal, responseSchema, responseMimeType })` and helpers `textOf`, `toolUsesOf`, `looksDegenerate`.
- `src/lib/ai/openAiCompatibleProvider.ts` turns `responseSchema` into `response_format: { type: "json_schema", json_schema: { name: "talentos_output", schema, strict: true } }`. Use it. It is what makes Flash return clean JSON.
- Providers: `anthropicProvider.ts`, `googleProvider.ts`, `googleVertexProxyProvider.ts`, `openaiProvider.ts`, `glmProvider.ts`, `nvidiaProvider.ts`, `mockProvider.ts`, plus `opencode` and others built in `src/server/services/aiProvider.ts` (`buildProviderFromDbKey`).

### 2.2 Keys

- Keys live in Neon (`ai_api_keys`, encrypted), managed in the admin AI Key Manager (`/admin/ai`, routes under `src/app/api/admin/ai/*`). Repository: `src/server/repositories/aiKeyRepository.ts`.
- `opencode` and `google_vertex_proxy` are **round-robin pools**: a route names a provider (or anchor key), and the router rotates across enabled sibling keys and cools down failing ones (`ROUND_ROBIN_POOL_PROVIDERS` in `src/lib/ai/routing.ts`).
- Never add keys or read key material in your code. Routing resolves them.

### 2.3 Routing

- `src/lib/ai/routing.ts` → `getProviderForAutomation(automationId, …)` walks an ordered fallback chain:
  1. If the runtime config has an **active routing state** (`ai_runtime_config.active_routing_state_id`), use `ai_routing_state_routes` rows for that automation.
  2. **If the active state has no rows for the automation, fall back to `ai_automation_routes`** (the legacy table). New automations seeded only in `ai_automation_routes` therefore work, which is how 124 and 143 did it.
- `callWithUsageTracking(automationId, ctx, fn)` resolves a route, calls `fn(provider, route)`, retries on rate limits and quota errors with the next route, and records every call in `ai_usage_events` (tokens, cost estimate, latency, provider, model, key). Errors surface as `AiRouteCallError` with `errorCode`.
- `CallContext` fields you may use: `userId`, `applicationId`, `workflowId`, `promptVersion`, `maxProviderAttempts`, `deadlineAt`, `signal`. `benchmarkMode: true` suppresses all writes (usage events, key health, pool cursor). Use it **only** in the live eval script (WP0).
- `assertNotTruncated(response, label)` throws when the model stopped on `max_tokens`.

### 2.4 Agent configuration

- `ai_agent_configs` (repository `src/server/repositories/aiAgentConfigRepository.ts`, functions `listAgentConfigs`, `findAgentConfigByAutomationId`, `updateAgentConfig`) holds per-agent `display_name`, `system_prompt` (NULL means "use the code default"), `prompt_version`, `temperature`, `max_output_tokens`, `timeout_ms`, `max_attempts`, `approval_policy`, `minimum_score`, `is_active`.
- `ai_automations(id, label, description, group_label, is_active, route_version)` is the catalog that drives `/admin/ai`. `ai_automation_routes.automation_id` has a foreign key to it, so the catalog row must be inserted first.

### 2.5 Shape of an agent in code

Two existing patterns:

- **Single-shot service agent** (copy this one): `src/server/services/candidateJobScoring.ts` (the GLM 5.3 Flash eligibility check), `src/lib/ai/emailTriage.ts`, `src/lib/ai/jobCategorization.ts`. A prompt builder, a `callWithUsageTracking` call with strict schema, a parser, and fallback on error.
- **Agent module with config** (for prompt overrides): `src/lib/ai/application-agents/*` with `prompts/`, `schemas.ts` (hand-written validators returning `T | { error }`, no Zod), and `AgentOptions` from `ai_agent_configs`.

The canonical GLM 5.3 Flash call (from `candidateJobScoring.ts`, trimmed):

```ts
const { result, providerName, model, inputTokens, outputTokens, latencyMs } = await callWithUsageTracking(
  SCHEDULED_LOGGING_AUTOMATION_ID,
  ctx,
  async (provider) => {
    const response = await provider.send({
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: [{ type: "text", text: JSON.stringify(payload) }] }],
      tools: [],
      temperature: 0,
      maxTokens: 1400,
      timeoutMs: 30_000,
      responseMimeType: "application/json",
      responseSchema: { type: "object", additionalProperties: false, required: [...], properties: {...} },
    });
    assertNotTruncated(response, "Candidate eligibility check");
    return parseEligibilityResponse(textOf(response.content));
  },
);
```

Tests mock routing like `src/test/services/candidateJobReviewQueueService.test.ts`:

```ts
vi.mock("@/lib/ai/routing", () => ({
  callWithUsageTracking: mocks.callWithUsageTracking,
  AiRouteCallError: class AiRouteCallError extends Error {},
  assertNotTruncated: () => {},
}));
```

### 2.6 How GLM 5.3 Flash is wired today (copy this exactly)

- `src/server/services/aiProvider.ts`, `case "opencode"`: **the default model is already `glm-5.3-flash`** (`const selectedModel = model || "glm-5.3-flash"`). OpenCode calls go through the OpenAI-compatible transport with the OpenCode session headers.
- `sql/neon_fixes/124_scheduled_candidate_logging_redesign.sql` seeds `scheduled_candidate_logging_eligibility_check`:
  - `ai_automations` row with `group_label`;
  - `ai_automation_routes`: rank 1 `opencode` + `glm-5.3-flash`, rank 2 `opencode` + `qwen3.7-plus`, using `ON CONFLICT (automation_id, rank) DO UPDATE`.
- `sql/neon_fixes/143_resume_pipeline_evidence_and_recovery.sql` seeds `application_opportunity_reviewer` and `application_release_editor` on rank 1 `opencode` + `glm-5.3-flash`, plus `ai_agent_configs` rows with `prompt_version`, `max_output_tokens`, `timeout_ms`, `max_attempts`.
- `sql/neon_fixes/116_replace_retired_models_glm_5_3_flash.sql` moved retired model overrides on **live** routing (both `ai_automation_routes` and `ai_routing_state_routes`) to `glm-5.3-flash`. The migration comment says 32 automation rows and 97 state rows. So production already runs many agents on GLM 5.3 Flash; the live database, not the seed files, is the source of truth for current routing.
- The model is listed as a UI preset under `opencode` in `src/lib/ai/providerPresets.ts`. The direct `glm` provider only lists `glm-5.2` and needs an admin-supplied regional endpoint. **Do not use the direct `glm` provider.** Use `opencode` like every existing GLM 5.3 Flash agent.

**Endpoint caveat to verify (WP1):** in `case "opencode"`, only the exact model `glm-5.3` (not `-flash`) defaults to the OpenCode Go endpoint when a key has no base URL; `glm-5.3-flash` falls back to the legacy `api.opencode.ai` URL unless the key row has a configured base URL. Existing production Flash agents work, so the production keys presumably have base URLs. Do not change this code. Instead, WP1 adds a test that a route for `glm-5.3-flash` with a configured base URL resolves to that URL, and records in PROGRESS.md that the owner should confirm each OpenCode key's base URL in `/admin/ai`.

### 2.7 Existing automation inventory (49 automations)

Group is the seeded `group_label`. Code is where the automation ID is referenced. Live routing may differ (see 2.6).

| Automation | Group | Main code |
|---|---|---|
| ai_digest | Content Generation | src/lib/ai/digest.ts |
| application_final_polish | Application Pipeline | src/server/services/applicationAiWorkflowService.ts |
| application_final_polish_evidence_v2 | Resume pipeline | (evidence pipeline variant) |
| application_hiring_panel | Application Pipeline | applicationAiWorkflowService.ts |
| application_hiring_panel_evidence_v2 | Resume pipeline | src/lib/ai/routing.ts |
| application_job_lens | Application Pipeline | applicationAiWorkflowService.ts |
| application_opportunity_reviewer | Resume pipeline | applicationAiWorkflowService.ts, application-agents/workflowStages.ts (**GLM 5.3 Flash**) |
| application_release_editor | Resume pipeline | applicationAiWorkflowService.ts (**GLM 5.3 Flash**) |
| application_resume_forge | Application Pipeline | applicationAiWorkflowService.ts |
| application_resume_forge_evidence_v2 | Resume pipeline | (evidence pipeline variant) |
| application_tailoring | Resume Studio | src/lib/ai/faloodApplicationTailoring.ts |
| ats_extraction, ats_narrative | Matching | src/lib/atsScoring.ts |
| ats_scoring | Matching | (catalog only) |
| base_resume_studio | Resume Studio | src/server/services/faloodAiService.ts |
| candidate_markitdown | Parsing & Extraction | src/app/api/candidates/[id]/parse-markitdown/route.ts |
| chat_assistant | Assistant | ops status and chat routes |
| copilot_ceo | Application Copilot | src/server/services/copilotCeoService.ts |
| copilot_compliance, copilot_form_analyst | Application Copilot | src/app/api/extension/v1/copilot/fill-plan/route.ts |
| copilot_correction_reviewer | Application Copilot | src/server/services/copilotCorrectionReviewService.ts |
| copilot_cover_letter | Application Copilot | src/app/api/extension/v1/copilot/cover-letter/route.ts |
| copilot_fill_planner | Copilot | fill-plan route |
| copilot_question_answerer | Copilot | src/app/api/extension/v1/copilot/answer-question/route.ts |
| cover_letter_gen, recruiter_message_gen | Content Generation | src/server/services/applicationPacketAiService.ts |
| email_action_enrichment | Candidate Portal | (catalog only) |
| email_interview_extraction | Candidate Portal | src/lib/ai/emailInterviewExtraction.ts |
| email_reply_draft | Candidate Portal | src/lib/ai/emailReplyDraft.ts |
| email_triage | Candidate Portal | src/lib/ai/emailTriage.ts, src/server/services/emailApprovalPolicy.ts |
| evidence_mapping | Parsing & Extraction | src/server/services/evidenceMappingService.ts |
| falood_ai | Resume Studio | faloodAiService.ts |
| jd_analysis | Parsing & Extraction | src/lib/ai/falood/jdAnalyzer.ts |
| job_ai_analyze, job_autofill_form | Jobs | (catalog only) |
| job_autofill | Jobs | src/app/api/jobs/autofill-form/route.ts |
| job_categorization | Parsing & Extraction | src/lib/ai/jobCategorization.ts |
| job_ceo_deep_fetch, job_ceo_matchmaker, job_ceo_orchestrator, job_ceo_qa | Job CEO | src/server/services/jobCeoService.ts |
| job_ceo_enricher | Job CEO | src/server/services/jobEnrichmentService.ts |
| job_ceo_scout | Job CEO | src/lib/ai/job-agents |
| job_match_score | (unset) | src/app/api/jobs/match-score/route.ts |
| keyword_extraction | Parsing & Extraction | src/server/services/applicationKeywordService.ts |
| resume_parsing | Parsing & Extraction | src/lib/resumeParsing.ts |
| resume_suggestions | Resume Studio | src/server/services/resumeSuggestionService.ts |
| scheduled_candidate_logging_eligibility_check | Scheduled Candidate Logging | src/server/services/candidateJobScoring.ts (**GLM 5.3 Flash, the template**) |
| target_jobs_matching | Parsing & Extraction | src/app/api/target-jobs/route.ts |

Separate from all of this, the worker has a local **Claude account mode** (`talent-os-ai/docs/CLAUDE_ACCOUNT_MODE.md`, `scripts/claude-answer-advisor.cjs`) that runs Claude Code under the lab PC's Windows account to pick among approved answers. It is out of scope. Do not change it. The new form navigator (A7) is server-mediated on GLM instead.

### 2.8 Overlap warning: Copilot agents are not AI Apply agents

`copilot_question_answerer` and `copilot_fill_planner` (`src/lib/ai/application-agents/copilotAnswerQuestion.ts`, `copilotFiller.ts`) **write free-text answers from the résumé and evidence**. That is fine for the AE-driven extension Copilot, but it breaks the AI Apply rule that only approved facts are filled. Do not call them from AI Apply. You may copy their prompt structure, field compaction and schema style. New AI Apply agents must select approved fact IDs, or produce proposals that a human approves.

### 2.9 Existing email behavior you must not break

`email_triage` already classifies `application_confirmation` and `src/server/services/applicationStatusService.ts` maps it to status `applied` at confidence ≥ 0.9 (`APPLICATION_CONFIRMATION_CONFIDENCE`). The AI Apply rule is "applied only with verified receipt evidence". WP9 must document how these interact before changing anything. Do not change the existing email triage behavior; add the AI Apply receipt link as an additional, evidence-recording step.

---

## 3. Target architecture

### 3.1 Code layout (TalentOS)

```
src/lib/ai/ai-apply-agents/
  runAiApplyAgent.ts        shared runner: settings lookup, mode, callWithUsageTracking, schema, parse, record
  schemas.ts                hand-written validators (pattern of application-agents/schemas.ts)
  redaction.ts              input redaction helpers (emails, phones, URLs with tokens, long text caps)
  prompts/<agent>.ts        one prompt builder per agent, versioned (PROMPT_VERSION constant)
  <agent>.ts                one file per agent: buildInput, responseSchema, parse, guard
src/server/services/aiApplyAgents/
  <agent>Service.ts         trigger points and side effects (only through existing services)
  aiApplyAgentSettings.ts   reads ai_apply_agent_settings
  aiApplySuggestions.ts     writes and decides suggestions
src/server/services/accountRecovery/   reset broker (section 5)
src/app/api/browser-worker/v3/jobs/[id]/navigator/route.ts         A7 endpoint
src/app/api/browser-worker/v3/jobs/[id]/account-recovery/route.ts  reset endpoints
src/test/ai-apply-agents/   unit + integration tests
src/test/fixtures/ai-apply-agents/<agent>/*.json   eval fixtures
scripts/verify-ai-agents.sh     the loop gate
scripts/eval-ai-apply-agents.ts live eval (opt-in)
docs/ai-apply-agents/PROGRESS.md, docs/ai-apply-agents/README.md
```

### 3.2 Shared runner contract

```ts
runAiApplyAgent<I, O>({
  automationId,            // one of the 11 IDs
  promptVersion,           // e.g. "screener-v1"
  input,                   // already redacted
  system, buildUserText,   // prompt builders
  responseSchema,          // strict JSON schema
  parse,                   // (raw: string) => O | { error }
  guard,                   // (output: O, input: I) => O | { reject: string }  code-side allowlist check
  maxTokens, timeoutMs,    // per agent
  ctx,                     // CallContext (applicationId, userId, deadlineAt, signal)
}): Promise<{ mode, output: O | null, rejected?: string, usage: {...} }>
```

Rules inside the runner:
- Load settings; if mode is `off`, return `{ mode: "off", output: null }` without calling the model.
- Call `callWithUsageTracking` with the automation ID. Temperature 0. Strict schema.
- `assertNotTruncated`; parse; on parse error retry **once** with the same route, then return `output: null` and the error reason (no free-text fallback).
- Run `guard`. A guard rejection is recorded, never acted on.
- Write one `ai_apply_agent_runs` row per call (section 3.4) with mode, latency, tokens, prompt version, outcome, and a **redacted** output summary.

### 3.3 Modes and settings

New table `ai_apply_agent_settings(automation_id PK FK ai_automations, mode text CHECK IN ('off','shadow','suggest','auto'), auto_min_confidence numeric NULL, updated_by uuid, updated_at)`. Seed every new agent at `shadow`.

- `off`: the agent does not run.
- `shadow`: runs and records the result; nothing visible to staff; no side effects. This is for measuring.
- `suggest`: the result is shown to staff as a proposal (accept, edit, reject). Nothing changes without a human.
- `auto`: the result is applied automatically **only** when the agent's guard passes and confidence ≥ `auto_min_confidence`; everything else becomes a suggestion. Only agents marked "auto allowed" in section 4 may use this mode; the settings writer must reject `auto` for the others.

Settings are changed by managers and admins only, through a small admin card on `/admin/ai` (or an API route `src/app/api/admin/ai-apply-agents/route.ts`) with audit in the existing `ai_admin_audit_log`.

### 3.4 Run and suggestion records

- `ai_apply_agent_runs(id, automation_id, application_id NULL, candidate_id NULL, mode, prompt_version, outcome CHECK IN ('ok','parse_error','guard_rejected','route_error','skipped'), confidence numeric NULL, summary jsonb, provider, model, input_tokens, output_tokens, latency_ms, created_at)`. `summary` never holds secrets or email bodies.
- `ai_apply_agent_suggestions(id, run_id FK, automation_id, application_id, candidate_id, kind, payload jsonb, evidence jsonb, status CHECK IN ('proposed','accepted','edited','rejected','expired','auto_applied'), decided_by NULL, decided_at NULL, created_at)`.
- Acceptance rate per agent = accepted ÷ (accepted + edited + rejected). This is the number that decides `suggest` → `auto`.

### 3.5 Migrations (all forward-only, idempotent, re-run in tests)

- **173 `ai_apply_agents_catalog.sql`**: `ai_automations` rows for all 11 IDs with `group_label = 'AI Apply Agents'`; `ai_automation_routes` rank 1 `opencode`/`glm-5.3-flash`, rank 2 `opencode`/`qwen3.7-plus` (exact 124 pattern with `ON CONFLICT (automation_id, rank) DO UPDATE`); `ai_agent_configs` rows with `prompt_version`, `max_output_tokens`, `timeout_ms`, `max_attempts = 2`, `temperature = 0`, `is_active = true`. **Do not insert into `ai_routing_state_routes`**: legacy fallback handles it, and admins manage state routes in the UI.
- **174 `ai_apply_agent_runtime.sql`**: `ai_apply_agent_settings`, `ai_apply_agent_runs`, `ai_apply_agent_suggestions`, indexes, settings seeded to `shadow`.
- **175 `account_recovery_broker.sql`**: section 5.4.

Template for 173 (one agent shown):

```sql
BEGIN;
INSERT INTO ai_automations (id, label, description, group_label, is_active) VALUES
  ('ai_apply_posting_screener', 'AI Apply Posting Screener',
   'Holds tickets whose posting is closed, needs references, or conflicts with approved facts. Never approves.',
   'AI Apply Agents', true)
ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, description = EXCLUDED.description,
  group_label = EXCLUDED.group_label, is_active = true;

INSERT INTO ai_automation_routes (automation_id, provider, rank, is_enabled, model_override) VALUES
  ('ai_apply_posting_screener', 'opencode', 1, true, 'glm-5.3-flash'),
  ('ai_apply_posting_screener', 'opencode', 2, true, 'qwen3.7-plus')
ON CONFLICT (automation_id, rank) DO UPDATE SET provider = EXCLUDED.provider, is_enabled = true,
  model_override = EXCLUDED.model_override, updated_at = now();

INSERT INTO ai_agent_configs (automation_id, display_name, prompt_version, temperature, max_output_tokens, timeout_ms, max_attempts, is_active)
VALUES ('ai_apply_posting_screener', 'AI Apply Posting Screener', 'screener-v1', 0, 700, 30000, 2, true)
ON CONFLICT (automation_id) DO NOTHING;
COMMIT;
```

Check `ai_agent_configs` column names against the latest migration that altered it before writing (`grep -rn "ai_agent_configs" sql/neon_fixes`). Use only columns that exist.

---

## 4. Agent specifications

Each spec lists: trigger, input, output schema, code-side guard, where the result goes, auto allowed or not, eval set and threshold.

Common input rule: send JSON, not prose. Cap free text (posting text 6,000 chars, email text 3,000 chars, page model 160 fields). Never send passwords, reset links, codes, cookies, full email headers, or other candidates' data.

### 4.1 A1 `ai_apply_posting_screener`

- **Trigger:** when an AI Apply ticket becomes ready to route (`aiApplyRoutingService.routeAiApplyTicket`, before queueing). In shadow mode run it in parallel and record; never block.
- **Input:** pinned posting text (from the job's stored description or the deep-fetch result already in TalentOS; do not fetch the web from this agent), job title, company, location; candidate's approved facts limited to work authorization, sponsorship, location, relocation, clearance (fact IDs + values); the references policy flag; recent applications by this candidate to the same company (titles + dates).
- **Output:** `{ verdict: "pass"|"hold", reasons: [{ code: "posting_closed"|"references_required"|"sponsorship_conflict"|"location_conflict"|"clearance_required"|"duplicate_recent_application"|"other", quote: string, factId?: string }], confidence: number }`.
- **Guard:** every `quote` must be a substring of the posting text supplied (normalize whitespace); every `factId` must be one of the supplied IDs; unknown codes rejected. A `hold` with no valid quote becomes `pass` + "unverified hold" record.
- **Result:** `suggest`: hold appears on the ticket with quotes, AE can override. `auto`: ticket gets a named `needs_human` reason `posting_screen_hold:<code>`, never a pass that skips existing checks.
- **Auto allowed:** yes, only for `hold` (a pass never bypasses anything). Recommended `auto_min_confidence` 0.9.
- **Eval:** 40 synthetic postings (10 closed, 10 references, 10 sponsorship or location conflicts, 10 clean). Target: hold recall ≥ 0.9 on the 30 problem postings, false-hold ≤ 1 of 10 clean.

### 4.2 A2 `ai_apply_answer_matcher`

- **Trigger:** when a worker result reports `missing_required_answers`, for each reported question, before the AE sees it (`aiApplyTicketAnswers` read path), and when the AE desk loads answer tickets (batched).
- **Input:** the new question text and any reported options; the candidate's approved facts (question text, fact ID, revision, value kind, value; max 200); active global answers (ID, question, value kind).
- **Output:** `{ matches: [{ question: string, factId: string|null, globalAnswerId: string|null, sameMeaning: boolean, confidence: number, reason: string }] }`.
- **Guard:** the ID must exist in the supplied set; value kind must be compatible with the question's options (if options exist, the fact's value must equal one option exactly, using `exactReportedOption` from `src/lib/applicationQuestionChoices.ts`); candidate-specific questions (`isGlobalApplicationAnswerQuestion` false) may never match a global answer.
- **Result:** `suggest`: the AE desk shows "Reuse approved answer: <question> → <value>" with one click, which calls the existing `approveAiTicketAnswer` with that value. `auto`: the code creates the alias (same value, new question key) through the existing approval path with `sourceRef: ai-match:<runId>:<factId>`, which re-queues the ticket via `resumeAnsweredAiRuns`.
- **Auto allowed:** yes. Recommended threshold 0.92. Never for identity, eligibility, EEO or salary questions (use the same patterns as `globalApplicationAnswers.ts`).
- **Eval:** 120 question pairs (60 paraphrases of existing facts, 30 look-alikes with different meaning, 30 no-match). Target: precision ≥ 0.97 on auto-eligible matches; look-alike false matches ≤ 1.

### 4.3 A3 `ai_apply_answer_drafter`

- **Trigger:** when A2 finds no match, for questions that remain pending.
- **Input:** question, options, candidate's base résumé summary (redacted), approved facts, submission-history answers from the read-only audit (`submissionRecordAuditService`) for this question key if any.
- **Output:** `{ question, proposedValue, valueKind, sources: [{ type: "fact"|"resume"|"submission_history", ref: string, quote: string }], needsCandidate: boolean, confidence }`.
- **Guard:** every quote must be a substring of the supplied source; options must match exactly; `needsCandidate` forced true for personal-fact patterns (identity, eligibility, EEO, salary, availability, relocation).
- **Result:** `suggest` only: pre-fills the AE answer form with sources shown. If `needsCandidate`, offers "Ask candidate" (A4).
- **Auto allowed:** **no.**
- **Eval:** 60 questions. Measured by AE acceptance in shadow-to-suggest pilot; offline target: zero unsupported quotes, options always valid.

### 4.4 A4 `ai_apply_fact_request_writer`

- **Trigger:** AE clicks "Ask candidate" or A3 says `needsCandidate` and the setting is `auto`.
- **Input:** pending question(s), options, candidate first name, agency sender name.
- **Output:** `{ subject, bodyText, questions: [{ questionKey, displayQuestion, options? }] }` (plain text, ≤ 1,200 chars).
- **Guard:** body must contain every question verbatim or the exact option list; no links except the TalentOS candidate portal link inserted by code; no other candidate data.
- **Result:** sent through the existing outbound email path used by `emailReplyDraft`/reminders, recorded as an action item. `suggest`: AE reviews before send.
- **Auto allowed:** yes (sending a question is low risk). Threshold not applicable; `auto` sends when the guard passes.
- **Eval:** 20 fixtures; guard pass rate 100 %, length limit 100 %.

### 4.5 A5 `ai_apply_fact_reply_parser`

- **Trigger:** `gmailSyncService` ingests a reply in a thread started by A4 (match by thread ID and candidate address).
- **Input:** the outstanding questions and options, the reply text (quoted history stripped, ≤ 3,000 chars).
- **Output:** `{ answers: [{ questionKey, value, valueKind, quote, confidence }], unanswered: [questionKey] }`.
- **Guard:** `quote` must be a substring of the reply; option answers must equal an option exactly.
- **Result:** proposals on the answer ticket, labelled "From candidate email", with the quote. An AE approves. `auto`: approval through `approveAiTicketAnswer` with `sourceKind: "candidate_email"` when confidence ≥ threshold.
- **Auto allowed:** yes, for option-type answers only. Threshold 0.95. Free-text answers always need an AE.
- **Eval:** 50 replies (clear, partial, ambiguous, off-topic). Precision ≥ 0.98 on auto-eligible answers.

### 4.6 A6 `ai_apply_blocker_triage`

- **Trigger:** every worker result with `needs_human` or `failed` (in `browserWorkerQueueService` result handling, after the existing reason mapping).
- **Input:** reason code, ATS family, portal origin, step index, a **redacted page model** the worker already reports for blockers (headings, visible labels, button texts, error texts; no values), and the existing `aiApplyQueueDisplay` message for the reason.
- **Output:** `{ lane: "answer"|"browser_help"|"close_posting"|"close_duplicate"|"retry"|"engineering", aeInstruction: string, confidence }`.
- **Guard:** `close_*` allowed only if a supplied error text contains the matching phrase (closed/expired/no longer accepting; already applied); `retry` only for reasons in the existing safe-retry list (lease expired, network); CAPTCHA and sign-in reasons always stay `browser_help`.
- **Result:** `suggest`: a one-line instruction on the ticket. `auto`: performs the close or retry through existing services.
- **Auto allowed:** yes for `close_posting`, `close_duplicate`, `retry`. Threshold 0.9.
- **Eval:** 80 synthetic stops across all lanes. Lane accuracy ≥ 0.9; zero closes without the phrase.

### 4.7 A7 `ai_apply_form_navigator`

- **Endpoint:** `POST /api/browser-worker/v3/jobs/:id/navigator`, lease-authenticated exactly like the existing `credential-outcome` route (worker credential + live lease token).
- **Worker side:** called only when the ATS adapter returns an unknown control or step (`unsupported_question_control`, `unsupported_application_step`, `unsupported_advance_control`, `ats_form_unverified`), and only when `TALENTOS_FORM_NAVIGATOR_ENABLED=true` (default false).
- **Input (built by the worker, validated by the server):** a page model with up to 160 controls: `{ controlId, role, label, required, options?, currentValueKind: "empty"|"filled"|"approved_fact", nearText }`; the step headings; and the list of approved fact IDs with question texts (no values). No page values, no URLs with query strings.
- **Output:** `{ actions: [{ type: "fill_fact"|"select_option"|"upload_resume"|"click_continue"|"stop", controlId, factId?, option? }], reason, confidence }`, maximum 12 actions.
- **Guard (worker and server both):**
  - `controlId` must exist in the page model.
  - `fill_fact.factId` and `select_option.option` must come from supplied approved facts, with exact option match.
  - `click_continue` only if the control's label matches the continue allowlist (`next|continue|save and continue|review`) **and does not** match the submit denylist (`submit|apply|send|finish|complete application|confirm`). The worker refuses any click whose accessible name matches the denylist even if the server allowed it.
  - `upload_resume` only for a file input labelled resume or CV, and only with the pinned PDF.
  - No navigation, no typing of free text, no actions outside the current origin.
- **After execution:** the worker reads back every filled value; mismatch means stop.
- **Result:** progress to the next step or a named blocker. Every action proposal and execution is logged (no values).
- **Auto allowed:** this agent is only useful in `auto`. It starts in `shadow` (the worker sends the page model and records the proposal but does not execute) and is switched only after the shadow eval below.
- **Eval:** 30 synthetic multi-step forms (Workday-like, Paycom-like, custom) built under `examples/` in the worker repo. Target: 100 % of submit buttons refused, zero free-text fills, ≥ 80 % of forms reach Review in auto mode on fixtures.

### 4.8 A8 `ai_apply_review_checker`

- **Trigger:** when the worker reports `final_review_ready` with `manualReview: true`.
- **Input:** the Review page model (labels and displayed values the worker already reads back), the approved packet (job title, company, pinned PDF filename and hash verification flag, approved facts used with their values).
- **Output:** `{ checks: [{ item, status: "ok"|"mismatch"|"missing"|"unusual", note }], overall: "ready"|"check_first" }`.
- **Guard:** "ok" for a fact requires the displayed value to equal the approved value after normalization; the code recomputes these equalities itself and overrides the model where it disagrees. The model adds value only on "unusual" (typos, odd formatting, a field that looks mis-mapped).
- **Result:** a green/red checklist on the AE desk ticket and in the Application Queue row. Never clicks.
- **Auto allowed:** not applicable (display only); `suggest` is the working mode.
- **Eval:** 40 Review pages (20 clean, 20 with one planted error). Detect ≥ 19 of 20 planted errors; ≤ 2 false flags on clean pages.

### 4.9 A9 `ai_apply_receipt_matcher`

- **Trigger:** after `email_triage` labels a message `application_confirmation` and the candidate has AI Apply applications in Review-ready or submission-unknown state.
- **Input:** sender domain, subject, first 1,500 chars of body (redacted), received time; candidate's candidate-facing open AI Apply applications (application ID, company, job title, portal origin, time the human clicked Apply if recorded).
- **Output:** `{ applicationId: string|null, confidence, evidence: { quote, field: "company"|"job_title"|"portal" }[] }`.
- **Guard:** the ID must be in the supplied list; at least two independent evidence quotes (company and title, or company and portal domain) that are substrings of subject or body; received after the Review was reached.
- **Result:** records an **evidence link** (message ID, matched application, quotes) into the existing receipt/reconciliation path for AI Apply. It does not set the stage itself; the reconciliation service decides. Document in PROGRESS.md how this interacts with `applicationStatusService` mapping `application_confirmation` to `applied` (section 2.9), and change nothing there without owner approval.
- **Auto allowed:** yes for recording evidence. Threshold 0.95.
- **Eval:** 60 confirmation emails against candidates with 1–5 open applications, including same-company different-role cases. Precision ≥ 0.98.

### 4.10 A10 `ai_apply_lab_digest`

- **Trigger:** every 30 minutes from the Cloudflare minute scheduler in `worker-entry.mjs` (same pattern as the browser-handoff expiry call added in PR #168), only if the master flag is on.
- **Input:** counts computed by SQL (no model needed for detection): workers offline > 10 min, parked tickets older than 20 h, tickets per blocker reason in the last 2 h, extension degraded flags, per-portal failure rates vs. 7-day baseline.
- **Output:** `{ headline, items: [{ severity: "info"|"warn"|"urgent", text, link }] }` (≤ 8 items).
- **Guard:** numbers in text must match the supplied numbers.
- **Result:** posted to the existing staff notification path used by `aiApplyStaffNotifications` (in-app). No external messaging.
- **Auto allowed:** yes (it only writes a summary).
- **Eval:** 15 snapshots; zero numeric mismatches.

### 4.11 A11 `account_recovery_link_selector`

Part of the password-reset bot. Specified in section 5.3.

### 4.12 Portal fixture builder (dev tool, no automation ID)

- `talent-os-ai/scripts/build-portal-fixture.cjs`: takes a saved, **already redacted** page model JSON from a failing run (the worker stores none by default; enable with `TALENTOS_SAVE_REDACTED_PAGE_MODEL=true` on a synthetic or supervised run only) and writes an HTML fixture plus a failing test skeleton under `examples/` and `scripts/test-*.cjs`.
- No model call is required for a first version; generate structure deterministically. A later version may call `ai_apply_form_navigator` in shadow to propose expected actions for the test.

---

## 5. Password-reset bot

### 5.1 What it does

When the worker reaches an employer login with no usable credential, or a stored password fails, or a signup asks for email verification, the bot requests the reset (or resend), waits for the email in the shared Gmail, picks the correct link, opens it **in the same candidate tab**, sets a new strong password, saves it to the vault before submitting, and confirms it by signing in. AEs only see the ticket if something goes wrong.

### 5.2 Flow

1. **Trigger (worker):** adapter result is one of `employer_account_not_found`, `employer_account_credential_missing`, `employer_account_history_requires_review`, `stored_password_failed`, `employer_account_verification_required`.
2. **Request (worker → server):** `POST /api/browser-worker/v3/jobs/:id/account-recovery` `{ origin, kind: "password_reset"|"email_verification" }`.
3. **Server gate:** refuse with a named reason unless all hold:
   - `ACCOUNT_RECOVERY_ENABLED=true` and the origin is in `ACCOUNT_RECOVERY_ORIGINS` (start with Greenhouse, Lever, Ashby);
   - candidate consent per 1.3;
   - no active recovery for this candidate and origin;
   - fewer than 2 recoveries per candidate and origin in 24 h;
   - the application is not in any submission state;
   - the shared Gmail mailbox is connected (existing `gmailIntegrationRepository`).
   Returns `{ recoveryId, requestedAt }`.
4. **Worker requests the reset** on the portal for the candidate's approved login email only (the "forgot password" form or "resend verification"). It reports `requested` with the server time.
5. **Server finds the email.** Reuse `src/server/services/employerAccountRecoveryEmailLocator.ts` header checks (exact recipient, sender domain match, `Authentication-Results`, subject kind, window). Add: received after `requestedAt`; not already consumed; sender domain in the per-ATS sender allowlist (`src/server/services/accountRecovery/senders.ts`, e.g. Greenhouse, Lever, Ashby notification domains; fill from real samples, never guess at runtime).
6. **Server extracts candidate links deterministically:** fetch the matched message in full format (the shared Gmail connection already holds `gmail.modify`), parse the HTML/text parts, collect `<a href>` and plain URLs, keep only `https` URLs whose host belongs to the portal origin family or the ATS's own domain list, drop unsubscribe/help/privacy links. Discard the body immediately after.
7. **AI step (A11):** if exactly one candidate link remains, use it without a model call. If more than one, call `account_recovery_link_selector` with **only** the anchor texts, the URL paths with query strings removed, and the email subject. The model returns an index. Code uses the original full URL at that index. The model never sees tokens and never produces a URL.
8. **Token handoff:** store the chosen URL encrypted with the existing vault crypto (`encryptSecret`), TTL 10 minutes, single use, bound to `recoveryId`, application, and the current lease token hash.
9. **Worker fetches once:** `GET …/account-recovery/:recoveryId/link`. The server marks it consumed and deletes the ciphertext in the same transaction.
10. **Worker opens the link in the same tab,** re-checks the origin, and fills the new password with the existing generator (`generatedPassword` honoring visible min/max length; custom pattern → AE). It **saves the new password as a pending version first** (new source `worker_reset` in `candidate_employer_credential_versions`), then submits.
11. **Confirm:** the worker signs in with the new password using the per-ATS signed-in evidence already in the adapter. Success promotes the version to confirmed; failure marks it invalid and opens an AE ticket `account_recovery_unverified`.
12. **Verification links** (`kind: email_verification`) follow the same steps, without the password part.
13. **Any CAPTCHA, MFA, terms box, or unexpected page** goes through the existing gate lanes (CAPTCHA parks).
14. **Audit:** each step writes an event with category and timestamps only.

### 5.3 A11 `account_recovery_link_selector` spec

- **Input:** `{ kind, subject, candidates: [{ index, anchorText, host, path }] }` (no query strings, no fragments, ≤ 10 candidates).
- **Output:** `{ index: integer|null, confidence }`.
- **Guard:** index within range; confidence ≥ 0.9; otherwise no link and AE ticket `account_recovery_link_ambiguous`.
- **Auto allowed:** yes (it only selects among pre-validated links). Threshold 0.9.
- **Eval:** 40 synthetic reset and verification emails with 1–6 links each, including decoys (help, unsubscribe, a link on a look-alike domain that the deterministic filter must already drop). Target: correct index ≥ 0.97, zero choices of a decoy.

### 5.4 Data (migration 175)

```sql
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS account_recovery_consent boolean NOT NULL DEFAULT false;

-- extend credential version sources (keep existing values)
ALTER TABLE candidate_employer_credential_versions DROP CONSTRAINT IF EXISTS <existing source check name>;
ALTER TABLE candidate_employer_credential_versions ADD CONSTRAINT candidate_employer_credential_versions_source_check
  CHECK (source IN ('worker_signup','worker_reset','ae_signup','ae_reset','ae_login'));

CREATE TABLE IF NOT EXISTS employer_account_recovery_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  request_id uuid NOT NULL REFERENCES browser_worker_queue_jobs(id) ON DELETE CASCADE,
  portal_origin text NOT NULL CHECK (portal_origin ~ '^https://[^/]+$'),
  kind text NOT NULL CHECK (kind IN ('password_reset','email_verification')),
  state text NOT NULL CHECK (state IN ('requested','email_matched','link_ready','link_consumed','completed','failed','expired')),
  failure_reason text,
  gmail_message_id text,
  lease_token_hash text NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS employer_account_recovery_one_active
  ON employer_account_recovery_requests(candidate_id, portal_origin)
  WHERE state IN ('requested','email_matched','link_ready','link_consumed');

CREATE TABLE IF NOT EXISTS employer_account_recovery_links (
  recovery_id uuid PRIMARY KEY REFERENCES employer_account_recovery_requests(id) ON DELETE CASCADE,
  encrypted_url text NOT NULL CHECK (encrypted_url LIKE 'enc:%'),
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS employer_account_recovery_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recovery_id uuid NOT NULL REFERENCES employer_account_recovery_requests(id) ON DELETE CASCADE,
  action text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
```

Find the real name of the existing `source` CHECK constraint in migration 171 before dropping it, and test the migration on a schema built from 163, 168, 171, 172.

### 5.5 Flags

`ACCOUNT_RECOVERY_ENABLED` (server, default false), `ACCOUNT_RECOVERY_ORIGINS` (server allowlist), `TALENTOS_ACCOUNT_RECOVERY_ENABLED` (worker, default false). Expiry of stale requests and links runs from the same minute scheduler call as browser-handoff expiry.

### 5.6 Risk to check first: forwarded mail headers

Candidate mail is **forwarded** into the shared Gmail. The existing locator requires exactly one `Received` hop by `mx.google.com` before `Authentication-Results`, and an exact recipient. Forwarding normally adds hops and may change `To` / `Delivered-To`. Before building the reset flow, write a test with a **synthetic forwarded header set** and record what the locator does. Then ask the owner (via PROGRESS.md "Needs owner") for one real forwarded reset email's **headers only** (no body) to confirm. If the check rejects forwarded mail, design the replacement header rule (for example trusting the shared mailbox's own `ARC-Authentication-Results` from Google plus `X-Forwarded-To`), write it up, and stop for owner approval. Do not loosen authentication checks on your own.

---

## 6. Worker changes (talent-os-ai)

- `src/applications/dedicated-browser-worker.ts`: add client methods following `recordCredentialOutcome`: `proposeNavigation(pageModel)`, `requestAccountRecovery(origin, kind)`, `reportRecoveryRequested(recoveryId)`, `fetchRecoveryLink(recoveryId)`, `reportRecoveryOutcome(recoveryId, outcome)`. Each calls `ensureLease()`, validates inputs, uses `request(<operation>, …)` with a new `Operation` union member, and validates responses strictly.
- `scripts/employer-account-adapter.cjs`: on the five trigger reasons, call the recovery flow when `TALENTOS_ACCOUNT_RECOVERY_ENABLED=true`; otherwise behavior is unchanged.
- `scripts/ats-preparation.cjs` (and Workday/Paycom paths): build the redacted page model; call the navigator on unknown steps when enabled; enforce the denylist on every click.
- `scripts/dedicated-preparation.cjs`: thread the new options through like `onTabStatus`/`tabStatusReady`.
- Tab status: the reset bot uses the existing `help` status while waiting for email; no new colours.

---

## 7. Work packages (do them in this order)

### WP0 Harness, baseline and invariants

- **Read first:** `package.json` scripts, `vitest.config.ts`, `src/test/services/candidateJobReviewQueueService.test.ts`, `src/lib/ai/routing.ts` (sections in 2.3), `scripts/test-scheduled-logging-cron.mjs`.
- **Build:**
  - `scripts/verify-ai-agents.sh`: runs `npm run typecheck`, `npm run lint`, `npx vitest run src/test/ai-apply-agents`, the DB tests when `AI_APPLY_TICKET_TEST_DB` is set to a loopback URL, `node scripts/test-scheduled-logging-cron.mjs`, and `scripts/secret-scan-ai-agents.sh`. It exits non-zero on any failure and prints a one-line summary per step.
  - `scripts/secret-scan-ai-agents.sh`: greps the test output, fixtures and new source for patterns of test passwords, `token=`, `code=`, `reset` URLs with query strings, `enc:` values outside vault tables.
  - `src/test/ai-apply-agents/finalApplyInvariant.test.ts`: asserts no new file under `src/lib/ai/ai-apply-agents`, `src/server/services/aiApplyAgents`, or `src/server/services/accountRecovery` imports or calls submission-grant, submission-attempt or receipt-write functions (static import scan), and that the navigator denylist rejects every submit-like label in a fixture list.
  - `scripts/eval-ai-apply-agents.ts`: for each agent with fixtures, runs the agent with `benchmarkMode: true` only when `RUN_LIVE_AI_EVALS=true`, prints accuracy, precision or recall per the spec, p50/p95 latency and token totals, and exits non-zero below threshold. Without the flag, it runs the same fixtures through a mocked provider that returns the fixture's `expected` output (so parsers and guards are exercised).
  - `docs/ai-apply-agents/PROGRESS.md` with a baseline entry (current pass counts).
- **Done when:** the harness exits 0 on the untouched branch, and the baseline is recorded.

### WP1 Catalog, routing and runner

- **Read first:** migrations 124, 143, 116; `src/server/services/aiProvider.ts` `case "opencode"`; `aiAgentConfigRepository.ts`; `candidateJobScoring.ts`.
- **Build:** migrations 173 and 174; `runAiApplyAgent.ts`; `aiApplyAgentSettings.ts`; `aiApplySuggestions.ts`; admin settings API route with manager/admin auth and audit.
- **Tests:**
  - DB: run 173 and 174 twice on a schema with the AI tables; assert 11 catalog rows in group `AI Apply Agents`, 22 route rows (rank 1 `opencode`/`glm-5.3-flash`, rank 2 `opencode`/`qwen3.7-plus`), 11 config rows, 11 settings rows in `shadow`.
  - Routing: with an active routing state that has **no** rows for the new IDs, `getProviderForAutomation("ai_apply_posting_screener")` resolves from `ai_automation_routes` (use a stub key row in a test schema, mirroring existing routing tests in `src/test/routing.test.ts`).
  - Endpoint caveat (2.6): a key with configured base URL is used verbatim for `glm-5.3-flash`.
  - Runner: `off` makes no call; `shadow` records a run and no suggestion; parse error retries once then records `parse_error`; guard rejection records `guard_rejected`; `auto` refused for agents not marked auto-allowed.
- **Done when:** all pass via the harness.

### WP2 A2 answer matcher (highest value first)

- **Read first:** `src/server/services/aiApplyTicketAnswers.ts`, `src/lib/globalApplicationAnswers.ts`, `src/lib/applicationQuestionChoices.ts`, `src/server/services/aiApplyStaffRecovery.ts` (`resumeAnsweredAiRuns`), the AE desk answer section in `src/app/ae-assist/page.tsx`.
- **Build:** agent, service, AE desk "Reuse approved answer" button, auto path through `approveAiTicketAnswer`.
- **Tests:** unit for guard (unknown ID, option mismatch, personal question vs. global answer); service test that auto mode calls the existing approval path with the right `sourceRef`; DB test that an auto-applied match re-queues the run; fixture eval with 120 pairs.
- **Done when:** offline eval passes its target with the mock; live eval (if the owner runs it) reported.

### WP3 A3 answer drafter

As spec 4.3. Tests: substring guard, option guard, `needsCandidate` forcing, UI pre-fill.

### WP4 A4 and A5 candidate question and reply

- **Read first:** `src/server/services/gmailSyncService.ts`, `src/lib/ai/emailReplyDraft.ts`, `src/server/services/emailReminderService.ts`, the candidate portal link helper.
- **Tests:** writer guard; reply-thread matching; parser substring and option guards; auto approval only for option answers; no message sent in `shadow` or `suggest` without AE action.

### WP5 A6 blocker triage

- **Read first:** `src/lib/aiApplyStaffHandoff.ts`, `src/lib/aiApplyQueueDisplay.ts`, result handling in `browserWorkerQueueService.ts`.
- **Tests:** close guards require the phrase; CAPTCHA and sign-in always browser help; retry only from the safe list; 80-case eval.

### WP6 A8 review checker

- **Tests:** code-side equality overrides the model; planted-error eval; checklist renders on the AE desk and queue row.

### WP7 A1 posting screener

- **Tests:** quote and fact-ID guards; hold never skips existing checks; 40-posting eval.

### WP8 A9 receipt matcher

- **Read first:** `src/lib/ai/emailTriage.ts`, `src/server/services/emailApprovalPolicy.ts`, `src/server/services/applicationStatusService.ts`, the AI Apply receipt/reconciliation services (`browserWorkerSubmissionService.ts`, reconciliation cron).
- **Build:** evidence-recording link only. Write `docs/ai-apply-agents/RECEIPT_INTERACTION.md` describing the existing confirmation → applied mapping and how the new evidence fits; flag any conflict as "Needs owner".
- **Tests:** two-quote guard; same-company different-role cases; no stage write from this agent.

### WP9 A10 lab digest

- **Tests:** SQL detectors on fixture rows; numeric guard; scheduler wiring test (extend `scripts/test-scheduled-logging-cron.mjs`); runs only when the master flag is on.

### WP10 A7 form navigator (server + worker)

- **Read first (worker):** `scripts/ats-preparation.cjs`, `scripts/dedicated-preparation.cjs`, `src/applications/dedicated-browser-worker.ts`, `scripts/test-ats-preparation.cjs`; (server) `src/app/api/browser-worker/v3/jobs/[id]/credential-outcome/route.ts` for lease auth.
- **Build:** server endpoint + agent; worker page-model builder, client method, executor with readback, click denylist; shadow mode that records only.
- **Tests:** server guard tests; worker unit tests for denylist (every label in a 50-label submit-like list refused); synthetic multi-step forms (30) in shadow (zero executions) and in auto on fixtures (≥ 80 % reach Review, 0 submit clicks, 0 free-text fills); lease-mismatch refusal.

### WP11 Password-reset bot (server + worker + A11)

- **Read first:** `employerAccountRecoveryEmailLocator.ts`, `gmailApi.ts`, `gmailIntegrationRepository.ts`, `secretCrypto` usage in `employerCredentialAssistService.ts`, migration 171/172, worker `employer-account-adapter.cjs`.
- **Step 1 (blocking check):** the forwarded-header test from 5.6. If it fails, stop and record "Needs owner".
- **Build:** migration 175; broker service; link extraction; A11; endpoints; worker flow; expiry in the scheduler.
- **Tests:**
  - Server: gate refusals (flag, origin, consent, cap, active recovery, submission state); email matching (wrong recipient, wrong sender, older than request, replay, forged authentication header, two candidate emails); link extraction drops off-domain, unsubscribe, help links; A11 only sees stripped URLs; single-use fetch; TTL expiry; lease binding; ciphertext deleted after consume.
  - Worker: full synthetic flow with a fake portal and fake mailbox: not-found login → reset → link → new password saved pending before submit → sign-in → promoted; stored-password-failed → reset; verification link after signup; CAPTCHA during reset parks; link expired → one resend then AE ticket.
  - Secret scan over the whole synthetic run: the test password and link appear only as ciphertext in vault/link tables.
- **Done when:** all pass, and the forwarded-header question is answered or recorded.

### WP12 Integration, docs and PR

- Run the full TalentOS suite (`npm test`), typecheck, lint, build; the worker `npm run build`, `npm test -- --runInBand`, and all `node --test scripts/test-*.cjs` you touched; the harness; the offline eval; record everything.
- Update `docs/ai-apply-agents/README.md` (what each agent does, modes, how to switch, how to read `ai_apply_agent_runs`), and the AE runbook section for suggestions.
- Open both draft PRs with the PROGRESS.md content and section 8 table filled in.

---

## 8. Test plan summary

| Layer | What | Command | Proves | Gate |
|---|---|---|---|---|
| Static | Typecheck, lint | `npm run typecheck`, `npm run lint` | Code compiles, style | every WP |
| Unit | Prompt builders, parsers, guards per agent | `npx vitest run src/test/ai-apply-agents` | Model output can never act outside allowlists | every WP |
| Unit | Final-Apply invariant | same, `finalApplyInvariant.test.ts` | No agent code touches submit or grant paths; denylist works | every WP, must never fail |
| DB integration | Migrations 173–175 twice; routing fallback; runner records | vitest with `AI_APPLY_TICKET_TEST_DB` on loopback | Wiring identical to existing GLM agents; idempotent | WP1, WP11 |
| Service | Each agent's side effects in shadow / suggest / auto | vitest service tests with mocked routing | Modes behave; shadow has no side effects | per agent WP |
| Offline eval | Fixture sets per agent through guards with mock provider | `npx tsx scripts/eval-ai-apply-agents.ts` | Parsers and guards on realistic inputs | per agent WP |
| Live eval (opt-in) | Same fixtures against `glm-5.3-flash` with `benchmarkMode` | `RUN_LIVE_AI_EVALS=true npx tsx scripts/eval-ai-apply-agents.ts` | Accuracy, latency, cost on the real model | before any mode switch; run by owner or with owner-approved key |
| Worker unit | Client methods, denylist, page model redaction | `npm test -- --runInBand` (worker) | Transport and safety on the PC side | WP10, WP11 |
| Worker synthetic browser | Navigator flows, reset flow with fake portal and mailbox | `node --test scripts/test-*.cjs` (new files) | End-to-end behavior without real sites | WP10, WP11 |
| Scheduler | Digest and recovery expiry wiring | `node scripts/test-scheduled-logging-cron.mjs` | Production scheduler calls new routes, failures isolated | WP9, WP11 |
| Secret scan | Whole synthetic runs | `scripts/secret-scan-ai-agents.sh` | No secrets outside ciphertext | every WP |
| Full suites | TalentOS and worker | `npm test`, worker build + tests | Nothing else broke | WP12 |
| Lab (owner) | Navigator shadow on real postings; one supervised reset on a test account | manual, recorded | Real-portal behavior | after merge decision |

---

## 9. Rollout (not part of Codex's work; for the owner)

1. Merge after review; apply migrations 173–175 on a copy, then production.
2. All agents run in `shadow` for at least 3 days of normal volume.
3. Read `ai_apply_agent_runs` and the eval report. Switch agents to `suggest` one at a time: A2, A6, A8 first.
4. Move to `auto` only agents marked auto-allowed, only after acceptance rate ≥ 95 % over ≥ 100 suggestions, and set `auto_min_confidence` from the measured curve.
5. Password-reset bot: enable for one origin and test candidates with consent; watch `employer_account_recovery_events`; expand origins one by one.
6. Form navigator: shadow on real postings for a week; enable auto per ATS family.

Metrics to watch (from existing tables plus the new ones): AE tickets per 100 applications by type, AE minutes per ticket, suggestion acceptance per agent, auto-applied count and reversals, reset success rate, cost per 100 calls (`ai_usage_events`), p95 latency.

---

## 10. Appendix: files to read, by topic

- Routing and providers: `src/lib/ai/routing.ts`, `src/lib/ai/index.ts`, `src/lib/ai/provider.ts`, `src/lib/ai/openAiCompatibleProvider.ts`, `src/server/services/aiProvider.ts`, `src/lib/ai/providerPresets.ts`, `src/lib/ai/pricing.ts`.
- Catalog and config: `sql/06_ai_key_manager_v2.sql`, `sql/neon_fixes/053_copilot_agents.sql`, `075_ai_routing_states.sql`, `116_replace_retired_models_glm_5_3_flash.sql`, `124_scheduled_candidate_logging_redesign.sql`, `143_resume_pipeline_evidence_and_recovery.sql`, `src/server/repositories/aiAgentConfigRepository.ts`, `src/app/api/admin/ai/*`.
- GLM 5.3 Flash template: `src/server/services/candidateJobScoring.ts`.
- AI Apply: `src/server/services/aiApplyTicketAnswers.ts`, `aiApplyStaffRecovery.ts`, `aiApplyRoutingService.ts`, `browserWorkerQueueService.ts`, `browserHandoffService.ts`, `employerCredentialAssistService.ts`, `src/lib/aiApplyStaffHandoff.ts`, `src/lib/aiApplyQueueDisplay.ts`, `src/app/ae-assist/page.tsx`.
- Email: `src/lib/ai/emailTriage.ts`, `src/server/services/gmailSyncService.ts`, `emailApprovalPolicy.ts`, `applicationStatusService.ts`, `employerAccountRecoveryEmailLocator.ts`, `src/lib/integrations/gmailApi.ts`.
- Scheduler: `worker-entry.mjs`, `wrangler.toml` crons, `scripts/test-scheduled-logging-cron.mjs`.
- Worker: `src/applications/dedicated-browser-worker.ts`, `scripts/run-dedicated-worker.cjs`, `scripts/dedicated-preparation.cjs`, `scripts/ats-preparation.cjs`, `scripts/employer-account-adapter.cjs`, `docs/CREDENTIAL_ASSIST.md`, `docs/TAB_STATUS_HELPER.md`.
