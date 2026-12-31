// Turns uploaded hypotheses into a transcript, English text, minutes, action items and
// a proposed candidate. One call per tick; every finished step is stored, so a later
// tick resumes where this one stopped.
import type { z } from "zod";
import { assertNotTruncated, callWithUsageTracking, classifyAiErrorCode } from "@/lib/ai/routing";
import { textOf } from "@/lib/ai/provider";
import { execute, query, queryOne } from "@/server/db/neon";
import { proposeCandidate, type Attendee, type NamedCandidate } from "@/lib/calls/matchProposal";
import { categoryFromTitle, isOutreach, wrongStyleSql } from "@/lib/calls/categories";
import {
  CATEGORY_JSON_SCHEMA, CATEGORY_SYSTEM, categorySchema, CONSULTATION_MINUTES_SYSTEM, MERGE_JSON_SCHEMA, MERGE_SYSTEM, mergeSchema, MINUTES_JSON_SCHEMA, MINUTES_SYSTEM, minutesSchema, parseModelJson,
  supportedShare, TRANSLATE_JSON_SCHEMA, TRANSLATE_SYSTEM, translateSchema,
} from "@/lib/calls/prompts";

export const CALL_AUTOMATIONS = {
  merge: "call_transcript_merge",
  translate: "call_translation",
  minutes: "call_minutes",
} as const;

const MAX_ATTEMPTS = 3;
const BATCH_SEGMENTS = 40;
// Bengali script costs several tokens a word, so a batch stays well inside the answer limit.
const BATCH_CHARS = 4_000;
const MAX_MINUTES_CHARS = 200_000;
// Enough of the start to tell what kind of call it is.
const CATEGORY_CHARS = 6_000;
// No new model call starts after this, so a tick ends well within the lease.
const START_BUDGET_MS = 25_000;
// Minutes read the whole call at once and take longest, so they start only in a fresh tick.
const MINUTES_START_MS = 5_000;
const MINUTES_TIMEOUT_MS = 65_000;

interface Call { id: string; title: string; attendees: Attendee[]; attempts: number }
interface Hypothesis { model_id: string; text: string; status: string }
interface Segment {
  segment_id: string; speaker: string; language: string; hypotheses: Hypothesis[];
  final_text: string | null; english_text: string | null;
}

async function claimCall() {
  await execute(
    `UPDATE call_records SET processing_state = 'failed', processing_error = 'Processing stopped repeatedly.', lease_until = NULL, updated_at = now()
      WHERE processing_state = 'processing' AND lease_until < now() AND attempts >= $1`, [MAX_ATTEMPTS]);
  return queryOne<Call>(
    `UPDATE call_records SET processing_state = 'processing', attempts = attempts + 1, lease_until = now() + interval '5 minutes', updated_at = now()
      WHERE id = (SELECT id FROM call_records
                   WHERE (processing_state = 'queued' AND (lease_until IS NULL OR lease_until < now()))
                      OR (processing_state = 'processing' AND lease_until < now())
                   ORDER BY updated_at FOR UPDATE SKIP LOCKED LIMIT 1)
     RETURNING id, title, attendees, attempts`);
}

/** Null when the model answered, but not in the required shape. Other failures throw. */
async function askModel<T>(
  automationId: string, system: string, input: unknown, schema: z.ZodType<T>, responseSchema: Record<string, unknown>, timeoutMs = 45_000,
): Promise<{ output: T; model: string } | null> {
  try {
    const { result, providerName, model } = await callWithUsageTracking(automationId,
      { privatePayload: true, maxProviderAttempts: 2, signal: AbortSignal.timeout(Math.max(80_000, timeoutMs + 25_000)) }, async (provider) => {
        const response = await provider.send({
          system, tools: [], temperature: 0, maxTokens: 8000, timeoutMs, responseSchema,
          messages: [{ role: "user", content: [{ type: "text", text: JSON.stringify(input) }] }],
        });
        assertNotTruncated(response, automationId);
        return parseModelJson(schema, textOf(response.content));
      });
    return { output: result, model: model ?? providerName };
  } catch (error) {
    if ((error as { errorCode?: string }).errorCode === "invalid_output" || classifyAiErrorCode(error) === "invalid_output") return null;
    throw error;
  }
}

function batch<T>(items: T[], size: (item: T) => number): T[] {
  const out: T[] = [];
  let chars = 0;
  for (const item of items.slice(0, BATCH_SEGMENTS)) {
    chars += size(item);
    if (out.length && chars > BATCH_CHARS) break;
    out.push(item);
  }
  return out;
}

const looping = (h: Hypothesis) => h.status === "repetitive";

/** A model stuck repeating itself counts only when no other model heard anything. */
function usable(segment: Segment) {
  const heard = segment.hypotheses.filter((h) => h.text.trim() && !/fail|error|timeout|skip/i.test(h.status));
  const steady = heard.filter((h) => !looping(h));
  return steady.length ? steady : heard;
}

/** The general model's wording when it has one. Always a hypothesis, never new text. */
const fallbackText = (hypotheses: Hypothesis[]) =>
  (hypotheses.find((h) => h.model_id === "multi_d") ?? hypotheses[0])?.text ?? "";

function saveText(callId: string, column: "final_text" | "english_text", rows: Array<{ segment_id: string; text: string; needs_review: boolean }>) {
  return execute(
    `UPDATE call_segments s SET ${column} = v.text, needs_review = s.needs_review OR v.needs_review
       FROM jsonb_to_recordset($2::jsonb) AS v(segment_id text, text text, needs_review boolean)
      WHERE s.call_id = $1::uuid AND s.segment_id = v.segment_id`, [callId, JSON.stringify(rows)]);
}

/** One step of merging. Segments that need no model are all settled at once. */
async function mergeStep(callId: string, pending: Segment[]) {
  const plain: Array<{ segment_id: string; text: string; needs_review: boolean }> = [];
  const disputed: Segment[] = [];
  for (const segment of pending) {
    const texts = new Set(usable(segment).map((h) => h.text.trim()));
    if (texts.size > 1) disputed.push(segment);
    else plain.push({ segment_id: segment.segment_id, text: [...texts][0] ?? "", needs_review: texts.size === 0 || usable(segment).every(looping) });
  }
  if (plain.length) return saveText(callId, "final_text", plain);

  const items = batch(disputed, (s) => usable(s).reduce((sum, h) => sum + h.text.length, 0));
  const answer = await askModel(CALL_AUTOMATIONS.merge, MERGE_SYSTEM, {
    segments: items.map((s) => ({ segment_id: s.segment_id, hypotheses: usable(s).map(({ model_id, text }) => ({ model_id, text })) })),
  }, mergeSchema, MERGE_JSON_SCHEMA);
  const merged = new Map(answer?.output.segments.map((s) => [s.segment_id, s]));
  return saveText(callId, "final_text", items.map((s) => {
    const hypotheses = usable(s);
    const line = merged.get(s.segment_id);
    const longest = Math.max(...hypotheses.map((h) => h.text.length));
    // An empty or much longer line, or one made of words nobody heard, is not a reconciliation.
    const accepted = line && line.text.trim() && line.text.length <= longest * 1.5 + 40
      && supportedShare(line.text, hypotheses.map((h) => h.text)) >= 0.6;
    return accepted
      ? { segment_id: s.segment_id, text: line.text.trim(), needs_review: line.needs_review }
      : { segment_id: s.segment_id, text: fallbackText(hypotheses), needs_review: true };
  }));
}

async function translateStep(callId: string, pending: Segment[]) {
  const plain = pending.filter((s) => s.language === "en" || !s.final_text?.trim())
    .map((s) => ({ segment_id: s.segment_id, text: s.final_text ?? "", needs_review: false }));
  if (plain.length) return saveText(callId, "english_text", plain);

  const items = batch(pending, (s) => s.final_text!.length);
  const answer = await askModel(CALL_AUTOMATIONS.translate, TRANSLATE_SYSTEM, {
    segments: items.map((s) => ({ segment_id: s.segment_id, text: s.final_text })),
  }, translateSchema, TRANSLATE_JSON_SCHEMA);
  const translated = new Map(answer?.output.segments.map((s) => [s.segment_id, s.text.trim()]));
  return saveText(callId, "english_text", items.map((s) => {
    const text = translated.get(s.segment_id) ?? "";
    return { segment_id: s.segment_id, text, needs_review: !text };
  }));
}

/** What kind of call the row says it is, and whether any minutes were written for another kind. */
interface Sorting { kind: string; category: string | null; proposed_category: string | null; has_minutes: boolean; wrong_style: boolean }

function readSorting(callId: string) {
  return queryOne<Sorting>(
    `SELECT r.kind, r.category, r.proposed_category, m.call_id IS NOT NULL AS has_minutes,
            COALESCE(${wrongStyleSql("r")}, FALSE) AS wrong_style
       FROM call_records r LEFT JOIN call_minutes m ON m.call_id = r.id WHERE r.id = $1::uuid`, [callId]);
}

/** Suggests a category. An admin decides. */
async function suggestCategory(call: Call, segments: Segment[]) {
  let category: string | null = categoryFromTitle(call.title);
  if (!category) {
    let chars = 0;
    const start: Array<{ speaker: string; text: string }> = [];
    for (const s of segments) {
      const text = s.english_text || s.final_text || "";
      if (!text) continue;
      chars += text.length;
      if (chars > CATEGORY_CHARS && start.length) break;
      start.push({ speaker: s.speaker, text: text.slice(0, CATEGORY_CHARS) });
    }
    if (start.length) {
      const answer = await askModel(CALL_AUTOMATIONS.minutes, CATEGORY_SYSTEM, { title: call.title, transcript: start },
        categorySchema, CATEGORY_JSON_SCHEMA);
      category = answer?.output.category ?? null;
    }
  }
  await execute(`UPDATE call_records SET proposed_category = $2 WHERE id = $1::uuid AND proposed_category IS NULL`,
    [call.id, category ?? "unsure"]);
}

async function writeMinutes(call: Call, segments: Segment[], consultation: boolean) {
  const transcript: Array<{ segment_id: string; speaker: string; text: string }> = [];
  let chars = 0;
  let cut = false;
  for (const s of segments) {
    const text = s.english_text || s.final_text || "";
    if (!text) continue;
    chars += text.length;
    if (chars > MAX_MINUTES_CHARS) { cut = true; break; }
    transcript.push({ segment_id: s.segment_id, speaker: s.speaker, text });
  }
  // Nothing was said: there is nothing to summarise and nothing to make up.
  const answer = transcript.length
    ? await askModel(CALL_AUTOMATIONS.minutes, consultation ? CONSULTATION_MINUTES_SYSTEM : MINUTES_SYSTEM, { title: call.title, transcript }, minutesSchema, MINUTES_JSON_SCHEMA, MINUTES_TIMEOUT_MS)
    : null;
  const minutes = answer?.output;
  const known = new Set(transcript.map((s) => s.segment_id));
  const overview = minutes ? `${minutes.overview}${cut ? "\n\nThese minutes cover only the first part of the call." : ""}` : "";
  await execute(
    `WITH written AS (
       INSERT INTO call_minutes (call_id, overview, points, decisions, open_questions, model, style)
       VALUES ($1::uuid, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6, $8)
       ON CONFLICT (call_id) DO NOTHING RETURNING call_id
     )
     INSERT INTO call_action_items (call_id, position, description, owner_text, due_text, segment_id)
     SELECT written.call_id, a.position, a.description, a.owner, a.due, a.segment_id
       FROM written, jsonb_to_recordset($7::jsonb) AS a(position int, description text, owner text, due text, segment_id text)`,
    [call.id, overview, JSON.stringify(minutes?.points ?? []), JSON.stringify(minutes?.decisions ?? []),
      JSON.stringify(minutes?.open_questions ?? []), answer?.model ?? null,
      JSON.stringify((minutes?.action_items ?? []).map((a, i) => ({
        ...a, position: i + 1, segment_id: a.segment_id && known.has(a.segment_id) ? a.segment_id : null,
      }))), consultation ? "consultation" : "team"]);
  if (!minutes) {
    await execute(`UPDATE call_records SET processing_error = $2 WHERE id = $1::uuid`,
      [call.id, transcript.length ? "needs_review: minutes were not written" : "needs_review: no speech was found"]);
  }
}

/** Minutes written for another kind of call are written again. Their action items go with them. */
function dropMinutes(callId: string) {
  return execute(
    `WITH gone AS (DELETE FROM call_minutes WHERE call_id = $1::uuid RETURNING call_id)
     DELETE FROM call_action_items a USING gone WHERE a.call_id = gone.call_id`, [callId]);
}

async function proposeMatch(call: Call) {
  const candidates = await query<NamedCandidate>(`SELECT id, name FROM candidates`);
  const proposal = proposeCandidate(candidates, call.title, call.attendees);
  if (!proposal) return;
  // Only ever a proposal, and never over a decision a person has made.
  await execute(
    `UPDATE call_records SET match_state = 'proposed', proposed_candidate_id = $2::uuid, match_reason = $3, updated_at = now()
      WHERE id = $1::uuid AND match_state = 'unmatched' AND kind = 'unknown' AND reviewed_at IS NULL`,
    [call.id, proposal.candidateId, proposal.reason]);
}

export async function runCallProcessing() {
  const call = await claimCall();
  if (!call) return { status: "idle" as const };
  const started = Date.now();
  let progressed = false;
  let waiting = false;
  try {
    while (!waiting && Date.now() - started < START_BUDGET_MS) {
      const segments = await query<Segment>(
        `SELECT segment_id, speaker, language, hypotheses, final_text, english_text FROM call_segments
          WHERE call_id = $1::uuid ORDER BY start_ms, segment_id`, [call.id]);
      const unmerged = segments.filter((s) => s.final_text === null);
      const untranslated = segments.filter((s) => s.english_text === null);
      if (unmerged.length) await mergeStep(call.id, unmerged);
      else if (untranslated.length) await translateStep(call.id, untranslated);
      else {
        const sorting = await readSorting(call.id);
        if (!sorting || sorting.proposed_category === null) await suggestCategory(call, segments);
        else if (sorting.wrong_style) await dropMinutes(call.id);
        else if (!sorting.has_minutes) {
          if (Date.now() - started > MINUTES_START_MS) waiting = true;
          else {
            const category = sorting.category ?? (sorting.kind === "unknown" ? sorting.proposed_category : null);
            await writeMinutes(call, segments, isOutreach(category));
          }
        } else {
          await proposeMatch(call);
          // An admin may have changed the category a moment ago: then the next tick writes the minutes again.
          const { rowCount } = await execute(
            `UPDATE call_records r SET processing_state = 'ready', lease_until = NULL, updated_at = now()
              WHERE r.id = $1::uuid AND r.processing_state = 'processing'
                AND NOT EXISTS (SELECT 1 FROM call_minutes m WHERE m.call_id = r.id AND ${wrongStyleSql("r")})`, [call.id]);
          if (rowCount) return { status: "ready" as const, callId: call.id };
          break;
        }
      }
      progressed = true;
    }
    // Out of time, not failing: the attempt count starts again.
    await execute(
      `UPDATE call_records SET processing_state = 'queued', attempts = 0, lease_until = NULL, updated_at = now()
        WHERE id = $1::uuid AND processing_state = 'processing'`, [call.id]);
    return { status: "continuing" as const, callId: call.id };
  } catch (error) {
    const attempts = progressed ? 1 : call.attempts;
    const failed = attempts >= MAX_ATTEMPTS;
    // A code only: provider messages may repeat what was sent.
    const code = classifyAiErrorCode(error) ?? "unexpected_error";
    console.error(`[call-processing] ${call.id} attempt ${attempts} failed: ${code}`);
    await execute(
      `UPDATE call_records SET processing_state = $2, processing_error = $3, attempts = $4,
              lease_until = CASE WHEN $2 = 'queued' THEN now() + interval '2 minutes' END, updated_at = now()
        WHERE id = $1::uuid AND processing_state = 'processing'`,
      [call.id, failed ? "failed" : "queued", `Processing failed (${code}).`, attempts]);
    return { status: failed ? "failed" as const : "retry" as const, callId: call.id };
  }
}
