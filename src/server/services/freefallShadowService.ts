import { createHash } from "node:crypto";
import { query, queryOne, sql } from "@/server/db/neon";
import { isAiApplyQueueEnabled } from "@/lib/aiApplyQueue";
import { aiApplyManualTakeoverSql } from "../repositories/aiApplyQueueProjection";
import { aiApplyEnrollmentSql, aiApplyQueueEnrollmentSql } from "./aiApplyEnrollment";
import { isTicketEventRecordingAvailable } from "./aiApplyAgents/ticketEvents";
import { isAiApplyPaused, refreshAutomationSnapshot } from "./automationControls";
import { BOUND_JOINS, BrowserWorkerQueueError, browserQueueBoundSql, leaseHash, withQueueLease, workerHash } from "./browserWorkerQueueService";
import { configuredBrowserRoutePolicies, currentBrowserPolicySql, preparationCapabilitySql } from "./browserWorkerEmployerPolicy";
import { labProfileEnabled } from "./labControlSql";
import { requirePortalAccess } from "./portalPermission";

const model = "freefall-local-text-v1";
const handlers = ["greenhouse_school_v1", "workday_menu_v1"] as const;
const observations = ["menu_loading", "menu_detached", "menu_stale", "control_baseline"] as const;
const decisions = ["loading", "detached", "unknown", "unavailable", "stale", "paused"] as const;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const utc = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const grantEvent = "freefall_shadow_grant_issued";
const reserveEvent = "freefall_shadow_reserved";
const recordEvent = "freefall_shadow_recorded";

type Handler = typeof handlers[number];
type Scope = {kind:"tickets";applicationIds:string[]} | {kind:"eligible_candidates";candidateIds:string[]};
type Policy = {schema:1;mode:"shadow";model:typeof model;workerId:string;validFrom:string;expiresAt:string;handlers:Handler[];scope:Scope};
type Grant = {
  schema:1;id:string;requestId:string;attempt:number;applicationId:string;candidateId:string;jobId:string;
  profileVersion:string;workerId:string;portal:"greenhouse"|"workday";handler:Handler;mode:"shadow";model:typeof model;
  expiresAt:string;roundLimit:1;
};

function exactObject(value:unknown, keys:readonly string[]):value is Record<string,unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === keys.length &&
    Object.keys(value).every(key => keys.includes(key));
}

function uuidList(value:unknown):value is string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 3 && new Set(value).size === value.length &&
    value.every(id => typeof id === "string" && uuid.test(id));
}

/** Deployment-owned secret. There is deliberately no worker or public write endpoint for this policy. */
export function freefallShadowPolicy(raw=process.env.AI_APPLY_FREEFALL_SHADOW_POLICY, now=Date.now()):Policy|null {
  if (!raw || raw.length > 2048) return null;
  let p:unknown;
  try { p=JSON.parse(raw); } catch { return null; }
  if (!exactObject(p,["schema","mode","model","workerId","validFrom","expiresAt","handlers","scope"]) || p.schema!==1 ||
      p.mode!=="shadow" || p.model!==model || typeof p.workerId!=="string" || !uuid.test(p.workerId) ||
      typeof p.validFrom!=="string" || typeof p.expiresAt!=="string" || !utc.test(p.validFrom) || !utc.test(p.expiresAt) ||
      !Array.isArray(p.handlers) || p.handlers.length===0 || p.handlers.length>handlers.length || new Set(p.handlers).size!==p.handlers.length ||
      p.handlers.some(handler => !handlers.includes(handler)) || !p.scope || typeof p.scope!=="object") return null;
  const scope=p.scope as Record<string,unknown>;
  const ticketScope=scope.kind==="tickets" && exactObject(scope,["kind","applicationIds"]) && uuidList(scope.applicationIds);
  const candidateScope=scope.kind==="eligible_candidates" && exactObject(scope,["kind","candidateIds"]) && uuidList(scope.candidateIds);
  if (!ticketScope && !candidateScope) return null;
  const from=Date.parse(p.validFrom), until=Date.parse(p.expiresAt);
  if (!Number.isFinite(from) || !Number.isFinite(until) || !(from<=now && now<until) ||
      new Date(from).toISOString()!==p.validFrom.replace(/Z$/,p.validFrom.includes(".")?"Z":".000Z") ||
      new Date(until).toISOString()!==p.expiresAt.replace(/Z$/,p.expiresAt.includes(".")?"Z":".000Z") ||
      until-from>(ticketScope?24:30*24)*60*60*1000) return null;
  return p as Policy;
}

const unavailable = () => new BrowserWorkerQueueError(409,"Freefall Shadow is unavailable for this preparation lease");

export function scopeParams(request:Request, requestId:string, p:Pick<Policy,"workerId"|"scope"|"expiresAt"|"validFrom"> & {handlers:string[]}) {
  return [requestId,workerHash(request),leaseHash(request),p.workerId,p.scope.kind,
    p.scope.kind==="tickets"?p.scope.applicationIds:p.scope.candidateIds,p.expiresAt,p.validFrom,p.handlers,
    JSON.stringify(configuredBrowserRoutePolicies())];
}

// Retain the exact ordinary lease contract, plus a lower-only, native-portal
// single-slot pilot. A current managed route/playbook is checked by withQueueLease.
export function eligibleSql(recovery=false) {
  return `eligible AS MATERIALIZED (
    SELECT q.*, q.browser_policy->>'portal' AS shadow_portal,
      ${recovery ? "'form_refresh_v1'" : "CASE q.browser_policy->>'portal' WHEN 'greenhouse' THEN 'greenhouse_school_v1' WHEN 'workday' THEN 'workday_menu_v1' END"} AS shadow_handler,
      LEAST(q.lease_expires_at,$7::timestamptz) AS shadow_expiry
    FROM browser_worker_queue_jobs q JOIN browser_worker_queue_workers w ON w.id=q.worker_id ${BOUND_JOINS}
    WHERE q.id=$1 AND w.credential_hash=$2 AND q.lease_token_hash=$3 AND w.id=$4 AND w.revoked_at IS NULL
      AND q.queue_lane='ai_apply' AND q.status='leased' AND q.attempt>0 AND q.profile_version IS NOT NULL
      AND q.lease_expires_at>clock_timestamp() AND clock_timestamp()>=$8::timestamptz AND clock_timestamp()<$7::timestamptz
      AND (($5='tickets' AND q.application_id=ANY($6::uuid[]) AND ${aiApplyQueueEnrollmentSql("q")}) OR
        ($5='eligible_candidates' AND q.candidate_id=ANY($6::uuid[]) AND ${aiApplyEnrollmentSql("q")}))
      AND w.max_ai_apply_concurrent_jobs=1 AND q.candidate_id=ANY(w.advertised_candidate_ids)
      AND ${labProfileEnabled("w","q.candidate_id")}
      AND q.browser_policy->>'kind'='ats_preparation' AND q.browser_policy->>'portal' IN (${recovery ? "'greenhouse','workday','lever','ashby','paycom','paylocity','generic','public'" : "'greenhouse','workday'"})
      ${requirePortalAccess() ? "AND to_jsonb(q)->>'portal_access_id' IS NOT NULL" : ""}
      AND ${recovery ? "'form_refresh_v1'" : "CASE q.browser_policy->>'portal' WHEN 'greenhouse' THEN 'greenhouse_school_v1' WHEN 'workday' THEN 'workday_menu_v1' END"}=ANY($9::text[])
      AND ${preparationCapabilitySql("q.browser_policy")}=ANY(w.ats_preparation_origins) AND ${currentBrowserPolicySql("$10")}
      AND ${browserQueueBoundSql()} AND a.source_type IS DISTINCT FROM 'custom_interview'
      AND NOT (${aiApplyManualTakeoverSql("a")})
      AND NOT EXISTS (SELECT FROM browser_worker_submission_attempts t WHERE t.application_id=q.application_id)
      AND NOT EXISTS (SELECT FROM browser_worker_queue_jobs other WHERE other.worker_id=q.worker_id AND other.id<>q.id AND other.status='leased' AND other.lease_expires_at>clock_timestamp())
      AND NOT EXISTS (SELECT FROM browser_worker_queue_jobs newer WHERE newer.application_id=q.application_id AND (newer.created_at,newer.id)>(q.created_at,q.id))
  )`;
}

function grantBinding(requestId:string, attempt:number, lease:string) {
  return "freefall-shadow:grant:"+digest([requestId,attempt,lease]);
}
const grantKey=(binding:string,policy:Policy)=>binding+":"+digest(policy);
const reservationKey=(id:string)=>"freefall-shadow:reserve:"+id;
const outcomeKey=(id:string)=>"freefall-shadow:record:"+id;

export async function lockedRows<T>(request:Request, requestId:string, statement:string, values:unknown[]):Promise<T[]> {
  const connection=sql();
  // Same worker-first lock order as claim. No transaction spans an observation.
  const [, , rows]=await connection.transaction<T[]>([
    connection.query("SELECT id FROM browser_worker_queue_workers WHERE credential_hash=$1 AND revoked_at IS NULL FOR UPDATE",[workerHash(request)]),
    connection.query("SELECT id FROM browser_worker_queue_jobs WHERE id=$1 AND lease_token_hash=$2 FOR UPDATE",[requestId,leaseHash(request)]),
    connection.query(statement,values),
  ]);
  return rows;
}

function offered(request:Request,input:unknown) {
  const body=input as Record<string,unknown>|null;
  return request.headers.get("x-talentos-freefall-shadow")==="1" && body?.atsPreparationOnly===true && body.maxConcurrentJobs===1 &&
    (!body.browserSubmissionOrigins || (Array.isArray(body.browserSubmissionOrigins) && body.browserSubmissionOrigins.length===0));
}

export async function issueFreefallShadowGrant(request:Request,input:unknown,requestId:string,leaseToken:string):Promise<Grant|null> {
  const policy=freefallShadowPolicy();
  if (!policy || !offered(request,input) || !isAiApplyQueueEnabled()) return null;
  const headers=new Headers(request.headers);
  headers.set("x-browser-worker-lease",leaseToken);
  const leasedRequest=new Request(request.url,{headers});
  try {
    await refreshAutomationSnapshot(true);
    if (await isAiApplyPaused() || !await isTicketEventRecordingAvailable()) return null;
    return await withQueueLease(leasedRequest,requestId,async job=>{
      const binding=grantBinding(requestId,job.attempt,leaseHash(leasedRequest));
      const rows=await lockedRows<Grant>(leasedRequest,requestId,`WITH ${eligibleSql()}, issued AS (
        INSERT INTO ai_apply_ticket_events(application_id,candidate_id,request_id,stage,event_type,actor_type,actor_id,payload,idempotency_key)
        SELECT application_id,candidate_id,id::text,'worker','${grantEvent}','worker',worker_id,
          jsonb_build_object('schema',1,'mode','shadow','model','${model}','portal',shadow_portal,'handler',shadow_handler,
            'expiresAt',shadow_expiry,'attempt',attempt),$12 FROM eligible q
        WHERE NOT EXISTS(SELECT FROM ai_apply_ticket_events e WHERE e.application_id=q.application_id AND e.request_id=q.id::text
          AND e.event_type='${grantEvent}' AND e.idempotency_key LIKE $11||':%')
        ON CONFLICT DO NOTHING RETURNING id,payload
      ), chosen AS (
        SELECT id,payload FROM issued UNION ALL SELECT e.id,e.payload FROM ai_apply_ticket_events e JOIN eligible q
          ON e.application_id=q.application_id AND e.candidate_id=q.candidate_id AND e.request_id=q.id::text AND e.actor_id=q.worker_id
        WHERE e.idempotency_key=$12 AND e.event_type='${grantEvent}' AND NOT EXISTS(SELECT FROM issued)
      ) SELECT 1 AS schema,g.id,q.id AS "requestId",q.attempt,q.application_id AS "applicationId",q.candidate_id AS "candidateId",q.job_id AS "jobId",
        q.profile_version AS "profileVersion",q.worker_id AS "workerId",q.shadow_portal AS portal,q.shadow_handler AS handler,
        'shadow' AS mode,'${model}' AS model,(g.payload->>'expiresAt') AS "expiresAt",1 AS "roundLimit"
      FROM eligible q CROSS JOIN chosen g WHERE (g.payload->>'expiresAt')::timestamptz>clock_timestamp()`,
      [...scopeParams(leasedRequest,requestId,policy),binding,grantKey(binding,policy)]);
      const grant=rows[0];
      return grant?{...grant,expiresAt:new Date(grant.expiresAt).toISOString()}:null;
    },"capture");
  }catch{return null;} // Optional shadow must never stop an ordinary preparation claim.
}

type Report = {grantId:string;phase:"reserve"} | {grantId:string;phase:"record";observation:typeof observations[number];decision:typeof decisions[number];elapsedMs:number};
export function parseFreefallShadowReport(value:unknown):Report {
  const input=value as Record<string,unknown>|null;
  if (!input || typeof input.grantId!=="string" || !uuid.test(input.grantId)) throw new BrowserWorkerQueueError(400,"Invalid Freefall Shadow report");
  if (input.phase==="reserve" && exactObject(input,["grantId","phase"])) return {grantId:input.grantId,phase:"reserve"};
  if (input.phase==="record" && exactObject(input,["grantId","phase","observation","decision","elapsedMs"]) &&
      typeof input.observation==="string" && (observations as readonly string[]).includes(input.observation) &&
      typeof input.decision==="string" && (decisions as readonly string[]).includes(input.decision) &&
      typeof input.elapsedMs==="number" && Number.isInteger(input.elapsedMs) && input.elapsedMs>=0 && input.elapsedMs<=3000) return input as Report;
  throw new BrowserWorkerQueueError(400,"Invalid Freefall Shadow report");
}

async function reserveShadow(request:Request,requestId:string,grantId:string) {
  await refreshAutomationSnapshot(true);
  const policy=freefallShadowPolicy();
  if (!policy || !isAiApplyQueueEnabled() || await isAiApplyPaused() || !await isTicketEventRecordingAvailable()) throw unavailable();
  return withQueueLease(request,requestId,async job=>{
    const rows=await lockedRows<{expiresAt:string;duplicate:boolean}>(request,requestId,`WITH ${eligibleSql()}, grant_row AS MATERIALIZED (
      SELECT q.application_id,q.candidate_id,q.id AS request_id,q.worker_id,
        LEAST((g.payload->>'expiresAt')::timestamptz,clock_timestamp()+interval '5 seconds') AS expires_at
      FROM eligible q JOIN ai_apply_ticket_events g ON g.id=$12 AND g.application_id=q.application_id AND g.candidate_id=q.candidate_id
        AND g.request_id=q.id::text AND g.actor_id=q.worker_id AND g.event_type='${grantEvent}' AND g.idempotency_key=$11
      WHERE (g.payload->>'expiresAt')::timestamptz>clock_timestamp()
        AND NOT EXISTS(SELECT FROM ai_apply_ticket_events e WHERE e.idempotency_key=$14)
    ), inserted AS (
      INSERT INTO ai_apply_ticket_events(application_id,candidate_id,request_id,stage,event_type,actor_type,actor_id,payload,idempotency_key)
      SELECT application_id,candidate_id,request_id::text,'worker','${reserveEvent}','worker',worker_id,
        jsonb_build_object('schema',1,'expiresAt',expires_at),$13 FROM grant_row
      ON CONFLICT DO NOTHING RETURNING payload
    ), reserved AS (
      SELECT payload,false AS duplicate FROM inserted UNION ALL SELECT e.payload,true FROM ai_apply_ticket_events e CROSS JOIN grant_row g
      WHERE e.idempotency_key=$13 AND e.event_type='${reserveEvent}' AND NOT EXISTS(SELECT FROM inserted)
    ) SELECT payload->>'expiresAt' AS "expiresAt",duplicate FROM reserved WHERE (payload->>'expiresAt')::timestamptz>clock_timestamp()`,
    [...scopeParams(request,requestId,policy),grantKey(grantBinding(requestId,job.attempt,leaseHash(request)),policy),grantId,reservationKey(grantId),outcomeKey(grantId)]);
    if (!rows[0]) throw unavailable();
    // A pause that lands during the short journal transaction must not return
    // an observation permission. The unused reservation remains as evidence.
    await refreshAutomationSnapshot(true);
    if (await isAiApplyPaused() || !await isTicketEventRecordingAvailable() || Date.parse(rows[0].expiresAt)<=Date.now()) throw unavailable();
    return {reserved:true as const,duplicate:rows[0].duplicate,expiresAt:new Date(rows[0].expiresAt).toISOString()};
  },"capture");
}

async function recordShadow(request:Request,requestId:string,report:Extract<Report,{phase:"record"}>) {
  // Finishing an already reserved observation records evidence only. A pause
  // or replacement policy cannot grant another observation or any action.
  if (!await shadowLedgerAvailable()) throw unavailable();
  return withQueueLease(request,requestId,async job=>{
    const rows=await lockedRows<{duplicate:boolean;identical:boolean}>(request,requestId,`WITH bound AS MATERIALIZED (
      SELECT q.*,(r.payload->>'expiresAt')::timestamptz AS observation_expiry,
        jsonb_build_object('schema',1,'model','${model}','handler',g.payload->>'handler','portal',g.payload->>'portal',
          'observation',$7::text,'decision',$8::text,'elapsedMs',$9::int) AS evidence
      FROM browser_worker_queue_jobs q JOIN browser_worker_queue_workers w ON w.id=q.worker_id AND w.revoked_at IS NULL
      JOIN ai_apply_ticket_events g ON g.id=$5 AND g.idempotency_key LIKE $4||':%' AND g.event_type='${grantEvent}'
        AND g.application_id=q.application_id AND g.candidate_id=q.candidate_id AND g.request_id=q.id::text AND g.actor_id=q.worker_id
      JOIN ai_apply_ticket_events r ON r.idempotency_key=$6 AND r.event_type='${reserveEvent}'
        AND r.application_id=q.application_id AND r.candidate_id=q.candidate_id AND r.request_id=q.id::text AND r.actor_id=q.worker_id
      WHERE q.id=$1 AND w.credential_hash=$2 AND q.lease_token_hash=$3 AND q.status='leased' AND q.lease_expires_at>clock_timestamp()
    ), inserted AS (
      INSERT INTO ai_apply_ticket_events(application_id,candidate_id,request_id,stage,event_type,actor_type,actor_id,payload,idempotency_key)
      SELECT application_id,candidate_id,id::text,'worker','${recordEvent}','worker',worker_id,evidence,$10 FROM bound
      WHERE observation_expiry+interval '10 seconds'>clock_timestamp() ON CONFLICT DO NOTHING RETURNING id
    ) SELECT false AS duplicate,true AS identical FROM inserted UNION ALL
      SELECT true,e.payload=q.evidence FROM ai_apply_ticket_events e CROSS JOIN bound q WHERE e.idempotency_key=$10
        AND e.event_type='${recordEvent}' AND NOT EXISTS(SELECT FROM inserted)`,
    [requestId,workerHash(request),leaseHash(request),grantBinding(requestId,job.attempt,leaseHash(request)),report.grantId,
      reservationKey(report.grantId),report.observation,report.decision,report.elapsedMs,outcomeKey(report.grantId)]);
    if (!rows[0]?.identical) throw unavailable();
    return {recorded:true as const,duplicate:rows[0].duplicate};
  },"capture");
}

export async function reportFreefallShadow(request:Request,requestId:string,value:unknown) {
  if (!uuid.test(requestId)) throw new BrowserWorkerQueueError(400,"Invalid Freefall Shadow request ID");
  workerHash(request);leaseHash(request);
  const report=parseFreefallShadowReport(value);
  return report.phase==="reserve"?reserveShadow(request,requestId,report.grantId):recordShadow(request,requestId,report);
}

async function shadowLedgerAvailable() {
  const schema=await queryOne<{ready:boolean}>(`SELECT EXISTS(SELECT FROM pg_index WHERE indexrelid=to_regclass('ai_apply_ticket_events_idempotency_key_idx')
    AND indrelid=to_regclass('ai_apply_ticket_events') AND indisunique AND indpred IS NOT NULL)
    AND EXISTS(SELECT FROM pg_attribute WHERE attrelid=to_regclass('ai_apply_ticket_events') AND attname='idempotency_key' AND NOT attisdropped) AS ready`);
  return Boolean(schema?.ready);
}

type AuditRow = {
  attempt:number;portal:"greenhouse"|"workday";handler:Handler;model:typeof model;state:"issued"|"reserved"|"recorded";
  grantedAt:string;reservedAt:string|null;recordedAt:string|null;observation:typeof observations[number]|null;
  decision:typeof decisions[number]|null;elapsedMs:number|null;
};

// Explicit projection only. The immutable coded audit survives disabling the
// feature, never returns grant identities, raw payloads or deployment policy.
export async function readFreefallShadowAudit(requestId:string) {
  if (!uuid.test(requestId)) throw new BrowserWorkerQueueError(400,"Invalid Freefall Shadow request ID");
  if (!await shadowLedgerAvailable()) return {available:false,observations:[]};
  const rows=await query<AuditRow>(`SELECT (g.payload->>'attempt')::int AS attempt,g.payload->>'portal' AS portal,
    g.payload->>'handler' AS handler,'${model}' AS model,CASE WHEN o.id IS NOT NULL THEN 'recorded' WHEN r.id IS NOT NULL THEN 'reserved' ELSE 'issued' END AS state,
    g.created_at AS "grantedAt",r.created_at AS "reservedAt",o.created_at AS "recordedAt",
    CASE WHEN o.payload->>'observation'=ANY($2::text[]) THEN o.payload->>'observation' END AS observation,
    CASE WHEN o.payload->>'decision'=ANY($3::text[]) THEN o.payload->>'decision' END AS decision,
    CASE WHEN jsonb_typeof(o.payload->'elapsedMs')='number' AND o.payload->>'elapsedMs' ~ '^[0-9]{1,4}$'
      THEN CASE WHEN (o.payload->>'elapsedMs')::int BETWEEN 0 AND 3000 THEN (o.payload->>'elapsedMs')::int END END AS "elapsedMs"
    FROM browser_worker_queue_jobs q JOIN ai_apply_ticket_events g ON g.request_id=q.id::text AND g.application_id=q.application_id
      AND g.candidate_id=q.candidate_id AND g.actor_id=q.worker_id AND g.event_type='${grantEvent}'
    LEFT JOIN ai_apply_ticket_events r ON r.idempotency_key='freefall-shadow:reserve:'||g.id::text AND r.request_id=q.id::text AND r.event_type='${reserveEvent}'
    LEFT JOIN ai_apply_ticket_events o ON o.idempotency_key='freefall-shadow:record:'||g.id::text AND o.request_id=q.id::text AND o.event_type='${recordEvent}'
    WHERE q.id=$1 AND q.queue_lane='ai_apply' AND g.payload->>'model'='${model}' AND g.payload->>'attempt' IN ('1','2')
      AND ((g.payload->>'portal'='greenhouse' AND g.payload->>'handler'='greenhouse_school_v1') OR
        (g.payload->>'portal'='workday' AND g.payload->>'handler'='workday_menu_v1'))
    ORDER BY g.created_at,g.id LIMIT 2`,[requestId,observations,decisions]);
  return {available:true,observations:rows};
}
