import { execute, query, queryOne } from "@/server/db/neon";
import { classifyDestination, isDestinationResolverAggregatorSource, type DestinationAtsFamily } from "@/lib/ai/ai-apply-agents/destinationResolver";
import { isExcludedLinkedInOrIndeedHost } from "@/lib/ai/ai-apply-agents/excludedPortals";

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
}

export async function listAiApplySuggestionDesk(viewerId: string, canManage: boolean): Promise<AiApplyDeskSuggestion[]> {
  return query<AiApplyDeskSuggestion>(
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
        AND NOT (s.automation_id='ai_apply_destination_resolver' AND s.kind='destination_resolution' AND $3='accepted')
        AND NOT (s.kind IN ('candidate_fact_request','candidate_email_answer') AND $3 IN ('accepted','edited'))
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
