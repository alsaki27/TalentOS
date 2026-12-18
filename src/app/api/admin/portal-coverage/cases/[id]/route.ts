import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { queryOne } from "@/server/db/neon";
import { PortalCoverageError } from "@/server/services/portalCoverageService";
import { assertPortalCoverageSameOrigin, readPortalCoverageJson } from "@/server/services/portalCoverageHttp";

export const dynamic = "force-dynamic";
const UUID = /^[a-f0-9-]{36}$/i;
const dispositions = ["known_behavior","unsupported_portal","duplicate_signal","unsafe_route","other"] as const;

export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  const { context, response } = await requireCurrentUser(["admin","manager"]);
  if (response) return response;
  try {
    if (!UUID.test(params.id)) throw new PortalCoverageError(400,"Invalid case ID");
    assertPortalCoverageSameOrigin(request);
    const body = await readPortalCoverageJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.action !== "string") throw new PortalCoverageError(400,"Invalid case action");
    const actor = context.user.id;
    let result: unknown;
    if (body.action === "assign_to_me") {
      if (Object.keys(body).some(k => k !== "action")) throw new PortalCoverageError(400,"Invalid assignment");
      const assigned=await queryOne(`WITH updated AS (
          UPDATE portal_discovery_cases SET status='assigned',assigned_to=$2::uuid,updated_at=now()
            WHERE id=$1::uuid AND status IN ('open','assigned') RETURNING id
        ) INSERT INTO portal_discovery_case_events(case_id,actor_id,event_type,details)
          SELECT id,$2::uuid,'assigned',jsonb_build_object('assignedTo',$2::text) FROM updated RETURNING case_id`,[params.id,actor]);
      if (!assigned) throw new PortalCoverageError(409,"Case is already closed");
      result = { assigned: true };
    } else if (body.action === "link_playbook") {
      if (Object.keys(body).some(k => !["action","playbookId"].includes(k)) || typeof body.playbookId !== "string" || !UUID.test(body.playbookId)) {
        throw new PortalCoverageError(400,"Invalid approved playbook link");
      }
      const linked = await queryOne(`WITH updated AS (UPDATE portal_discovery_cases c SET profile_id=p.id,profile_key=p.profile_key,
          linked_playbook_version=b.version,updated_at=now()
        FROM portal_profiles p JOIN portal_playbook_versions b ON b.profile_id=p.id
        WHERE c.id=$1::uuid AND p.origin=c.origin AND left(c.route_prefix,length(p.route_prefix))=p.route_prefix
          AND (p.route_prefix='/' OR length(c.route_prefix)=length(p.route_prefix) OR substr(c.route_prefix,length(p.route_prefix)+1,1)='/') AND p.status='approved'
          AND p.active_playbook_version=b.version AND b.id=$2::uuid AND b.status='approved'
          AND c.status IN ('open','assigned') RETURNING c.id)
        INSERT INTO portal_discovery_case_events(case_id,actor_id,event_type,details)
          SELECT id,$3::uuid,'playbook_linked',jsonb_build_object('playbookId',$2::text) FROM updated RETURNING case_id`,[params.id,body.playbookId,actor]);
      if (!linked) throw new PortalCoverageError(409,"Playbook must be the current approved version for the exact origin and route scope");
      result = { linked: true };
    } else if (body.action === "resolve" || body.action === "dismiss") {
      if (Object.keys(body).some(k => !["action","manualDisposition","note"].includes(k)) ||
          (body.manualDisposition !== undefined && !dispositions.includes(body.manualDisposition)) ||
          (body.note !== undefined && (typeof body.note !== "string" || body.note.trim().length > 500))) throw new PortalCoverageError(400,"Invalid case resolution");
      const status = body.action === "resolve" ? "resolved" : "dismissed";
      const disposition = body.manualDisposition ?? null, note = typeof body.note === "string" ? body.note.trim() : null;
      if (status === "resolved" && !disposition && !note) throw new PortalCoverageError(400,"Add a manual disposition or resolution note");
      const eventType=status==='resolved'?'resolved':'dismissed';
      const resolved=await queryOne(`WITH updated AS (
          UPDATE portal_discovery_cases SET status=$2,manual_disposition=COALESCE($3::text,manual_disposition),
            resolution_note=$4,resolved_by=$5::uuid,resolved_at=now(),updated_at=now()
            WHERE id=$1::uuid AND status IN ('open','assigned') RETURNING id
        ) INSERT INTO portal_discovery_case_events(case_id,actor_id,event_type,details)
          SELECT id,$5::uuid,$6,jsonb_build_object('manualDisposition',$3::text,'note',$4::text) FROM updated RETURNING case_id`,
        [params.id,status,disposition,note,actor,eventType]);
      if (!resolved) throw new PortalCoverageError(409,"Case is already closed");
      result = { status };
    } else throw new PortalCoverageError(400,"Unsupported case action");
    return NextResponse.json(result);
  } catch (error) {
    const status = error instanceof PortalCoverageError ? error.status : 409;
    return NextResponse.json({ error: error instanceof PortalCoverageError ? error.message : "Could not update portal case" }, { status });
  }
}
