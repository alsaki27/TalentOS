import { query } from "@/server/db/neon";
import type { SchemaPresence, SchemaStatus } from "@/lib/aiApplySchemaTypes";

// Read-only, catalog queries only: says whether the objects a migration in
// sql/neon_fixes creates exist. It reads no application row, and it cannot show
// that a migration was applied in full or with its data.
//
// Object spec, by prefix:
//   t:table  c:table.column  f:function  i:index  g:table.trigger  k:table.constraint
//   b:function~text in its body    d:table.constraint~text in its definition
//   x:table.constraint~text        passes when the table exists and the constraint of that name no longer has the text
export const AI_APPLY_MIGRATIONS: ReadonlyArray<readonly [file: string, objects: readonly string[]]> = [
  ["136_candidate_application_facts", ["t:candidate_application_facts"]],
  ["145_browser_worker_queue", ["t:browser_worker_queue_workers", "t:browser_worker_queue_jobs", "f:protect_browser_worker_queue_job"]],
  ["146_candidate_wide_application_facts", ["f:normalize_candidate_application_fact_scope"]],
  ["152_ai_apply_queue_routing", ["c:browser_worker_queue_workers.advertised_candidate_ids", "c:browser_worker_queue_jobs.queue_lane",
    "t:browser_worker_queue_handoffs", "t:browser_worker_queue_routing_events"]],
  ["153_browser_worker_submission_attempts", ["t:browser_worker_submission_attempts"]],
  ["154_browser_worker_working_hours", ["c:browser_worker_queue_workers.next_claim_at", "c:browser_worker_queue_jobs.pickup_after"]],
  ["155_browser_worker_employer_receipts", ["c:browser_worker_queue_workers.browser_submission_origins", "c:browser_worker_queue_jobs.browser_policy"]],
  ["156_candidate_application_team", ["t:candidate_application_team", "f:replace_candidate_application_team"]],
  ["159_job_easy_apply_checks", ["t:job_easy_apply_checks", "f:job_easy_apply_posting_key"]],
  ["163_candidate_employer_account_ledger", ["t:candidate_employer_accounts", "t:candidate_employer_account_events"]],
  ["164_candidate_account_mail_events", ["t:candidate_account_mail_events", "t:candidate_account_mail_backfills"]],
  ["165_ae_live_browser_handoff", ["t:browser_handoff_tickets", "t:browser_handoff_events"]],
  ["166_candidate_employer_account_ticket_reviews", ["t:candidate_employer_account_ticket_reviews"]],
  ["167_ats_preparation_worker_origins", ["c:browser_worker_queue_workers.ats_preparation_origins"]],
  ["168_candidate_employer_credentials", ["t:candidate_employer_credentials", "t:candidate_employer_credential_events"]],
  ["169_global_application_answers", ["t:global_application_answers", "t:global_application_answer_events"]],
  ["170_parked_browser_handoffs", ["c:browser_worker_queue_jobs.parked_resume_pending", "c:browser_handoff_tickets.park_lease_token_hash",
    "k:browser_worker_queue_jobs.browser_worker_queue_park_status_check"]],
  ["171_ae_employer_credential_versions", ["t:candidate_employer_credential_versions", "t:candidate_employer_credential_version_events"]],
  ["172_ae_credential_capture_rate_limits", ["t:candidate_employer_credential_capture_rate_limits"]],
  ["173_ai_apply_agents_catalog", []],
  ["174_ai_apply_agent_runtime", ["t:ai_apply_agent_settings", "t:ai_apply_agent_runs", "t:ai_apply_agent_suggestions"]],
  ["175_ai_apply_ticket_timeline_outbox", ["t:ai_apply_ticket_events", "t:ai_apply_outbox"]],
  ["176_ai_apply_agent_hourly_caps", ["c:ai_apply_agent_settings.max_calls_per_hour"]],
  ["177_employer_account_recovery", ["t:employer_account_recovery_requests", "t:employer_account_recovery_secrets",
    "t:employer_account_recovery_events", "t:employer_account_orchestrator_states"]],
  ["178_ai_apply_destination_resolver", []],
  ["179_ai_apply_candidate_question_threads", ["t:ai_apply_candidate_question_threads"]],
  ["180_ai_apply_ticket_event_idempotency", ["c:ai_apply_ticket_events.idempotency_key"]],
  ["181_ai_apply_answer_match_decisions", ["t:ai_apply_answer_match_decisions"]],
  ["182_automation_controls", ["t:automation_controls", "t:ai_apply_pilot_candidates"]],
  ["183_ai_apply_candidate_question_loop", ["c:ai_apply_agent_suggestions.source_request_id", "t:ai_apply_candidate_question_sends",
    "c:ai_apply_candidate_question_threads.email_communication_id"]],
  ["184_submission_answer_reviews", ["c:candidate_submission_records.approved_at", "c:candidate_submission_records.application_fact_id"]],
  ["185_submission_record_dismissal", ["c:candidate_submission_records.dismissed_at"]],
  ["186_remove_legacy_queue_result_check", ["k:browser_worker_queue_jobs.browser_worker_queue_park_result_check",
    "x:browser_worker_queue_jobs.browser_worker_queue_jobs_check1~result_hash"]],
  ["188_ai_apply_recovery_coordinator", []],
  ["189_job_platform_registry", ["t:job_platforms", "c:jobs.listing_platform_id", "c:jobs.application_platform_id",
    "f:classify_job_listing_platform"]],
  ["190_portal_coverage", ["t:portal_profiles", "t:portal_playbook_versions", "t:portal_discovery_cases",
    "c:browser_worker_queue_workers.portal_playbook_support", "c:browser_worker_queue_jobs.portal_playbook_id"]],
  ["191_job_application_routes", ["t:job_application_routes", "t:job_source_observations", "t:job_application_route_observations",
    "t:job_application_route_cases", "f:job_application_posting_key", "f:record_job_application_route_observation"]],
  ["192_application_route_queue_binding", ["c:browser_worker_queue_workers.application_route_support",
    "c:browser_worker_queue_jobs.application_route_id", "c:browser_worker_queue_jobs.application_route_posting_key"]],
  ["193_recovery_verification_link", ["d:employer_account_recovery_secrets.employer_account_recovery_secrets_payload_kind_check~verification_link"]],
  ["194_playbook_bot_account_policy", ["k:portal_playbook_versions.portal_playbook_versions_account_policy_check"]],
  ["195_candidate_employer_terms_authorization", ["t:candidate_employer_terms_authorizations", "t:candidate_employer_terms_authorization_events"]],
  ["196_ticketless_credentials", ["k:candidate_employer_credential_versions.candidate_employer_credential_versions_application_required"]],
  ["198_candidate_portal_questions", ["t:candidate_portal_questions", "f:capture_candidate_portal_questions",
    "g:browser_worker_queue_jobs.queue_portal_question_capture"]],
  ["199_require_stored_approved_pdf", ["b:require_approved_evidence_resume~approved_pdf_staging"]],
  ["200_worker_ai_apply_concurrency", ["c:browser_worker_queue_workers.max_ai_apply_concurrent_jobs",
    "i:browser_worker_queue_worker_ai_candidate_lease"]],
  ["201_lab_worker_controls", ["c:browser_worker_queue_workers.lab_controls", "t:lab_worker_control_events"]],
  ["202_ai_apply_interventions", ["t:ai_apply_interventions"]],
  ["203_ai_apply_portal_grants", ["t:ai_apply_portal_grants", "c:browser_worker_queue_jobs.portal_access_id"]],
  ["204_ai_apply_route_identity", ["c:ai_apply_portal_grants.opening_key", "c:browser_worker_queue_jobs.portal_opening_key",
    "f:ai_apply_route_identity_issue"]],
  ["205_ai_apply_manual_packets", ["t:ai_apply_manual_packets", "f:ai_apply_packet_held"]],
  ["206_ai_apply_portal_inspection", ["t:ai_apply_inspections"]],
  ["207_ai_apply_generic_permissions", ["c:ai_apply_portal_grants.generic_playbook_id", "f:ai_apply_generic_permitted"]],
  ["208_ai_apply_question_links", ["t:ai_apply_question_links"]],
  ["209_ai_apply_resumed_evidence", ["c:browser_worker_queue_jobs.ai_answer_evidence"]],
  ["210_ai_apply_visual_policies", ["t:ai_apply_visual_policies", "t:ai_apply_visual_grants"]],
  ["211_ai_apply_visual_rounds", ["t:ai_apply_visual_rounds", "f:ai_visual_uncertain"]],
  ["212_ai_apply_visual_reviews", ["t:ai_apply_visual_reviews"]],
  ["213_ai_apply_visual_cases", ["f:record_visual_case", "i:portal_visual_case_round_once"]],
  ["214_ai_apply_visual_controls", ["t:ai_apply_visual_stops", "t:ai_apply_visual_limits", "f:visual_stopped"]],
  ["215_ai_apply_review_proof", ["c:ai_apply_manual_packets.review_request_id", "f:guard_review_proof"]],
  ["216_ai_apply_proof_evidence", ["c:ai_apply_manual_packets.review_proof_id", "f:keep_review_evidence"]],
  ["217_ai_apply_freefall_agent", []],
  ["219_ai_apply_question_normaliser", ["t:ai_apply_question_aliases"]],
  ["220_ai_apply_answer_auditor", []],
  ["221_ai_apply_gap_finder", []],
  ["222_ai_apply_prompt_versions", ["c:ai_apply_agent_settings.live_prompt_version", "c:ai_apply_agent_settings.challenger_prompt_version",
    "c:ai_apply_agent_settings.previous_prompt_version", "c:ai_apply_agent_settings.live_prompt_since"]],
];

interface Probe { i: number; kind: string; name: string; tbl: string | null; contains: string | null }

function parseProbe(spec: string, i: number): Probe {
  const [kind, rest] = [spec.slice(0, 1), spec.slice(2)];
  const [target, contains = null] = rest.split("~");
  const dot = target.indexOf(".");
  return { i, kind, name: dot < 0 ? target : target.slice(dot + 1), tbl: dot < 0 ? null : target.slice(0, dot), contains };
}

const describe: Record<string, string> = {
  t: "table", c: "column", f: "function", i: "index", g: "trigger", k: "constraint",
  b: "updated function", d: "updated constraint", x: "old constraint still present",
};

const PROBE_SQL = `SELECT p.i, CASE p.kind
    WHEN 't' THEN to_regclass(p.name) IS NOT NULL
    WHEN 'i' THEN to_regclass(p.name) IS NOT NULL
    WHEN 'c' THEN EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid=to_regclass(p.tbl) AND a.attname=p.name AND NOT a.attisdropped)
    WHEN 'f' THEN EXISTS (SELECT 1 FROM pg_proc f WHERE f.proname=p.name AND pg_function_is_visible(f.oid))
    WHEN 'b' THEN EXISTS (SELECT 1 FROM pg_proc f WHERE f.proname=p.name AND pg_function_is_visible(f.oid) AND strpos(f.prosrc,p.contains)>0)
    WHEN 'g' THEN EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid=to_regclass(p.tbl) AND g.tgname=p.name)
    WHEN 'k' THEN EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid=to_regclass(p.tbl) AND k.conname=p.name)
    WHEN 'd' THEN EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid=to_regclass(p.tbl) AND k.conname=p.name
      AND strpos(pg_get_constraintdef(k.oid),p.contains)>0)
    WHEN 'x' THEN to_regclass(p.tbl) IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint k
      WHERE k.conrelid=to_regclass(p.tbl) AND k.conname=p.name AND strpos(pg_get_constraintdef(k.oid),p.contains)>0)
    ELSE false END AS present
  FROM jsonb_to_recordset($1::jsonb) AS p(i int, kind text, name text, tbl text, contains text)`;

export async function readAiApplySchemaPresence(): Promise<SchemaPresence> {
  const probes = AI_APPLY_MIGRATIONS.flatMap(([, objects]) => objects).map(parseProbe);
  const rows = await query<{ i: number; present: boolean }>(PROBE_SQL, [JSON.stringify(probes)]);
  const present = new Set(rows.filter(row => row.present === true).map(row => Number(row.i)));
  let index = 0;
  const migrations = AI_APPLY_MIGRATIONS.map(([file, objects]) => {
    const missing = objects.map(() => probes[index++]).filter(probe => !present.has(probe.i))
      .map(probe => `${describe[probe.kind]} ${probe.tbl && probe.kind !== "b" ? `${probe.tbl}.` : ""}${probe.name}`);
    const status: SchemaStatus = !objects.length ? "not_checkable" : !missing.length ? "present"
      : missing.length === objects.length ? "missing" : "partial";
    return { file, status, missing };
  });
  return { generatedAt: new Date().toISOString(), migrations };
}
