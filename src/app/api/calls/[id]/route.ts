// GET /api/calls/{id} -> transcript, minutes and action items. Hidden calls are a 404.
import { NextResponse } from "next/server";
import { isCallAdmin, visibleCallsSql } from "@/lib/calls/access";
import { query, queryOne } from "@/server/db/neon";
import { PRIVATE_HEADERS, auditCall, callNotFound, isUuid, requireCallViewer } from "../_shared";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const { response, viewer, context } = await requireCallViewer();
  if (response) return response;
  if (!isUuid(params.id)) return callNotFound();

  const admin = isCallAdmin(viewer);
  const visible = visibleCallsSql(viewer, "r", 2);
  const call = await queryOne<Record<string, any>>(
    `SELECT r.id, r.title, r.started_at, r.duration_ms, r.processing_state, r.candidate_id, c.name AS candidate_name,
        r.attendees, r.audio_object_key IS NOT NULL AS has_audio
      ${admin ? `, r.kind, r.match_state, r.match_reason, r.processing_error, r.sharepoint_url,
        r.proposed_candidate_id, pc.name AS proposed_candidate_name, r.category, r.proposed_category` : ""}
     FROM call_records r
     LEFT JOIN candidates c ON c.id = r.candidate_id
     ${admin ? "LEFT JOIN candidates pc ON pc.id = r.proposed_candidate_id" : ""}
     WHERE r.id = $1::uuid AND ${visible.sql}`,
    [params.id, ...visible.params],
  );
  if (!call) return callNotFound();

  const [segments, minutes, actions, emails] = await Promise.all([
    query<Record<string, any>>(
      `SELECT segment_id, start_ms, end_ms, speaker, language, final_text, english_text, needs_review
        ${admin ? ", hypotheses" : ""}
       FROM call_segments WHERE call_id = $1::uuid ORDER BY start_ms, segment_id`,
      [params.id],
    ),
    queryOne<Record<string, any>>(
      "SELECT overview, points, decisions, open_questions FROM call_minutes WHERE call_id = $1::uuid",
      [params.id],
    ),
    query<Record<string, any>>(
      `SELECT id, description, owner_text, due_text, segment_id, state FROM call_action_items
       WHERE call_id = $1::uuid ${admin ? "" : "AND state <> 'dismissed'"} ORDER BY position`,
      [params.id],
    ),
    admin
      ? query<Record<string, any>>(
          "SELECT recipient, state, attempts, error, sent_at FROM call_emails WHERE call_id = $1::uuid ORDER BY created_at",
          [params.id],
        )
      : Promise.resolve([] as Record<string, any>[]),
  ]);

  await auditCall(context, "call_viewed", { callId: params.id });

  // Fields are listed one by one so a new column never reaches non-admins by accident.
  return NextResponse.json({
    isAdmin: admin,
    call: {
      id: call.id,
      title: call.title,
      startedAt: call.started_at,
      durationMs: Number(call.duration_ms),
      processingState: call.processing_state,
      candidateId: call.candidate_id,
      candidateName: call.candidate_name,
      attendees: call.attendees ?? [],
      hasAudio: Boolean(call.has_audio),
      ...(admin && {
        kind: call.kind,
        matchState: call.match_state,
        matchReason: call.match_reason,
        processingError: call.processing_error,
        sharepointUrl: call.sharepoint_url,
        proposedCandidateId: call.proposed_candidate_id,
        proposedCandidateName: call.proposed_candidate_name,
        category: call.category,
        proposedCategory: call.proposed_category,
      }),
    },
    segments: segments.map((s) => ({
      segmentId: s.segment_id,
      startMs: Number(s.start_ms),
      endMs: Number(s.end_ms),
      speaker: s.speaker,
      language: s.language,
      finalText: s.final_text,
      englishText: s.english_text,
      needsReview: s.needs_review,
      ...(admin && { hypotheses: s.hypotheses }),
    })),
    minutes: minutes
      ? { overview: minutes.overview, points: minutes.points, decisions: minutes.decisions, openQuestions: minutes.open_questions }
      : null,
    actionItems: actions.map((a) => ({
      id: a.id,
      description: a.description,
      owner: a.owner_text,
      due: a.due_text,
      segmentId: a.segment_id,
      state: a.state,
    })),
    ...(admin && {
      emails: emails.map((e) => ({ recipient: e.recipient, state: e.state, attempts: e.attempts, error: e.error, sentAt: e.sent_at })),
    }),
  }, { headers: PRIVATE_HEADERS });
}
