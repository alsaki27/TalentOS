// src/app/api/notifications/route.ts
// GET  -> legacy dashboard stats (no params) OR notification list (with pagination)
// POST -> create a notification (internal use)

import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserContext, requireCurrentUser, CANDIDATE_JOB_REVIEW_ROLES } from "@/lib/auth";
import { query, queryOne } from "@/server/db/neon";
import { AI_NOTICE_PREFIX, aiNoticeEntitySql, aiNoticeMembership, deliverAiApplyStaffNotices } from "@/server/services/aiApplyStaffNotifications";
import { candidateTeamEligibleSql } from "@/server/services/candidateApplicationTeam";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const context = await getCurrentUserContext();
  if (!context) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  const url = new URL(req.url);
  const page = url.searchParams.get("page");

  // Legacy mode: no pagination params -> return queue/follow-up stats (NavBar badges)
  if (!page) {
    const today = new Date().toISOString().slice(0, 10);

    const queueItems = await query(
      `SELECT id, assigned_to, assigned_to_user_id, assignment_due_at, review_status, priority
       FROM applications WHERE status IN ('assigned', 'stacked', 'in_progress')`
    );

    const visibleQueue = context.profile.role === "application_engineer"
      ? (queueItems ?? []).filter((item: any) => (
        item.assigned_to_user_id === context.profile.user_id
        || item.assigned_to === context.profile.display_name
        || item.assigned_to === context.profile.email
      ))
      : (queueItems ?? []);

    const dueFollowUps = await query(
      `SELECT id, assigned_to, assigned_to_user_id
       FROM applications WHERE follow_up_at IS NOT NULL AND follow_up_at <= $1`,
      [today]
    );

    const visibleFollowUps = context.profile.role === "application_engineer"
      ? (dueFollowUps ?? []).filter((item: any) => (
        item.assigned_to_user_id === context.profile.user_id
        || item.assigned_to === context.profile.display_name
        || item.assigned_to === context.profile.email
      ))
      : (dueFollowUps ?? []);

    // Feeds the NavBar's /inbox badge - reuses this same 60s-polled legacy
    // endpoint rather than adding a second timer just for one more number.
    const inboxRow = await queryOne<{ pending_approvals: number; needs_reply: number }>(
      `SELECT
         COUNT(*) FILTER (WHERE ai.type = 'status_change_approval'
                               AND ai.application_id IS NOT NULL
                               AND ai.proposed_status IS NOT NULL
                               AND approval_app.status IS DISTINCT FROM ai.proposed_status)::int AS pending_approvals,
         COUNT(*) FILTER (WHERE ai.type = 'needs_reply')::int AS needs_reply
       FROM action_items ai
       LEFT JOIN applications approval_app ON approval_app.id = ai.application_id
       WHERE ai.status IN ('open', 'in_progress')`
    );

    // Match Review Queue access; AE application/follow-up counts above
    // retain their existing owner scope.
    let reviewQueuePending = 0;
    if (CANDIDATE_JOB_REVIEW_ROLES.includes(context.profile.role)) {
      const reviewRow = await queryOne<{ count: number }>(
        "SELECT COUNT(*)::int AS count FROM candidate_job_review_queue WHERE status = 'pending'",
      ).catch(() => null);
      reviewQueuePending = reviewRow?.count ?? 0;
    }

    return NextResponse.json({
      queue: {
        total: visibleQueue.length,
        overdue: visibleQueue.filter((item: any) => item.assignment_due_at && item.assignment_due_at <= today).length,
        urgent: visibleQueue.filter((item: any) => item.priority === "urgent").length,
        pendingReview: visibleQueue.filter((item: any) => item.review_status === "pending").length,
      },
      followUps: {
        due: visibleFollowUps.length,
      },
      inbox: {
        pendingApprovals: inboxRow?.pending_approvals ?? 0,
        needsReply: inboxRow?.needs_reply ?? 0,
      },
      candidateJobReview: {
        pending: reviewQueuePending,
      },
    });
  }

  // New notification list mode
  const pageNum = Math.max(1, parseInt(page ?? "1", 10) || 1);
  const pageSize = Math.min(50, Math.max(1, parseInt(url.searchParams.get("pageSize") || "20", 10) || 20));
  const type = url.searchParams.get("type") || "";
  const unreadOnly = url.searchParams.get("unread") === "1";

  const userId = context.profile.user_id;
  const candidates = await aiNoticeMembership(userId);
  if (candidates.length) await deliverAiApplyStaffNotices({recipient:userId, candidates});
  // Reassignment and team-role changes hide even previously delivered candidate-specific notices.
  const assignedNotice = candidates.length ? ` OR EXISTS (SELECT 1 FROM candidate_application_team t
    JOIN profiles p ON p.user_id=t.user_id WHERE t.user_id=$1::text::uuid
    AND notifications.entity_type=${aiNoticeEntitySql} AND ${candidateTeamEligibleSql("t","p")})` : "";
  const conditions: string[] = ["user_id = $1",
    `(entity_type IS NULL OR left(entity_type,length($2::text))<>$2${assignedNotice})`];
  const values: any[] = [userId, AI_NOTICE_PREFIX];
  let paramIdx = 3;

  if (type) {
    conditions.push(`type = $${paramIdx++}`);
    values.push(type);
  }
  if (unreadOnly) {
    conditions.push("read_at IS NULL");
  }

  const where = conditions.join(" AND ");
  const countRow = await queryOne<{ total: number }>(
    `SELECT COUNT(*)::int as total FROM notifications WHERE ${where}`,
    [...values]
  );

  const offset = (pageNum - 1) * pageSize;
  const notifications = await query(
    `SELECT * FROM notifications WHERE ${where} ORDER BY created_at DESC OFFSET $${paramIdx++} LIMIT $${paramIdx++}`,
    [...values, offset, pageSize]
  );

  return NextResponse.json({
    notifications: notifications ?? [],
    total: countRow?.total ?? 0,
    page: pageNum,
    pageSize,
  });
}

export async function POST(req: NextRequest) {
  const { response } = await requireCurrentUser();
  if (response) return response;

  const body = await req.json();
  if (typeof body?.entity_type === "string" && body.entity_type.startsWith(AI_NOTICE_PREFIX)) {
    return NextResponse.json({error:"AI worker notices are generated from recorded queue activity."}, {status:400});
  }

  const result = await queryOne(
    `INSERT INTO notifications (user_id, type, title, body, link, entity_type, entity_id)
     SELECT $1, $2, $3, $4, $5, $6, $7
     WHERE NOT EXISTS (
       SELECT 1 FROM notifications
       WHERE user_id = $1
         AND type = $2
         AND title = $3
         AND coalesce(entity_type, '') = coalesce($6, '')
         AND coalesce(entity_id, '') = coalesce($7, '')
         AND created_at > NOW() - INTERVAL '24 hours'
     )
     RETURNING *`,
    [
      body.user_id,
      body.type ?? "info",
      body.title,
      body.body ?? null,
      body.link ?? null,
      body.entity_type ?? null,
      body.entity_id ?? null,
    ]
  );
  if (!result) {
    const existing = await queryOne(
      `SELECT * FROM notifications
       WHERE user_id = $1 AND type = $2 AND title = $3
         AND coalesce(entity_type, '') = coalesce($4, '')
         AND coalesce(entity_id, '') = coalesce($5, '')
         AND created_at > NOW() - INTERVAL '24 hours'
       ORDER BY created_at DESC LIMIT 1`,
      [body.user_id, body.type ?? "info", body.title, body.entity_type ?? null, body.entity_id ?? null]
    );
    if (existing) return NextResponse.json(existing, { status: 200 });
  }
  return NextResponse.json(result, { status: 201 });
}
