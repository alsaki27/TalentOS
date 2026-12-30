## Apply Desk for ChatGPT and Claude

For the five read-only Apply Desk tools, connect to `https://talent.skarion.com/api/mcp/apply-desk` with OAuth and the staff member's TalentOS login. Each one-hour grant requires consent. Staff must separately confirm preparation on the review page. Humans handle final review and submission. Never give the plugin a general MCP key. The key-based instructions below are for the separate legacy connector.

# TalentOS MCP Connector

## Endpoint

```text
https://talent.skarion.com/api/mcp
```

The endpoint uses MCP Streamable HTTP-style JSON-RPC and a separate `mcp_live_*` bearer key. MCP credentials are unrelated to browser-extension keys, public REST keys, AI-provider keys, or candidate portal tokens.

## Create a key

Managers and admins can open `/account/mcp-keys`, create a named key, select scopes, and copy the plaintext key once. TalentOS stores only a SHA-256 hash. Revoke a key from the same page.

Example client configuration:

```json
{
  "mcpServers": {
    "talentos": {
      "url": "https://talent.skarion.com/api/mcp",
      "headers": {
        "Authorization": "Bearer mcp_live_COPY_KEY_HERE"
      }
    }
  }
}
```

### Claude Desktop with `mcp-remote`

Claude Desktop should force the Streamable HTTP transport. Without the
explicit transport flag, `mcp-remote` may try SSE after an application-level
JSON-RPC error, but this endpoint is HTTP-only.

```json
{
  "mcpServers": {
    "talentos": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://talent.skarion.com/api/mcp",
        "--transport",
        "http",
        "--header",
        "Authorization: Bearer ${TALENTOS_MCP_KEY}"
      ],
      "env": {
        "TALENTOS_MCP_KEY": "mcp_live_COPY_KEY_HERE"
      }
    }
  }
}
```

## Application engineer apply work from a chat

1. A manager or admin opens `/account/mcp-keys` and creates a key **named with the AE's TalentOS email**. Keep the default read scopes and add `mcp:applications:stage`, `mcp:applications:comment` and `mcp:worker:dispatch`. Use one key per AE.
2. Connect the chat client to the endpoint with that key, using whichever of these the AE has:
   - **claude.ai or the Claude app:** Customize > Connectors > Add custom connector. Enter the endpoint URL, choose **No sign-in**, and under **Request headers** add `authorization` with the value `Bearer mcp_live_...`. Request headers are in beta, so the section may not appear for every account.
   - **Claude Code:** `claude mcp add --transport http talentos https://talent.skarion.com/api/mcp --header "Authorization: Bearer mcp_live_..."`
   - **Claude Desktop:** the `mcp-remote` configuration above.
3. The AE signs in to TalentOS in their browser, so the résumé links open.

Things the AE can say:

- "Show me my next 10 tickets to apply." (`get_apply_queue`)
- "Show the queue for <candidate name>."
- "I submitted the <company> one. The page said application received." (`mark_applied`)
- "That posting is closed." (`change_application_stage`)
- "The form asks about relocation. Answer yes." (`record_ticket_answer`)

For a form question, Claude reads `get_ticket_answers` first and asks the AE about anything it does not cover. A saved reply stays on that ticket. To reuse an answer on other applications, approve it in TalentOS.

**AE Queue.** The stored stages `ready_for_application` and `grunter_apply` are one queue. `get_apply_queue` and `list_applications` report both as `AE Queue`, with tags such as `Muse stuck`, `Easy Apply` or `waiting for lab worker`. Asking `list_applications` for either stored value, `AE Queue` or `ae_queue` returns the whole queue. Stage changes still take and write the stored values.

`mark_applied` records a submission the AE has already made; it does not submit anything. It accepts only reviewed tickets (on the AE Queue) with an approved résumé PDF, and records the AE named on the key. Tickets in the Muse Apply Queue are not listed, and the apply tools and stage changes refuse them.

The skill in `.claude/skills/talentos-apply-desk` holds the working rules for a chat on this connector.

## Lab worker from a chat

- "Send the <company> ticket to the lab worker." (`send_to_lab_worker`)
- "Where is the <company> one?" (`get_lab_worker_status`)
- "For that question, answer yes." (`answer_lab_worker_question`)

Legacy `send_to_lab_worker` now returns a single revision-bound link for staff confirmation or a refusal. It cannot dispatch directly or hand a ticket over from another queue. Apply tools require a key mapped to an active operator with access to the ticket. Use the existing staff dashboard for exceptions.


## Current tools

- `get_apply_queue`
- `mark_applied`
- `send_to_lab_worker`
- `get_lab_worker_status`
- `answer_lab_worker_question`
- `get_ticket_answers`
- `record_ticket_answer`
- `list_active_candidates`
- `list_recent_jobs`
- `get_candidate_base_resumes`
- `list_applications`
- `get_daily_ae_summary`
- `get_ai_pipeline_status`
- `create_application`
- `rank_jobs_for_candidate`
- `find_duplicate_applications`
- `find_missing_sharepoint_exports`
- `change_application_stage`
- `retry_application_workflow`

`create_application` is idempotent, requires candidate/job/base-resume IDs, starts at `in_ai_pipeline`, and never marks a job applied. It returns the existing record for a duplicate candidate/job or idempotency key.

`rank_jobs_for_candidate` compares fresh, unlogged jobs against every available base resume and returns the winning resume, score, and evidence terms. It is a deterministic prefilter intended to give an external model a smaller, explainable candidate set.

`change_application_stage` accepts `screening`, `interview`, `offer`, `rejected`, `withdrawn`, `on_hold` and `closed`, and writes `application_stage_history`. Earlier stages move in the TalentOS pages or through `mark_applied`. Workflow retries call the existing application workflow service. SharePoint audits look for a created SharePoint export on applied or later-stage applications.

## Scopes

Read scopes include candidate, resume, job, matching, application, analytics, workflow, and email access. Write scopes are separate for application creation, assignment, stage changes, comments, workflow retry, and resume regeneration. Grant read-only scopes to exploratory agents and add write scopes only to trusted automation clients.

## Audit and safety

Every authenticated tool call writes to `mcp_audit_events` with request ID, tool, action, scopes, result, duration, and relevant entity IDs. Secrets and resume/email bodies are not written to the audit log. The connector does not expose SQL execution or raw credentials.

## Next implementation slice

The next tools should reuse the existing application workflow service rather than inserting workflow rows directly:

1. `rank_jobs_for_candidate` with base-resume evidence and freshness scoring.
2. `create_application_from_match` with selected base resume and owner.
3. `retry_application_workflow` and `get_workflow_result`.
4. Duplicate, SharePoint-export, and missing-tailored-resume audits.
5. Stage-change and note tools with explicit confirmation and stage-history writes.

All bulk tools should require an idempotency key, return per-record results, and enforce active-candidate, fresh-job, duplicate, and canonical `application_stage` rules server-side.
