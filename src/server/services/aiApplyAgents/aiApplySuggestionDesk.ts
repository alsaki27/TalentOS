import { execute, query, queryOne } from "@/server/db/neon";
import { classifyDestination, isDestinationResolverAggregatorSource, type DestinationAtsFamily } from "@/lib/ai/ai-apply-agents/destinationResolver";
import { isExcludedLinkedInOrIndeedHost } from "@/lib/ai/ai-apply-agents/excludedPortals";
import { configuredEmployerPolicies, pinnedJobUrlSql, registeredPreparationSites } from "../browserWorkerEmployerPolicy";
import { extractAllIdentities } from "@/lib/jobUrlFingerprint";
import { currentPostingSuggestionSql } from "./postingLiveness";
import { approvedHistorySql, currentApprovedFactSql, currentFactSql } from "./answerMemory";

export interface AiApplyDeskSuggestion {
  id: string;
  automation_id: string;
  agent_label: string;
  kind: string;
  status: string;
  payload: Record<string, unknown>;
  evidence: Record<string, unknown>;
  created_at: string;
  application_id: string;
  app_number: number | null;
  candidate_id: string;
  candidate_name: string;
  job_title: string;
  company_name: string;
  listing_platform_id: string | null;
  listing_platform_status: string | null;
  listing_platform_source: string | null;
  application_platform_id: string | null;
  application_platform_status: string | null;
  /** An employer link that may be confirmed together with others. */
  batch_ready?: boolean;
}

// The same predicate must hold when displaying a draft and in the actual
// decision statement. A worker retry, reassignment or revocation can happen
// after the AE has opened the desk. Never trust a client-supplied source list.
// Extract only a well-formed UUID before casting. A malformed reference must
// hide that draft without interrupting unrelated suggestions.
const citationFactIds = `ARRAY[substring(citation->>'ref' FROM
  '^(?:(?:fact|history):)?([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(?::[1-9][0-9]*)?$')::uuid]`;
// preparationEvidence.evidenceId produces UUIDv8 references to the bound
// profile and résumé. Those IDs do not refer to candidate_application_facts.
const preparationEvidenceId = "'^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$'";
export const currentAnswerDraft = `(
  (s.kind <> 'answer_draft' AND s.automation_id <> 'ai_apply_answer_drafter') OR (
    s.kind='answer_draft' AND s.automation_id='ai_apply_answer_drafter'
    AND s.candidate_id=app.candidate_id AND app.applied_at IS NULL AND app.ae_applied_at IS NULL
    AND COALESCE(app.application_stage,app.ae_stage)='ready_for_application'
    AND app.status IN ('ready_for_application','assigned','in_progress','stacked')
    AND s.source_request_id=(SELECT latest.id FROM browser_worker_queue_jobs latest
      WHERE latest.application_id=app.id ORDER BY latest.created_at DESC, latest.id DESC LIMIT 1)
    AND EXISTS (
      SELECT 1 FROM browser_worker_queue_jobs q
      JOIN jobs j ON j.id=q.job_id AND j.is_active
      JOIN candidates person ON person.id=q.candidate_id AND person.status='active'
        AND COALESCE(person.pipeline_stage,'not_started') NOT IN ('paused','placed','dropped')
      WHERE q.id=s.source_request_id AND q.application_id=app.id AND q.job_id=app.job_id
        AND q.candidate_id=app.candidate_id AND q.queue_lane='ai_apply' AND q.status='needs_human'
        AND q.job_url=${pinnedJobUrlSql()}
        AND q.result->>'reason' IN ('missing_required_answers','missing_verified_contact')
        AND jsonb_typeof(q.result->'missingQuestions')='array' AND s.source_question_index BETWEEN 0 AND 49
        AND jsonb_typeof(s.payload->'question')='string'
        AND q.result->'missingQuestions'->s.source_question_index::int=s.payload->'question'
        -- A run can remain open for other questions after this one was answered.
        AND NOT EXISTS (
          SELECT 1 FROM candidate_application_facts af WHERE ${currentFactSql("app.candidate_id")}
            AND af.source_kind='document' AND af.source_ref LIKE ('staff-entry:%:worker-request:' || q.id::text)
            AND af.question_key=lower(regexp_replace(btrim(s.payload->>'question'),'[[:space:]]+',' ','g'))
        )
        AND NOT EXISTS (SELECT 1 FROM browser_worker_queue_routing_events reset
          WHERE reset.application_id=app.id AND reset.created_at>q.completed_at
            AND reset.reason IN ('manual_takeover','staff_reset_waiting_worker','staff_reset'))
    )
    AND s.payload->'sources'=s.evidence->'sources'
    AND CASE WHEN jsonb_typeof(s.payload->'sources')='array' THEN
      jsonb_array_length(s.payload->'sources') BETWEEN 1 AND 5
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(s.payload->'sources') citation
        WHERE (CASE citation->>'type'
          WHEN 'submission_history' THEN EXISTS (
            SELECT 1 FROM (${approvedHistorySql("app.candidate_id", citationFactIds)}) eligible
            WHERE eligible.ref=citation->>'ref'
          )
          WHEN 'fact' THEN citation->>'ref' ~ ${preparationEvidenceId} OR EXISTS (
            SELECT 1 FROM (${currentApprovedFactSql("app.candidate_id", citationFactIds)}) eligible
            WHERE eligible.ref=citation->>'ref'
              OR (eligible.legacy_id=citation->>'ref' AND eligible.reviewed_at<=s.created_at)
          )
          WHEN 'resume' THEN citation->>'ref'='resume_summary'
        END) IS NOT TRUE
      ) ELSE false END
  )
)`;

export async function listAiApplySuggestionDesk(viewerId: string, canManage: boolean): Promise<AiApplyDeskSuggestion[]> {
  const suggestions = await query<AiApplyDeskSuggestion>(
    `SELECT s.id::text, s.automation_id, a.label AS agent_label, s.kind, s.status, s.payload, s.evidence,
            s.created_at::text, s.application_id::text, s.candidate_id::text, c.name AS candidate_name,
            app.app_number, j.title AS job_title, j.company AS company_name,
            to_jsonb(j)->>'listing_platform_id' AS listing_platform_id,to_jsonb(j)->>'listing_platform_status' AS listing_platform_status,
            to_jsonb(j)->>'listing_platform_source' AS listing_platform_source,to_jsonb(j)->>'application_platform_id' AS application_platform_id,
            to_jsonb(j)->>'application_platform_status' AS application_platform_status
       FROM ai_apply_agent_suggestions s
       JOIN ai_automations a ON a.id=s.automation_id
       JOIN applications app ON app.id=s.application_id
       JOIN candidates c ON c.id=s.candidate_id AND c.id=app.candidate_id
       JOIN jobs j ON j.id=app.job_id
      WHERE s.status IN ('proposed','sending','accepting') AND ($2::boolean OR app.assigned_to_user_id=$1::uuid)
        AND ${currentAnswerDraft}
        AND ${currentPostingSuggestionSql("s","j")}
        -- A confirmed wording applies to every candidate, so only managers decide it.
        AND ($2::boolean OR s.kind <> 'question_alias')
        -- Editing or retiring either answer settles the finding.
        AND (s.kind <> 'answer_audit_flag' OR NOT EXISTS (
          SELECT 1 FROM (VALUES (s.payload->>'answerId',s.payload->>'revision'),(s.payload->>'againstId',s.payload->>'againstRevision')) cited(id,revision)
           WHERE cited.id IS NOT NULL AND NOT EXISTS (
             SELECT 1 FROM candidate_application_facts f WHERE f.id::text=cited.id AND f.revision::text=cited.revision
               AND f.candidate_id=s.candidate_id AND f.review_state='approved'
               AND NOT EXISTS (SELECT 1 FROM candidate_application_facts newer WHERE newer.id=f.id AND newer.revision>f.revision))))
        AND (s.kind <> 'recovery_plan' OR (
          app.applied_at IS NULL AND app.ae_applied_at IS NULL AND j.is_active IS TRUE
          AND COALESCE(app.application_stage,app.ae_stage)='ready_for_application'
          AND app.status IN ('ready_for_application','assigned','in_progress','stacked')
          AND s.source_request_id=(SELECT q.id FROM browser_worker_queue_jobs q
            WHERE q.application_id=app.id ORDER BY q.created_at DESC,q.id DESC LIMIT 1)
          AND EXISTS (SELECT 1 FROM browser_worker_queue_jobs q WHERE q.id=s.source_request_id
            AND q.status IN ('needs_human','failed') AND q.job_id=j.id AND q.candidate_id=app.candidate_id
            AND q.job_url=COALESCE(NULLIF(BTRIM(j.apply_url),''),BTRIM(j.source_url))
            AND q.result->>'reason'=s.payload->>'reason')))
      ORDER BY s.created_at DESC, s.id DESC LIMIT 100`, [viewerId, canManage],
  );
  const ready = await batchReadyDestinations(suggestions
    .filter(item => item.kind === "destination_resolution" && item.status === "proposed").map(item => item.id));
  return suggestions.map(item => ready.has(item.id) ? { ...item, batch_ready: true } : item);
}

// One AE click may cover several employer links only when each one is on an
// approved site and names the same job number as its own listing.
export async function batchReadyDestinations(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await query<DestinationSuggestionRow & { method: string | null; identities: string[] | null }>(
    `SELECT s.id::text, s.application_id::text, app.job_id::text,
            s.payload->>'resolvedUrl' AS resolved_url, s.payload->>'host' AS host,
            s.payload->>'atsFamily' AS ats_family, s.evidence->>'method' AS method,
            COALESCE(NULLIF(BTRIM(j.apply_url),''), BTRIM(j.source_url)) AS source_url, j.company_website,
            ARRAY(SELECT ji.identity FROM job_identities ji WHERE ji.job_id=j.id) AS identities
       FROM ai_apply_agent_suggestions s
       JOIN applications app ON app.id=s.application_id AND app.candidate_id=s.candidate_id
       JOIN jobs j ON j.id=app.job_id AND j.is_active IS TRUE
      WHERE s.id=ANY($1::uuid[]) AND s.automation_id='ai_apply_destination_resolver'
        AND COALESCE(app.application_stage, app.ae_stage)='ready_for_application'
        AND app.applied_at IS NULL AND app.ae_applied_at IS NULL
        AND app.status IN ('ready_for_application','assigned','in_progress','stacked')`, [ids],
  );
  const sites = [...registeredPreparationSites(), ...configuredEmployerPolicies()];
  return new Set(rows.filter(row => {
    const url = validateDestinationProposal(row);
    if (!url) return false;
    const site = sites.find(item => item.origin === new URL(url).origin);
    if (!site || ("jobUrls" in site && site.jobUrls && !site.jobUrls.includes(url))) return false;
    // A page-data link is built from the listing's own job number. Any other
    // link needs that number already on record for this job.
    return row.method === "page_data" ||
      extractAllIdentities([url]).some(({ identity }) => row.identities?.includes(identity));
  }).map(row => row.id));
}

export async function decideAiApplySuggestionForViewer(input: {
  suggestionId: string;
  viewerId: string;
  canManage: boolean;
  decision: "accepted" | "edited" | "rejected";
  payload?: Record<string, unknown>;
}): Promise<boolean> {
  const result = await execute(
    `UPDATE ai_apply_agent_suggestions s
        SET status=$3,decided_by=$2::uuid,decided_at=now(),
            payload=CASE WHEN $5::jsonb IS NULL THEN s.payload ELSE $5::jsonb END
       FROM applications app
      WHERE s.application_id=app.id AND s.id=$1::uuid AND s.status='proposed'
        AND ${currentAnswerDraft}
        AND (s.kind <> 'answer_draft' OR $5::jsonb IS NULL OR (
          $5::jsonb->'sources'=s.payload->'sources' AND $5::jsonb->'question'=s.payload->'question'))
        AND NOT (s.automation_id='ai_apply_destination_resolver' AND s.kind='destination_resolution' AND $3='accepted')
        AND NOT (s.kind IN ('candidate_fact_request','candidate_email_answer','question_alias','answer_audit_flag') AND $3 IN ('accepted','edited'))
        AND ($4::boolean OR s.kind <> 'question_alias')
        AND ($4::boolean OR app.assigned_to_user_id=$2::uuid)`,
    [input.suggestionId, input.viewerId, input.decision, input.canManage,
      input.payload === undefined ? null : JSON.stringify(input.payload)],
  );
  return result.rowCount === 1;
}

type DestinationSuggestionRow = {
  id: string;
  application_id: string;
  job_id: string;
  resolved_url: string;
  host: string;
  ats_family: string;
  source_url: string;
  company_website: string | null;
};

const destinationFamilies = new Set<DestinationAtsFamily>([
  "greenhouse", "lever", "ashby", "workday", "paycom", "paylocity", "employer",
]);

function validateDestinationProposal(row: DestinationSuggestionRow): string | null {
  if (!destinationFamilies.has(row.ats_family as DestinationAtsFamily)) return null;
  let destination: URL;
  try { destination = new URL(row.resolved_url); } catch { return null; }
  if (destination.href !== row.resolved_url || destination.protocol !== "https:" || destination.username ||
      destination.password || destination.hash || destination.href.length > 2048 || destination.pathname === "/" ||
      destination.hostname.toLowerCase() !== row.host.toLowerCase() || isExcludedLinkedInOrIndeedHost(destination.hostname)) return null;
  if (!isDestinationResolverAggregatorSource(row.source_url)) return null;
  let approvedEmployerDomains: string[] = [];
  if (row.company_website) {
    try { approvedEmployerDomains = [new URL(row.company_website).hostname.toLowerCase()]; } catch { /* no trusted company domain */ }
  }
  return classifyDestination(destination.hostname, approvedEmployerDomains) === row.ats_family
    ? destination.href : null;
}

/** Apply an AE-approved resolver proposal to the shared job destination, then route its ticket.
 * The original source_url remains unchanged for provenance and audit.
 */
export async function applyAiApplyDestinationSuggestionForViewer(input: {
  suggestionId: string;
  viewerId: string;
  canManage: boolean;
}): Promise<{ applicationId: string; destinationUrl: string } | null> {
  const row = await queryOne<DestinationSuggestionRow>(
    `SELECT s.id::text, s.application_id::text, app.job_id::text,
            s.payload->>'resolvedUrl' AS resolved_url, s.payload->>'host' AS host,
            s.payload->>'atsFamily' AS ats_family,
            COALESCE(NULLIF(BTRIM(j.apply_url),''), BTRIM(j.source_url)) AS source_url,
            j.company_website
       FROM ai_apply_agent_suggestions s
       JOIN applications app ON app.id=s.application_id AND app.candidate_id=s.candidate_id
       JOIN jobs j ON j.id=app.job_id
      WHERE s.id=$1::uuid AND s.status='proposed'
        AND s.automation_id='ai_apply_destination_resolver' AND s.kind='destination_resolution'
        AND ($3::boolean OR app.assigned_to_user_id=$2::uuid)
        AND COALESCE(app.application_stage, app.ae_stage)='ready_for_application'
        AND app.applied_at IS NULL AND app.ae_applied_at IS NULL
        AND app.status IN ('ready_for_application','assigned','in_progress','stacked')`,
    [input.suggestionId, input.viewerId, input.canManage],
  );
  if (!row) return null;
  const destinationUrl = validateDestinationProposal(row);
  if (!destinationUrl) throw new Error("Destination proposal failed the employer and portal checks.");

  const changed = await queryOne<{ application_id: string; destination_url: string }>(
    `WITH target AS MATERIALIZED (
       SELECT s.id, s.application_id, app.job_id
         FROM ai_apply_agent_suggestions s
         JOIN applications app ON app.id=s.application_id AND app.candidate_id=s.candidate_id
         JOIN jobs j ON j.id=app.job_id
         WHERE s.id=$1::uuid AND s.status='proposed'
          AND s.automation_id='ai_apply_destination_resolver' AND s.kind='destination_resolution'
          AND ($3::boolean OR app.assigned_to_user_id=$2::uuid)
          -- Only a ticket still waiting at Ready for AE Application may change
          -- the shared job link; earlier and applied tickets are never touched.
          AND COALESCE(app.application_stage, app.ae_stage)='ready_for_application'
          AND app.applied_at IS NULL AND app.ae_applied_at IS NULL
        AND app.status IN ('ready_for_application','assigned','in_progress','stacked')
          AND s.payload->>'resolvedUrl'=$4 AND s.payload->>'host'=$5 AND s.payload->>'atsFamily'=$6
          AND COALESCE(NULLIF(BTRIM(j.apply_url),''),BTRIM(j.source_url))=$7
        FOR UPDATE OF s, app, j
     ), updated_job AS (
       UPDATE jobs j SET apply_url=$4, updated_at=now()
         FROM target t WHERE j.id=t.job_id AND j.is_active IS TRUE
         RETURNING t.id AS suggestion_id, t.application_id
     ), accepted AS (
       UPDATE ai_apply_agent_suggestions s
          SET status='accepted', decided_by=$2::uuid, decided_at=now()
         FROM updated_job u WHERE s.id=u.suggestion_id AND s.status='proposed'
         RETURNING u.application_id
     )
     SELECT application_id::text, $4::text AS destination_url FROM accepted`,
    [input.suggestionId, input.viewerId, input.canManage, destinationUrl, row.host, row.ats_family, row.source_url],
  );
  return changed ? { applicationId: changed.application_id, destinationUrl: changed.destination_url } : null;
}
