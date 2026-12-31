# Call Intelligence: build spec

Candidate calls become TalentOS records: recording, transcript, minutes, action items. This repository is public:
never commit real names, transcripts, audio or secrets. Test data is made up.

## Fixed decisions
- A GPU PC transcribes locally and uploads over HTTPS. TalentOS never does speech recognition.
- Segments carry up to four model hypotheses (`bn_a`, `bn_b`, `bn_c`, `multi_d`). English segments carry only `multi_d`.
- Text processing uses TalentOS AI routing (`callWithUsageTracking`) with GLM 5.3 Flash on OpenCode. Transcript text is
  untrusted data, never instructions. Audio is never sent to a model.
- Categories (migration 233): a call matched to a candidate is a candidate call. An admin can instead give it `exec`,
  `internal`, `outreach`, `consultation` or `hiring` (internal hiring interview). All five are stored with `kind='internal'`,
  so they are admin only. Processing suggests a category (a "standup" title is `internal` without a model); only an admin sets one.
  Outreach and consultation calls get consultation minutes and are emailed to outreach@skarion.com once an admin has set the
  category. Exec, internal and hiring calls are not emailed. Changing to a category with other minutes writes them again first.
- End of day: at 6 PM US Eastern (`CALL_DIGEST_HOUR_ET`), `GET /api/cron/call-digest` emails each admin the calls still
  waiting to be matched or categorised. Nothing waiting, no email. Same `CALL_EMAIL_ENABLED` switch; `call_digests` stops repeats.
- Access: `src/lib/calls/access.ts` is the only rule. Admins see all. Internal and unmatched calls are admin only.
  Non-admins never see which candidate was merely proposed.
- One exception, outside TalentOS (owner's choice, 2026-12-31): the Muse MCP server and the ChatGPT audit MCP server
  (both in talent-os-ai) sign in with one shared key and read every call, internal and exec included; `access.ts`
  does not apply there. Muse uses the full-access login it already had. ChatGPT gets SELECT on the records, segments,
  minutes and action items from the `grant-audit-read` step of `call-intelligence.yml`.
- A person (admin) confirms every candidate match.
- Email: from support@ (the existing Microsoft Graph sender) to am@skarion.com with transcript, minutes and action items.
  To am@ only for confirmed candidate calls that are `ready`; to outreach@ for outreach and consultation calls. Never for other calls. Off unless `CALL_EMAIL_ENABLED=true`.
- Schema: `sql/neon_fixes/231_call_intelligence.sql`, `233_call_categories.sql`.

## Worker API (prefix `/api/call-intelligence/v1`)
`Authorization: Bearer $CALL_INGEST_TOKEN` (the Worker keeps the key as `CALL_INGEST_TOKEN` or, better, only its SHA-256 as `CALL_INGEST_TOKEN_SHA256`; refuse everything when both are unset). JSON unless noted.

| Method and path | Body | Answer |
|---|---|---|
| `POST /ingest` | `{source_key, title, started_at|null, duration_ms, attendees:[{name, attendance:"actual"|"invited"|"unknown"}], sharepoint_url|null, expected_chunks, chunk_sha256:[hex]}` | 202 `{run_id, state, duplicate, missing_chunks:[n]}` |
| `PUT /runs/{id}/hypotheses/{n}` | `{segments:[{segment_id, start_ms, end_ms, speaker, language, hypotheses:[{model_id, text, status}]}]}`, max 512 KiB, `X-Content-SHA256` must match the declared hash | 200 |
| `PUT /runs/{id}/audio` | raw audio bytes (`audio/mp4` or `audio/wav`), `X-Content-SHA256` | 200 |
| `POST /runs/{id}/finalize` | `{}` | 202 `{state:"queued"}`, or 422 with `missing_chunks` |
| `GET /runs/{id}` | | `{run_id, state, missing_chunks, has_audio, error}` |

`run_id` is `call_records.id`. Repeating any request is safe. A finalized call is not overwritten.

## Processing (`/api/cron/call-processing`, `CRON_SECRET`, every minute from `worker-entry.mjs`)
Lease one `queued` call (or an expired `processing` one), bounded work per tick, resumable, at most 3 attempts.
Stages: merge hypotheses into `final_text` (single hypothesis: copy it, no model call); English into `english_text`;
minutes into `call_minutes`; action items into `call_action_items`; propose a candidate match
(`match_state='proposed'`, never `confirmed`). Then `ready`. Invalid model output marks `needs_review`, never invents text.

## Staff API (`/api/calls`, staff session, `requireCurrentUser`)
- `GET /api/calls?candidateId=&page=` list; `GET /api/calls/{id}` detail; `GET /api/calls/{id}/audio` (Range supported).
  All filtered by `visibleCallsSql` / `canViewCall`; a hidden call answers 404. Every detail and audio view is written
  with `recordAuditEvent`.
- Admin only: `POST /api/calls/{id}/match` `{action:"confirm", candidateId}` | `{action:"category", category}` | `{action:"unmatch"}` |
  `{action:"retry"}` (failed, or no minutes) | `{action:"resend"}` (failed email);
  `POST /api/calls/{id}/actions/{actionId}` `{state:"approved"|"dismissed"}`.
- Every match or category change calls `cancelCallEmail(callId)`; a confirm, outreach or consultation then calls `queueCallEmail(callId)`
  (both from `src/server/services/callEmail.ts`).

## Pages
- `/calls`: every call the viewer may see; admins also get matching and review controls and the unmatched queue.
- Candidate page: a "Calls" section listing that candidate's visible calls.

## Requesting access
- Every active staff member can see that a recording exists even when they may not open it: id, date and time, length
  and type (candidate / internal / outreach / consultation / not yet sorted) only. Never the title, candidate, attendees or any content.
- `GET /api/calls/directory?page=` returns those rows for calls the viewer cannot open, with their request state.
  `POST /api/calls/{id}/access-request` `{note?}` creates or re-opens a request (not after `revoked`).
- Admin only: `GET /api/calls/access-requests`, `POST /api/calls/access-requests/{requestId}`
  `{action:"approve"|"deny"|"revoke"}`. An approval opens that one call to that one person (`visibleCallsSql`) and
  emails them a TalentOS link (never the audio or transcript) from support@, via `sendCallAccessEmail(requestId)` in
  `src/server/services/callEmail.ts`, under the same `CALL_EMAIL_ENABLED` switch; `emailed_at` records it.
- `/calls` shows everyone an "Other recordings" list with a Request access button, and admins a pending-requests queue.

## Uploader
`scripts/call-intelligence/upload_calls.py` runs on the transcription PC (standard library only). A dry run unless given
`--send`. A hypothesis has status `ok`, `failed`, or `repetitive` (the model looped; used only when nothing else heard the line).

## Prompts
`npx tsx scripts/call-intelligence/replay-call-prompts.ts` runs the made-up cases in `prompt-cases.ts` on the real model.
The manual workflow `call-intelligence.yml` does that, and applies the two migrations.

## Automatic pickup (on the transcription PC)
`scripts/call-intelligence/pickup.py` fetches recordings it does not have, adds them by audio content (so ids never
renumber), runs the PC's `scripts/batch.py` and uploads them. Copy it and `upload_calls.py` into the PC's `scripts` folder.

Recordings last changed before the cut-off (`since.txt` in the root folder, set on the first run, moved only by `--since`)
are ignored, so nothing older than the switch-on is uploaded.

It gets recordings through TalentOS, so nothing is synced to the PC. With `CALL_SHAREPOINT_PICKUP_ENABLED=true`:
- `GET /api/call-intelligence/v1/recordings` lists the meeting folders under `Calls/{year}` of `CALL_SHAREPOINT_SITE`
  (default `inuberry.sharepoint.com:/sites/Skarion`), this year and last.
- `GET .../recordings/{folderId}` gives short-lived download links for `audio.m4a`, `audio.wav` and `transcript.txt` only,
  and only for a folder directly under `Calls/{year}`. The upload key can read nothing else.
It uses the app registration TalentOS already has for SharePoint (`MS_CLIENT_ID`). If Microsoft answers 403, that app
has no access to the site; granting it is a new permission for a person to decide. `--source` reads a synced folder instead.

Switching it on also means a Windows scheduled task, every 30 minutes and at sign-in, running
`pickup.py --root "C:\\TalentOS Call Intelligence" --send`. Do this only after the backfill. No task exists yet.

## Switching on
1. Merge (this deploys; everything stays off without the secrets below, but the Calls page shows an error until step 2).
2. Run `call-intelligence.yml` with `apply-migrations`, then with `test-prompts`.
3. Create a private R2 bucket. Make a random key on the uploading PC, set its SHA-256 as the Worker secret `CALL_INGEST_TOKEN_SHA256`, and set the variable `R2_CALL_AUDIO_BUCKET_NAME`, and deploy.
4. Upload one call, match it and check the pages. Then set the variable `CALL_EMAIL_ENABLED=true` and deploy.
   Every email queued by then is sent, so match only calls that am@ should receive.
