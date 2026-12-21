import { query, queryOne } from "@/server/db/neon";
import { BrowserWorkerQueueError, leaseHash, workerHash } from "./browserWorkerQueueService";
import { getAiTicketQuestionsForApplications } from "./aiApplyTicketAnswers";
import { answerChecksEnabled, checkingAnswersSql } from "./aiApplyAgents/answerHandoff";
import { isAutomationEffective, isAutomationEnabledIgnoringPause } from "./automationControls";

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const REASON = /^[a-z0-9_]{1,100}$/;
const ACTIVE = "('queued','claimed','focus_requested','focused','resume_requested')";
const TICKET_BOUND = "t.worker_id=q.worker_id AND t.attempt=q.attempt AND t.profile_version=q.profile_version";
type Phase = "gate";
type AeAction = "claim" | "focus" | "resume" | "unresolved" | "cancel" | "release" | "heartbeat";
type WorkerAction = "focused" | "resolved" | "verification_failed" | "closed" | "park";

async function enabled(inFlight = false) {
  // Pause blocks new work; an existing bound lease may finish while the dial remains on.
  const allowed = inFlight ? isAutomationEnabledIgnoringPause : isAutomationEffective;
  if (process.env.AE_LIVE_HANDOFF_ENABLED !== "true" || !await allowed("ae_live_handoff")) {
    throw new BrowserWorkerQueueError(404, "Live AE handoff is disabled");
  }
}
function uuid(value: unknown, field: string): string {
  if (typeof value !== "string" || !UUID.test(value)) throw new BrowserWorkerQueueError(400, `Invalid ${field}`);
  return value.toLowerCase();
}
function bodyObject(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) {
    throw new BrowserWorkerQueueError(400, "Invalid handoff fields");
  }
  return value as Record<string, unknown>;
}
function safeOrigin(value: unknown): string {
  if (typeof value !== "string" || value.length > 253) throw new BrowserWorkerQueueError(400, "Invalid handoff origin");
  let url: URL;
  try { url = new URL(value); } catch { throw new BrowserWorkerQueueError(400, "Invalid handoff origin"); }
  if (url.protocol !== "https:" || url.origin !== value || url.username || url.password || url.search || url.hash) {
    throw new BrowserWorkerQueueError(400, "Invalid handoff origin");
  }
  return value;
}

export async function expireHandoffs() {
  await query(`WITH stale AS (
      SELECT q.id AS request_id,t.id AS ticket_id,
        (t.created_at<=now()-interval '48 hours' OR
         (SELECT count(*) FROM browser_handoff_events e JOIN browser_handoff_tickets prior ON prior.id=e.ticket_id
           WHERE prior.request_id=t.request_id AND e.action='park')>=3) AS exhausted
      FROM browser_handoff_tickets t
      JOIN browser_worker_queue_jobs q ON q.id=t.request_id
      WHERE t.status='parked' AND q.status='parked' AND ${TICKET_BOUND} AND
        (t.deadline_at<=now() OR t.created_at<=now()-interval '48 hours' OR
         (SELECT count(*) FROM browser_handoff_events e JOIN browser_handoff_tickets prior ON prior.id=e.ticket_id
           WHERE prior.request_id=t.request_id AND e.action='park')>=3)
      FOR UPDATE OF t,q
    ), closed AS (
      UPDATE browser_worker_queue_jobs q SET status='needs_human',completed_at=now(),
        result=jsonb_build_object('status','needs_human','reason',CASE
          WHEN stale.exhausted THEN 'parked_gate_exhausted' ELSE 'parked_gate_expired' END),
        result_hash=CASE WHEN stale.exhausted
          THEN encode(sha256(convert_to('{"status":"needs_human","reason":"parked_gate_exhausted"}','UTF8')),'hex')
          ELSE encode(sha256(convert_to('{"status":"needs_human","reason":"parked_gate_expired"}','UTF8')),'hex') END
      FROM stale WHERE q.id=stale.request_id RETURNING stale.ticket_id
    ), changed AS (
      UPDATE browser_handoff_tickets t SET status='expired',resolved_at=now(),updated_at=now()
      FROM closed WHERE t.id=closed.ticket_id RETURNING t.id
    ) INSERT INTO browser_handoff_events(ticket_id,actor_type,action,to_status)
      SELECT id,'system','expired','expired' FROM changed`);
  await query(`WITH changed AS (
      UPDATE browser_handoff_tickets t SET status='expired',resolved_at=now(),updated_at=now()
      FROM browser_worker_queue_jobs q WHERE q.id=t.request_id
        AND (t.status IN ${ACTIVE} OR (t.status='parked' AND NOT COALESCE((${TICKET_BOUND}),false)))
        AND (t.deadline_at<=now() OR q.status<>'leased' OR q.lease_expires_at<=now()
          OR NOT COALESCE((${TICKET_BOUND}),false)
          OR NOT EXISTS (SELECT 1 FROM browser_worker_queue_workers w WHERE w.id=q.worker_id AND w.revoked_at IS NULL))
      RETURNING t.id
    ) INSERT INTO browser_handoff_events(ticket_id,actor_type,action,from_status,to_status)
      SELECT id,'system','expired',NULL,'expired' FROM changed`);
  await query(`WITH changed AS (
      UPDATE browser_handoff_tickets SET status='queued',ae_user_id=NULL,
        ae_lease_expires_at=NULL,updated_at=now()
      WHERE status IN ('claimed','focus_requested','focused')
        AND ae_lease_expires_at<=now() AND deadline_at>now()
      RETURNING id
    ) INSERT INTO browser_handoff_events(ticket_id,actor_type,action,from_status,to_status)
      SELECT id,'system','claim_expired',NULL,'queued' FROM changed`);
}

export async function reportBrowserHandoff(request: Request, requestId: string, input: unknown) {
  await enabled();
  workerHash(request); leaseHash(request);
  await expireHandoffs();
  const id = uuid(requestId, "worker request");
  const body = bodyObject(input, ["gateKey", "phase", "reason", "origin", "profileVersion"]);
  const gateKey = uuid(body.gateKey, "gate key");
  const phase = body.phase;
  if (phase !== "gate") throw new BrowserWorkerQueueError(400, "Only human-required gates can create AE handoffs");
  const reason = body.reason;
  if (typeof reason !== "string" || !REASON.test(reason)) throw new BrowserWorkerQueueError(400, "Invalid handoff reason");
  const origin = safeOrigin(body.origin);
  const profileVersion = body.profileVersion;
  if (typeof profileVersion !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(profileVersion)) {
    throw new BrowserWorkerQueueError(400, "Invalid profile version");
  }
  const row = await queryOne<{ id: string; status: string; deadline_at: string; lease_expires_at: string }>(
    `WITH lease AS (
       UPDATE browser_worker_queue_jobs q SET lease_expires_at=now()+interval '90 seconds'
       FROM browser_worker_queue_workers w
       WHERE q.id=$1 AND q.worker_id=w.id AND w.credential_hash=$2 AND w.revoked_at IS NULL
         AND q.status='leased' AND q.lease_token_hash=$3 AND q.lease_expires_at>now()
         AND q.profile_version=$8 AND q.queue_lane='ai_apply'
         AND split_part(q.job_url,'/',3)=split_part($7,'/',3)
       RETURNING q.id,q.worker_id,q.attempt,q.profile_version,q.lease_expires_at
     ), ticket AS (
       INSERT INTO browser_handoff_tickets(request_id,worker_id,attempt,gate_key,phase,reason,origin,profile_version)
       SELECT id,worker_id,attempt,$4::uuid,$5,$6,$7,profile_version FROM lease
       ON CONFLICT(request_id,attempt,gate_key) DO UPDATE SET gate_key=EXCLUDED.gate_key
       RETURNING id,status,deadline_at
     ), event AS (
       INSERT INTO browser_handoff_events(ticket_id,actor_type,action,to_status)
       SELECT id,'worker','detected',status FROM ticket ON CONFLICT DO NOTHING RETURNING id
     ) SELECT ticket.*,lease.lease_expires_at FROM ticket JOIN lease ON true`,
    [id, workerHash(request), leaseHash(request), gateKey, phase, reason, origin, profileVersion]);
  if (!row) throw new BrowserWorkerQueueError(409, "The live worker attempt or profile changed");
  return { ticketId: row.id, status: row.status, deadlineAt: row.deadline_at, leaseExpiresAt: row.lease_expires_at };
}

export async function pollBrowserHandoff(request: Request, ticketId: string) {
  await enabled(true);
  workerHash(request); leaseHash(request);
  await expireHandoffs();
  const row = await queryOne<{ id: string; status: string; phase: Phase; deadline_at: string; lease_expires_at: string }>(
    `WITH lease AS (
       UPDATE browser_worker_queue_jobs q SET lease_expires_at=LEAST(now()+interval '90 seconds',t.deadline_at)
       FROM browser_handoff_tickets t,browser_worker_queue_workers w
       WHERE t.id=$1 AND q.id=t.request_id AND q.worker_id=w.id
         AND w.credential_hash=$2 AND w.revoked_at IS NULL AND q.lease_token_hash=$3
         AND q.status='leased' AND q.lease_expires_at>now() AND t.deadline_at>now()
         AND t.status IN ${ACTIVE} AND ${TICKET_BOUND}
       RETURNING q.lease_expires_at,t.id AS ticket_id
     ) SELECT t.id,t.status,t.phase,t.deadline_at,lease.lease_expires_at
       FROM lease JOIN browser_handoff_tickets t ON t.id=lease.ticket_id`,
    [uuid(ticketId, "handoff ticket"), workerHash(request), leaseHash(request)]);
  if (!row) throw new BrowserWorkerQueueError(409, "The handoff is no longer live");
  return { ticketId: row.id, status: row.status, phase: row.phase,
    deadlineAt: row.deadline_at, leaseExpiresAt: row.lease_expires_at };
}

export async function workerHandoffAction(request: Request, ticketId: string, input: unknown) {
  const body = bodyObject(input, ["action"]);
  const action = body.action as WorkerAction;
  if (!["focused", "resolved", "verification_failed", "closed", "park"].includes(action)) {
    throw new BrowserWorkerQueueError(400, "Invalid worker handoff action");
  }
  // Hard-off still permits authenticated cleanup; it never grants a new browser action or renews a lease.
  if (action !== "park" && action !== "closed") await enabled(true);
  workerHash(request); leaseHash(request);
  if (action === "park") {
    await expireHandoffs();
    const row = await queryOne<{ id: string; status: string }>(`WITH parked AS (
        UPDATE browser_worker_queue_jobs q SET status='parked',lease_token_hash=NULL,lease_expires_at=NULL
        FROM browser_handoff_tickets t,browser_worker_queue_workers w
        WHERE t.id=$1 AND t.request_id=q.id AND q.worker_id=w.id
          AND w.credential_hash=$2 AND w.revoked_at IS NULL AND q.lease_token_hash=$3
          AND q.status='leased' AND q.lease_expires_at>now() AND q.queue_lane='ai_apply'
          AND t.reason='captcha_required' AND t.status IN ${ACTIVE} AND t.deadline_at>now()
          AND ${TICKET_BOUND}
          AND q.created_at>now()-interval '48 hours'
          AND (SELECT count(*) FROM browser_handoff_events e JOIN browser_handoff_tickets prior ON prior.id=e.ticket_id
            WHERE prior.request_id=q.id AND e.action='park')<3
        RETURNING q.id
      ), changed AS (
        UPDATE browser_handoff_tickets t SET status='parked',ae_user_id=NULL,ae_lease_expires_at=NULL,
          park_lease_token_hash=$3,
          deadline_at=LEAST(t.created_at+interval '48 hours',now()+interval '24 hours'),updated_at=now()
        FROM parked WHERE t.id=$1 AND t.request_id=parked.id RETURNING t.id,t.status
      ), event AS (
        INSERT INTO browser_handoff_events(ticket_id,actor_type,action,to_status)
        SELECT id,'worker','park',status FROM changed RETURNING id
      ) SELECT id,status FROM changed`,
      [uuid(ticketId, "handoff ticket"), workerHash(request), leaseHash(request)]);
    if (!row) {
      const replay = await queryOne<{ id: string; status: string }>(`SELECT t.id,t.status
        FROM browser_handoff_tickets t JOIN browser_worker_queue_jobs q ON q.id=t.request_id
        JOIN browser_worker_queue_workers w ON w.id=q.worker_id
        WHERE t.id=$1 AND t.status='parked' AND q.status='parked'
          AND ${TICKET_BOUND} AND t.deadline_at>now()
          AND t.park_lease_token_hash=$3 AND w.credential_hash=$2 AND w.revoked_at IS NULL`,
        [uuid(ticketId, "handoff ticket"), workerHash(request), leaseHash(request)]);
      if (replay) return { ticketId: replay.id, status: replay.status, duplicate: true };
      throw new BrowserWorkerQueueError(409, "The CAPTCHA handoff or worker lease changed");
    }
    return { ticketId: row.id, status: row.status };
  }
  const next = action === "verification_failed" ? "focused" : action === "closed" ? "unresolved" : action;
  const previous = action === "focused" ? "focus_requested" : null;
  const row = await queryOne<{ id: string; status: string }>(
    `WITH changed AS (
       UPDATE browser_handoff_tickets t SET status=$4, updated_at=now(),
         focused_at=CASE WHEN $5='focused' THEN now() ELSE t.focused_at END,
         resolved_at=CASE WHEN $5 IN ('resolved','closed') THEN now() ELSE t.resolved_at END,
         verification_note=CASE WHEN $5='verification_failed' THEN 'Challenge remains or page context changed' ELSE NULL END
       FROM browser_worker_queue_jobs q,browser_worker_queue_workers w
       WHERE t.id=$1 AND q.id=t.request_id AND q.worker_id=w.id
         AND w.credential_hash=$2 AND w.revoked_at IS NULL AND q.lease_token_hash=$3
         AND q.status='leased' AND q.lease_expires_at>now() AND t.deadline_at>now()
         AND ${TICKET_BOUND}
         AND (($5='focused' AND t.status='focus_requested')
           OR ($5='resolved' AND t.status='resume_requested')
           OR ($5='verification_failed' AND t.status='resume_requested')
           OR ($5='closed' AND t.status IN ${ACTIVE}))
       RETURNING t.id,t.status
     ), event AS (
       INSERT INTO browser_handoff_events(ticket_id,actor_type,action,from_status,to_status)
       SELECT id,'worker',$5,$6,status FROM changed RETURNING id
     ) SELECT changed.id,changed.status FROM changed`,
    [uuid(ticketId, "handoff ticket"), workerHash(request), leaseHash(request), next, action, previous]);
  if (!row) {
    // A lost HTTP response can follow a committed state change. Repeating that
    // same worker acknowledgment must not reopen a browser action.
    const replay = await queryOne<{ id: string; status: string }>(
      `SELECT t.id,t.status FROM browser_handoff_tickets t
       JOIN browser_worker_queue_jobs q ON q.id=t.request_id
       JOIN browser_worker_queue_workers w ON w.id=q.worker_id
       WHERE t.id=$1 AND t.status=$4 AND q.status='leased'
         AND ${TICKET_BOUND} AND q.lease_expires_at>now() AND t.deadline_at>now()
         AND q.lease_token_hash=$3 AND w.credential_hash=$2 AND w.revoked_at IS NULL`,
      [uuid(ticketId, "handoff ticket"), workerHash(request), leaseHash(request), next]);
    if (!replay) throw new BrowserWorkerQueueError(409, "The handoff state changed");
    return { ticketId: replay.id, status: replay.status, duplicate: true };
  }
  return { ticketId: row.id, status: row.status };
}

export async function listAeAssist(actor: string, manager: boolean) {
  const liveEnabled = process.env.AE_LIVE_HANDOFF_ENABLED === "true" && await isAutomationEffective("ae_live_handoff");
  const existingEnabled = process.env.AE_LIVE_HANDOFF_ENABLED === "true" && await isAutomationEnabledIgnoringPause("ae_live_handoff");
  if (existingEnabled) await expireHandoffs();
  const checkAnswers = await answerChecksEnabled();
  const [handoffs, reviewTickets, answerCandidates] = await Promise.all([
    existingEnabled ? query(`SELECT t.id,t.phase,t.reason,t.origin,t.status,t.ae_user_id,t.ae_lease_expires_at,
        t.deadline_at,t.created_at,t.updated_at,t.focused_at,t.verification_note,
        q.application_id,q.candidate_id,q.job_id,q.worker_id,q.attempt,
        c.name AS candidate_name,j.title AS job_title,j.company AS company_name,
        to_jsonb(j)->>'listing_platform_id' AS listing_platform_id,to_jsonb(j)->>'listing_platform_status' AS listing_platform_status,
        to_jsonb(j)->>'listing_platform_source' AS listing_platform_source,to_jsonb(j)->>'application_platform_id' AS application_platform_id,
        to_jsonb(j)->>'application_platform_status' AS application_platform_status,
        w.label AS worker_label,a.app_number,a.assigned_to_user_id,
        p.display_name AS ae_name
      FROM browser_handoff_tickets t
      JOIN browser_worker_queue_jobs q ON q.id=t.request_id
      JOIN browser_worker_queue_workers w ON w.id=q.worker_id
      JOIN applications a ON a.id=q.application_id
      JOIN candidates c ON c.id=q.candidate_id JOIN jobs j ON j.id=q.job_id
      LEFT JOIN profiles p ON p.user_id=t.ae_user_id
      WHERE (t.status IN ${ACTIVE} OR t.status='parked') AND t.deadline_at>now()
        AND ($2::boolean OR a.assigned_to_user_id IS NULL OR a.assigned_to_user_id=$1 OR t.ae_user_id=$1)
      ORDER BY CASE WHEN t.ae_user_id=$1 THEN 0 ELSE 1 END,t.created_at,t.id LIMIT 100`, [actor, manager]) : Promise.resolve([]),
    query(`SELECT a.id AS application_id,a.app_number,COALESCE(a.application_stage,a.ae_stage) AS ae_stage,a.assigned_to_user_id,
        c.id AS candidate_id,c.name AS candidate_name,j.title AS job_title,j.company AS company_name,
        to_jsonb(j)->>'listing_platform_id' AS listing_platform_id,to_jsonb(j)->>'listing_platform_status' AS listing_platform_status,
        to_jsonb(j)->>'listing_platform_source' AS listing_platform_source,to_jsonb(j)->>'application_platform_id' AS application_platform_id,
        to_jsonb(j)->>'application_platform_status' AS application_platform_status
      FROM applications a JOIN candidates c ON c.id=a.candidate_id JOIN jobs j ON j.id=a.job_id
      WHERE COALESCE(a.application_stage,a.ae_stage) IN ('ready_for_review','ready_for_application')
        AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
        AND ($2::boolean OR a.assigned_to_user_id=$1)
      ORDER BY a.updated_at ASC,a.id LIMIT 100`, [actor, manager]),
    query(`SELECT a.id AS application_id,a.app_number,a.candidate_id,a.assigned_to_user_id,
        c.name AS candidate_name,j.title AS job_title,j.company AS company_name,p.display_name AS assignee_name,
        to_jsonb(j)->>'listing_platform_id' AS listing_platform_id,to_jsonb(j)->>'listing_platform_status' AS listing_platform_status,
        to_jsonb(j)->>'listing_platform_source' AS listing_platform_source,to_jsonb(j)->>'application_platform_id' AS application_platform_id,
        to_jsonb(j)->>'application_platform_status' AS application_platform_status
      FROM applications a JOIN candidates c ON c.id=a.candidate_id JOIN jobs j ON j.id=a.job_id
      JOIN LATERAL (
        SELECT * FROM browser_worker_queue_jobs
        WHERE application_id=a.id
        ORDER BY created_at DESC,id DESC LIMIT 1
      ) q ON true
      LEFT JOIN profiles p ON p.user_id=a.assigned_to_user_id
      WHERE COALESCE(a.application_stage,a.ae_stage)='ready_for_application'
        AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
        AND j.is_active
        AND q.queue_lane='ai_apply' AND q.status='needs_human'
        AND q.result->>'reason' IN ('missing_required_answers','missing_verified_contact')
        ${checkAnswers ? `AND NOT (${checkingAnswersSql("q")})` : ""}
        AND CASE WHEN jsonb_typeof(q.result->'missingQuestions')='array' THEN jsonb_array_length(q.result->'missingQuestions')>0 ELSE false END
        AND q.candidate_id=a.candidate_id AND q.job_id=a.job_id
        AND ($2::boolean OR a.assigned_to_user_id=$1 OR a.assigned_to_user_id IS NULL)
      ORDER BY CASE WHEN a.assigned_to_user_id=$1 THEN 0 ELSE 1 END,a.updated_at ASC,a.id LIMIT 100`, [actor, manager]),
  ]);
  const answerableIds = answerCandidates.filter(ticket => manager || ticket.assigned_to_user_id === actor)
    .map(ticket => ticket.application_id);
  const answerData = await getAiTicketQuestionsForApplications(answerableIds, manager ? undefined : actor);
  const answerTickets = answerCandidates.flatMap(ticket => {
    const canReadQuestions = manager || ticket.assigned_to_user_id === actor;
    const answers = canReadQuestions ? answerData.get(ticket.application_id) : undefined;
    if (canReadQuestions && (!answers || answers.candidateId !== ticket.candidate_id || !answers.questions.length)) return [];
    return [{ ...ticket, ...(answers ?? {}) }];
  });
  return { enabled: liveEnabled, viewerId: actor, canManageAssignments: manager, handoffs, reviewTickets, answerTickets };
}

export async function aeHandoffAction(ticketId: string, actor: string, manager: boolean, input: unknown) {
  const body = bodyObject(input, ["action"]);
  const action = body.action as AeAction;
  if (!["claim","focus","resume","unresolved","cancel","release","heartbeat"].includes(action)) {
    throw new BrowserWorkerQueueError(400, "Invalid AE action");
  }
  if (action === "claim") await enabled();
  else if (action !== "cancel" && action !== "unresolved") await enabled(true);
  uuid(ticketId, "handoff ticket"); uuid(actor, "AE");
  await expireHandoffs();
  const newResumeEnabled = action === "resume" && await isAutomationEffective("ae_live_handoff");
  if (action === "cancel" || action === "unresolved") {
    const reason = action === "cancel" ? "parked_cancelled" : "parked_unresolved";
    const parked = await queryOne<{ id: string; status: string }>(`WITH closed AS (
        UPDATE browser_worker_queue_jobs q SET status='needs_human',completed_at=now(),
          result=jsonb_build_object('status','needs_human','reason',$4::text),
          result_hash=encode(sha256(convert_to('{"status":"needs_human","reason":"'||$4::text||'"}','UTF8')),'hex')
        FROM browser_handoff_tickets t,applications a
        WHERE t.id=$1 AND t.request_id=q.id AND a.id=q.application_id
          AND t.status='parked' AND t.reason='captcha_required' AND q.status='parked'
          AND ${TICKET_BOUND}
          AND ($3::boolean OR a.assigned_to_user_id IS NULL OR a.assigned_to_user_id=$2)
        RETURNING t.id,q.id AS request_id
      ), changed AS (
        UPDATE browser_handoff_tickets t SET status='unresolved',ae_user_id=$2,resolved_at=now(),updated_at=now()
        FROM closed WHERE t.id=closed.id RETURNING t.id,t.status
      ), event AS (
        INSERT INTO browser_handoff_events(ticket_id,actor_type,actor_id,action,to_status)
        SELECT id,'ae',$2,$5,status FROM changed RETURNING id
      ) SELECT id,status FROM changed`,
      [uuid(ticketId, "handoff ticket"),uuid(actor, "AE"),manager,reason,action]);
    if (parked) return { ticketId: parked.id, status: parked.status };
  }
  // A parked CAPTCHA is resumed only by a staff action. The old worker lease
  // stays invalid; the next claim receives a new token for the same snapshot.
  if (newResumeEnabled) {
    const parked = await queryOne<{ id: string; status: string }>(`WITH resumed_job AS (
        UPDATE browser_worker_queue_jobs q SET status='queued',parked_resume_pending=true,
          pickup_after=now(),lease_token_hash=NULL,lease_expires_at=NULL
        FROM browser_handoff_tickets t,applications a
        WHERE t.id=$1 AND t.request_id=q.id AND a.id=q.application_id
          AND t.status='parked' AND t.reason='captcha_required' AND t.deadline_at>now()
          AND q.status='parked' AND q.queue_lane='ai_apply' AND ${TICKET_BOUND}
          AND EXISTS (SELECT 1 FROM browser_worker_queue_workers w WHERE w.id=q.worker_id AND w.revoked_at IS NULL)
          AND ($3::boolean OR a.assigned_to_user_id IS NULL OR a.assigned_to_user_id=$2)
          AND NOT EXISTS (SELECT 1 FROM browser_worker_submission_attempts s WHERE s.application_id=a.id)
        RETURNING q.id
      ), changed AS (
        UPDATE browser_handoff_tickets t SET status='resumed',ae_user_id=$2,resolved_at=now(),updated_at=now()
        FROM resumed_job WHERE t.id=$1 AND t.request_id=resumed_job.id RETURNING t.id,t.status
      ), event AS (
        INSERT INTO browser_handoff_events(ticket_id,actor_type,actor_id,action,to_status)
        SELECT id,'ae',$2,'resume',status FROM changed RETURNING id
      ) SELECT id,status FROM changed`, [uuid(ticketId, "handoff ticket"), uuid(actor, "AE"), manager]);
    if (parked) return { ticketId: parked.id, status: parked.status };
  }
  const target = action === "claim" ? "claimed" : action === "focus" ? "focus_requested" :
    action === "resume" ? "resume_requested" :
    action === "unresolved" ? "unresolved" : action === "release" ? "queued" : null;
  const row = await queryOne<{ id: string; status: string }>(
    `WITH changed AS (
       UPDATE browser_handoff_tickets t SET status=COALESCE($4,t.status),
         ae_user_id=CASE WHEN $5='release' THEN NULL WHEN $5='claim' THEN $2::uuid ELSE t.ae_user_id END,
         ae_lease_expires_at=CASE WHEN $5='release' THEN NULL ELSE now()+interval '2 minutes' END,
         focus_requested_at=CASE WHEN $5='focus' THEN now() ELSE t.focus_requested_at END,
         resolved_at=CASE WHEN $5='unresolved' THEN now() ELSE t.resolved_at END,
         updated_at=now(),verification_note=NULL
       FROM browser_worker_queue_jobs q,applications a
       WHERE t.id=$1 AND q.id=t.request_id AND a.id=q.application_id
         AND q.status='leased' AND q.lease_expires_at>now() AND t.deadline_at>now()
         AND ${TICKET_BOUND}
         AND EXISTS (SELECT 1 FROM browser_worker_queue_workers w WHERE w.id=q.worker_id AND w.revoked_at IS NULL)
         AND ($3::boolean OR a.assigned_to_user_id IS NULL OR a.assigned_to_user_id=$2)
         AND ($5='claim' OR (t.ae_lease_expires_at IS NOT NULL AND t.ae_lease_expires_at>now()))
         AND (($5='claim' AND t.status='queued')
           OR ($5='focus' AND t.status='claimed' AND t.ae_user_id=$2 AND t.ae_lease_expires_at>now())
           OR ($5='resume' AND t.phase='gate' AND t.status='focused' AND t.ae_user_id=$2)
           OR ($5='unresolved' AND t.status IN ('claimed','focus_requested','focused') AND t.ae_user_id=$2)
           OR ($5='release' AND t.status='claimed' AND t.ae_user_id=$2)
           OR ($5='heartbeat' AND t.status IN ('claimed','focus_requested','focused') AND t.ae_user_id=$2))
       RETURNING t.id,t.status
     ), event AS (
       INSERT INTO browser_handoff_events(ticket_id,actor_type,actor_id,action,to_status)
       SELECT id,'ae',$2,$5,status FROM changed RETURNING id
     ) SELECT id,status FROM changed`,
    [uuid(ticketId, "handoff ticket"), uuid(actor, "AE"), manager, target, action]).catch((error: unknown) => {
      // The database arbitrates simultaneous claims on different candidate
      // profiles. The losing ticket is still queued and can be claimed later.
      const conflict = error as { code?: string; constraint?: string } | null;
      if (action === "claim" && conflict?.code === "23505" &&
          conflict.constraint === "browser_handoff_one_interactive_per_worker") {
        throw new BrowserWorkerQueueError(409, "Another handoff is active on this lab PC. Try again when it finishes.");
      }
      throw error;
    });
  if (!row) throw new BrowserWorkerQueueError(409, action === "resume" && !newResumeEnabled
    ? "New handoffs and parked resumes are disabled or paused. Existing owned live work may finish or park."
    : "Ticket is no longer available to you. Refresh the desk.");
  return { ticketId: row.id, status: row.status };
}
