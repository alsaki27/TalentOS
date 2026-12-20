import { query, queryOne } from "@/server/db/neon";
import { BrowserWorkerQueueError, workerHash } from "./browserWorkerQueueService";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
function invalid(): never { throw new BrowserWorkerQueueError(400, "Invalid worker settings"); }
export function parseLabChange(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) invalid();
  const body = input as Record<string,unknown>;
  const { revision, label, paused, limit, candidateId, color, state } = body;
  if (Object.keys(body).length !== 4 || typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) invalid();
  if (typeof candidateId === "string") {
    if (!uuid.test(candidateId) || (color !== null && (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color))) ||
        (state !== "active" && state !== "paused" && state !== "removed")) invalid();
    return { revision, candidateId: candidateId.toLowerCase(), state, color };
  }
  if (typeof label !== "string" || !label.trim() || label.trim().length > 100 ||
      typeof paused !== "boolean" || typeof limit !== "number" || !Number.isInteger(limit) || limit<1 || limit>5) invalid();
  return { revision, label:label.trim(), paused, limit };
}

export const labListSql = `SELECT w.id,w.label,w.lab_revision AS revision, w.last_seen_at AS "lastSeen",
  COALESCE(w.last_seen_at>now()-interval '5 minutes',false) AS online,
  w.max_ai_apply_concurrent_jobs AS capacity, w.next_claim_at AS "nextOpen",
  COALESCE(w.lab_color_sync_at>now()-interval '2 minutes',false) AS "colorClient",
  COALESCE((w.lab_controls->>'paused')::boolean,false) AS paused,
  COALESCE((w.lab_controls->>'limit')::int,5) AS "limit",
  ARRAY(SELECT jsonb_build_object('id',c.id,'name',c.name,
    'state',COALESCE(w.lab_controls->'profiles'->(c.id::text)->>'state','active'),
    'color',w.lab_controls->'profiles'->(c.id::text)->>'color')
    FROM candidates c WHERE c.id=ANY(w.advertised_candidate_ids) ORDER BY c.name,c.id) AS profiles,
  ARRAY(SELECT jsonb_build_object('id',q.application_id,'number',a.app_number,'candidateId',q.candidate_id,
    'status',q.status,'since',q.started_at) FROM browser_worker_queue_jobs q JOIN applications a ON a.id=q.application_id
    WHERE q.worker_id=w.id AND q.queue_lane='ai_apply' AND
      ((q.status='leased' AND q.lease_expires_at>now()) OR (q.status='queued' AND COALESCE(q.pickup_after,q.created_at)>now()-interval '15 minutes'))
    ORDER BY q.created_at) AS tickets
  FROM browser_worker_queue_workers w WHERE w.revoked_at IS NULL ORDER BY w.label,w.id`;
export async function listLabControls() {
  return { workers: await query(labListSql) };
}

export const labUpdateSql = `WITH changed AS (
  UPDATE browser_worker_queue_workers w SET
    label=COALESCE($3::jsonb->>'label',label),
    lab_controls=CASE WHEN $4::uuid IS NULL THEN lab_controls || ($3::jsonb - 'revision' - 'label')
      ELSE jsonb_set(lab_controls,'{profiles}',COALESCE(lab_controls->'profiles','{}'::jsonb) ||
        jsonb_build_object(($4::uuid)::text,$3::jsonb - 'revision' - 'candidateId')) END,
    lab_revision=lab_revision+1
  WHERE id=$1 AND revoked_at IS NULL AND lab_revision=$2 AND
    ($4::uuid IS NULL OR $4::uuid=ANY(advertised_candidate_ids))
  RETURNING id,lab_revision
) INSERT INTO lab_worker_control_events(worker_id,revision,actor_id,change)
  SELECT id,lab_revision,$5,$3::jsonb FROM changed RETURNING revision`;
export async function updateLabControls(id: string, input: unknown, actor: string) {
  if (!uuid.test(id)) invalid();
  const change=parseLabChange(input);
  const row=await queryOne(labUpdateSql,[id,change.revision,JSON.stringify(change),change.candidateId ?? null,actor]);
  if (!row) throw new BrowserWorkerQueueError(409,"The worker or profile changed. Refresh before editing.");
  return row;
}

// Machine requests cannot change controls or read other PCs, staff or tickets.
export const labColorsSql = `UPDATE browser_worker_queue_workers w SET lab_color_sync_at=now()
  WHERE credential_hash=$1 AND revoked_at IS NULL
  RETURNING (SELECT COALESCE(jsonb_object_agg(p.key,p.value->>'color'),'{}'::jsonb)
    FROM jsonb_each(COALESCE(w.lab_controls->'profiles','{}'::jsonb)) p
    WHERE p.value->>'color' IS NOT NULL AND p.key::uuid=ANY(w.advertised_candidate_ids)) AS colors`;
export async function readLabColors(request: Request) {
  const row=await queryOne(labColorsSql,[workerHash(request)]);
  if (!row) throw new BrowserWorkerQueueError(401,"Worker registration is unavailable");
  return row;
}
