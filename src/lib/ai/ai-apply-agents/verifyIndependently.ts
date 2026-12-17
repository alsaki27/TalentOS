import { queryOne } from "@/server/db/neon";
import { assertNotTruncated, callWithUsageTracking } from "@/lib/ai/routing";
import { textOf } from "@/lib/ai/provider";
import { recordAiApplyAgentRun, type AiApplyAgentOutcome } from "@/server/services/aiApplyAgents/aiApplySuggestions";
import type { RunAiApplyAgentOptions } from "./runAiApplyAgent";
import { verificationContract } from "./verificationContract";
import { reconcileOpinions, VERIFIER_MODEL, VERIFIER_SUFFIX, type VerificationStatus, type Trigger } from "./secondOpinion";

export interface VerificationRecord { status: VerificationStatus; trigger: Trigger; runId?: string }

export async function verifyIndependently<I,O>(options: RunAiApplyAgentOptions<I,O>, primaryModel: string | null,
  startedAt: number, primary: O, trigger: Trigger, primaryBelowThreshold = false) {
  const id = options.automationId;
  function finish(other: O | null, status?: VerificationStatus, runId?: string) {
    const decision = reconcileOpinions(id, primary, other);
    const verification: VerificationRecord = { trigger, runId,
      status: status ?? (decision.agreed ? "agreed" : "disagreed") };
    // A below-threshold response can never supply an action or score. Accept
    // only a fully guarded second response with the same controls and IDs.
    if (primaryBelowThreshold) {
      return { output: id === "ai_apply_form_navigator" && decision.agreed ? other : null, verification };
    }
    return { output: decision.output, verification };
  }
  if (!primaryModel || primaryModel.toLowerCase().includes("qwen")) return finish(null, "not_independent");
  const nav = id === "ai_apply_form_navigator";
  // Count both the pending primary and the independent check against the
  // hourly cap. Navigator checks also consume a round on the current lease.
  const begun = Date.now();
  const version = options.promptVersion + VERIFIER_SUFFIX;
  const app = options.context?.applicationId ?? null;
  const candidate = options.candidateId ?? null;
  let leaseMs = Number.POSITIVE_INFINITY;
  try {
    const budget = await queryOne<{ allowed: boolean; remaining: number | null }>(`
      SELECT (s.mode='suggest' AND
        (SELECT enabled FROM automation_controls WHERE key='ai_apply_pause_all') IS FALSE AND
        (SELECT enabled FROM automation_controls WHERE key='ai_apply_agent_dispatcher') IS TRUE AND
        (SELECT count(*) FROM ai_apply_agent_runs r WHERE r.automation_id=s.automation_id AND
          r.created_at >= now()-interval '1 hour') + 2 <= s.max_calls_per_hour AND
        (NOT $2::boolean OR EXISTS (
          SELECT 1 FROM browser_worker_queue_jobs q WHERE q.id=$3::uuid AND q.status='leased'
            AND q.application_id=$4::uuid AND q.candidate_id=$5::uuid AND q.lease_expires_at > now()
            AND (SELECT count(*) FROM ai_apply_agent_runs n WHERE n.automation_id=s.automation_id
              AND n.application_id=q.application_id AND n.candidate_id=q.candidate_id
              AND n.created_at >= q.started_at) + 2 <= $6::int
        ))) AS allowed,
        CASE WHEN $2::boolean THEN (SELECT floor(extract(epoch FROM (
          least(q.lease_expires_at, coalesce(min(n.created_at - coalesce(n.latency_ms,0) * interval '1 millisecond'), now()) +
             $7::int * interval '1 minute') - now())) * 1000)::float8
          FROM browser_worker_queue_jobs q LEFT JOIN ai_apply_agent_runs n ON n.automation_id=s.automation_id
            AND n.application_id=q.application_id AND n.candidate_id=q.candidate_id AND n.created_at>=q.started_at
          WHERE q.id=$3::uuid GROUP BY q.lease_expires_at) END AS remaining
        FROM ai_apply_agent_settings s WHERE s.automation_id=$1`,
      [id, nav && !!(app || candidate), options.verificationLease?.id ?? null, app, candidate,
        options.verificationLease?.rounds ?? 0, options.verificationLease?.minutes ?? 0]);
    if (budget?.allowed !== true) return finish(null, "limited");
    if (nav && (app || candidate)) leaseMs = (budget.remaining ?? 0) - (Date.now() - begun) - 500;
  } catch { return finish(null, "unavailable"); }
  const timeoutMs = Math.min(leaseMs, options.timeoutMs, (nav ? 35000 : 55000) - (Date.now() - startedAt));
  if (timeoutMs < 1000 || options.context?.signal?.aborted) return finish(null, "limited");
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = options.context?.signal ? AbortSignal.any([timeout, options.context.signal]) : timeout;
  let other: O | null = null;
  let outcome: AiApplyAgentOutcome = "route_error";
  let metadata: {providerName:string; model:string|null; inputTokens:number|null; outputTokens:number|null} | undefined;
  try {
    const json = options.buildUserText(options.input);
    const contract = verificationContract(id,json);
    const response = await callWithUsageTracking(id, { applicationId: app ?? undefined, userId: options.context?.userId,
      promptVersion: version, maxProviderAttempts: 1, aiApplyVerification: true, signal }, async provider => {
      const completion = await provider.send({
        system: contract?.system ?? options.system + " Independently verify the evidence. Abstain on missing or conflicting support. Return only the required JSON.",
        messages:[{ role:"user", content:[{ type:"text",text: contract?.text ?? json }] }],
        tools:[], temperature:0, maxTokens:Math.max(2400, options.maxTokens), timeoutMs, signal,
        responseSchema:contract?.schema ?? options.responseSchema,responseMimeType:"application/json",
      });
      assertNotTruncated(completion,id);
      return textOf(completion.content);
    });
    metadata = response;
    if (response.providerName === "opencode" && response.model === VERIFIER_MODEL && !signal.aborted) {
      const parsed = options.parse(contract ? contract.expand(response.result) : response.result);
      if (parsed && typeof parsed === "object" && "error" in parsed) outcome = "parse_error";
      else {
        const guarded = options.guard(parsed as O, options.input);
        if (guarded && typeof guarded === "object" && "reject" in guarded) outcome = "guard_rejected";
        else { other = guarded as O; outcome = "ok"; }
      }
    }
  } catch { outcome = "route_error"; }
  const runId = await recordAiApplyAgentRun({ automationId:id, candidateId:candidate, applicationId:app, mode:"shadow",
    promptVersion:version, outcome, summary:{ independentCheck:true, trigger },
    provider:metadata?.providerName ?? null, model:metadata?.model ?? null,
    inputTokens:metadata?.inputTokens ?? null, outputTokens:metadata?.outputTokens ?? null,
    latencyMs:Date.now()-begun });
  return finish(other, other ? undefined : "unavailable",runId);
}
