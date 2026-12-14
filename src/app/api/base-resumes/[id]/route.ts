// src/app/api/base-resumes/[id]/route.ts
// GET    -> single base resume (full content)
// PATCH  -> manual edits: name/target_industry/target_roles/status, or a direct
//           content edit (the human typing in the editor, not an AI-proposed change —
//           those go through apply-draft below so the conversation log stays accurate
//           about which edits were AI-proposed vs human-typed).
// DELETE -> remove (e.g. archived/unused draft)

import { NextRequest, NextResponse } from "next/server";
import { APPLICATION_WORKER_ROLES, DESTRUCTIVE_MANAGER_ROLES, requireCurrentUser } from "@/lib/auth";
import { queryOne, execute } from "@/server/db/neon";
import { generateBaseResumeJobSearchProfile } from "@/server/services/baseResumeJobSearchKeywordService";
import { backgroundDispatch } from "@/server/lib/waitUntil";
import { isResumeDataEffectivelyEmpty } from "@/lib/falood/resumeEmptyCheck";
import { synchronizeResumeContactHeader } from "@/lib/falood/resumeDocumentAdapters";

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const { response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;

  const data = await queryOne('SELECT * FROM base_resumes WHERE id = $1', [params.id]);
  if (!data) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(data);
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const { context, response } = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;

  try {
  const body = await req.json();
  if ("status" in body && !DESTRUCTIVE_MANAGER_ROLES.includes(context!.profile.role)) {
    return NextResponse.json({ error: "Only admin/manager can change base resume status." }, { status: 403 });
  }

  if ("content" in body) {
    // Structural backstop against the exit-flush race (see
    // src/lib/falood/resumeEmptyCheck.ts for the full incident writeup and
    // src/app/api/falood/applications/route.ts for the matching guard on
    // the sibling tailored-resume save path): refuse any write that would
    // replace existing real content with the blank-placeholder shape,
    // regardless of what client-side bug (this one or a future one)
    // produced it. A brand-new row's first content save is still allowed -
    // this only blocks a non-empty -> empty regression.
    if (isResumeDataEffectivelyEmpty(body.content)) {
      const existingRow = await queryOne<{ content: unknown }>(
        "SELECT content FROM base_resumes WHERE id = $1",
        [params.id],
      );
      if (existingRow && !isResumeDataEffectivelyEmpty(existingRow.content as any)) {
        console.error(`[Base Resume PATCH] Refused to overwrite non-empty content with an empty one for id=${params.id}`);
        return NextResponse.json(
          { error: "Refusing to save: this would replace existing resume content with a blank resume. Reload the page and try again - if the problem persists, the page may not have finished loading before you tried to save." },
          { status: 409 },
        );
      }
    }
  }

  const allowedFields = ["name", "target_industry", "target_roles", "status", "content", "style_id"];
  const updates: Record<string, unknown> = { updated_by: context!.profile.user_id, updated_at: new Date().toISOString() };
  for (const f of allowedFields) {
    if (f in body) updates[f] = body[f];
  }
  if (body.content?.personalInfo && typeof body.content.personalInfo === "object") {
    updates.content = synchronizeResumeContactHeader(body.content);
  }
  if (body.status === "approved") updates.approved_by = context!.profile.user_id;

  let data: any;

  const keys = Object.keys(updates);
  if (keys.length === 0) {
    return NextResponse.json({ error: 'No fields to update' }, { status: 400 });
  }
  const setClause = keys.map((k, i) => `${k} = $${i + 1}`).join(', ');
  const values = [...keys.map((k) => updates[k]), params.id] as (string | number | boolean | object | Date | null)[];
  data = await queryOne(
    `UPDATE base_resumes SET ${setClause} WHERE id = $${keys.length + 1} RETURNING *`,
    values
  );
  if (!data) return NextResponse.json({ error: "Update failed" }, { status: 500 });

  if ((body.content || body.target_industry || body.target_roles) && data?.candidate_id) {
    // Neither score invalidation nor keyword generation is part of saving the
    // resume itself. Both can take a noticeable amount of time, especially
    // over the production database connection, so register them with
    // waitUntil and let the PATCH response return as soon as the UPDATE has
    // committed. The editor autosaves frequently and the explicit Save button
    // should not wait for derived data to be rebuilt.
    const backgroundTasks: Promise<unknown>[] = [];

    if (body.content) {
      backgroundTasks.push(
        execute('DELETE FROM job_match_scores WHERE candidate_id = $1', [data.candidate_id]).catch(
          (scoreError: any) => {
            console.error("[BASE_RESUME_UPDATE] match-score invalidation failed", scoreError?.message || scoreError);
          }
        )
      );
    }

    backgroundTasks.push(
      generateBaseResumeJobSearchProfile({
        baseResumeId: data.id,
        triggerType: "resume_updated",
        userId: context!.profile.user_id,
      }).catch((keywordError: any) => {
        console.error("[BASE_RESUME_UPDATE] keyword agent failed", keywordError?.message || keywordError);
      })
    );

    await backgroundDispatch(Promise.all(backgroundTasks));
  }

  return NextResponse.json(data);
  } catch (err: any) {
    console.error("PATCH /api/base-resumes/[id] error:", err);
    return NextResponse.json({ error: err?.message ?? "Could not save this base resume." }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const { response } = await requireCurrentUser(DESTRUCTIVE_MANAGER_ROLES);
  if (response) return response;

  let error: any;

  const res = await execute('DELETE FROM base_resumes WHERE id = $1', [params.id]);
  if (res.rowCount === 0) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
