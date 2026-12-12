import { query } from "@/server/db/neon";
import { runAiApplyAgent } from "@/lib/ai/ai-apply-agents/runAiApplyAgent";
import { isExcludedLinkedInOrIndeedHost } from "@/lib/ai/ai-apply-agents/excludedPortals";
import {
  buildFormNavigatorSystemPrompt,
  buildFormNavigatorUserText,
  FORM_NAVIGATOR_RESPONSE_SCHEMA,
  guardFormNavigator,
  parseFormNavigatorOutput,
  type FormNavigatorInput,
  type FormNavigatorOutput,
  type NavigatorControl,
} from "@/lib/ai/ai-apply-agents/formNavigator";
import { BrowserWorkerQueueError, withQueueLease } from "@/server/services/browserWorkerQueueService";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function proposeAiApplyFormNavigation(request: Request, requestId: unknown, raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).some((key) => key !== "pageModel")) {
    throw new BrowserWorkerQueueError(400, "Invalid navigator request");
  }
  const body = raw as Record<string, unknown>;
  const pageModel = parsePageModel(body.pageModel);

  return withQueueLease(request, requestId, async (job) => {
    if (job.queue_lane !== "ai_apply") throw new BrowserWorkerQueueError(403, "Navigator is limited to AI Apply tickets");
    let parsedUrl: URL;
    try { parsedUrl = new URL(job.job_url); } catch { throw new BrowserWorkerQueueError(409, "Pinned posting URL is invalid"); }
    if (parsedUrl.protocol !== "https:" || isExcludedLinkedInOrIndeedHost(parsedUrl.hostname)) {
      throw new BrowserWorkerQueueError(403, "This portal is outside the current navigator pilot");
    }
    if (process.env.TALENTOS_FORM_NAVIGATOR_ENABLED !== "true") {
      return { mode: "off" as const, actions: [], reason: "feature_disabled", confidence: 0 };
    }

    const requestedIds = [...new Set(pageModel.approvedFacts.map((fact) => fact.factId.toLowerCase()))];
    const approvedFacts = requestedIds.length
      ? await query<{ factId: string; question: string }>(
          `SELECT f.id::text AS "factId", f.question
             FROM candidate_application_facts f
            WHERE f.candidate_id = $1::uuid AND f.id = ANY($2::uuid[])
              AND f.review_state = 'approved' AND f.disposition = 'known'
              AND (f.expires_at IS NULL OR f.expires_at > now())
              AND NOT EXISTS (
                SELECT 1 FROM candidate_application_facts newer
                 WHERE newer.candidate_id = f.candidate_id AND newer.id = f.id
                   AND newer.revision > f.revision
              )
            ORDER BY f.id`,
          [job.candidate_id, requestedIds],
        )
      : [];
    if (approvedFacts.length !== requestedIds.length) throw new BrowserWorkerQueueError(409, "Approved facts changed before navigation");

    const input: FormNavigatorInput = { ...pageModel, approvedFacts };
    const result = await runAiApplyAgent<FormNavigatorInput, FormNavigatorOutput>({
      automationId: "ai_apply_form_navigator",
      promptVersion: "form-navigator-v1",
      input,
      candidateId: job.candidate_id,
      context: { applicationId: job.application_id },
      system: buildFormNavigatorSystemPrompt(),
      buildUserText: buildFormNavigatorUserText,
      responseSchema: FORM_NAVIGATOR_RESPONSE_SCHEMA,
      parse: parseFormNavigatorOutput,
      guard: guardFormNavigator,
      summarize: (output) => ({ actionCount: output.actions.length, confidence: output.confidence }),
      confidence: (output) => output.confidence,
      suggestionKind: "form_navigation",
      suggestionPayload: (output) => ({ actions: output.actions, reason: output.reason, confidence: output.confidence }),
      autoAllowed: false,
      maxTokens: 1400,
      timeoutMs: 30000,
    });

    return {
      mode: result.mode,
      actions: result.output?.actions ?? [],
      reason: result.output?.reason ?? result.rejected ?? result.outcome,
      confidence: result.output?.confidence ?? 0,
      ...(result.runId ? { runId: result.runId } : {}),
    };
  });
}

export function parsePageModel(raw: unknown): FormNavigatorInput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new BrowserWorkerQueueError(400, "Invalid page model");
  const model = raw as Record<string, unknown>;
  if (Object.keys(model).some((key) => !["stepHeadings", "controls", "approvedFacts"].includes(key)) ||
      !Array.isArray(model.stepHeadings) || model.stepHeadings.length > 12 ||
      !model.stepHeadings.every((value) => typeof value === "string" && value.length <= 240) ||
      !Array.isArray(model.controls) || model.controls.length > 160 ||
      !Array.isArray(model.approvedFacts) || model.approvedFacts.length > 500) {
    throw new BrowserWorkerQueueError(400, "Invalid page model shape");
  }

  const controls: NavigatorControl[] = model.controls.map((rawControl) => {
    if (!rawControl || typeof rawControl !== "object" || Array.isArray(rawControl)) throw new BrowserWorkerQueueError(400, "Invalid control model");
    const control = rawControl as Record<string, unknown>;
    if (Object.keys(control).some((key) => !["controlId", "role", "label", "required", "options", "currentValueKind", "nearText"].includes(key)) ||
        typeof control.controlId !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(control.controlId) ||
        typeof control.role !== "string" || !/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(control.role) ||
        typeof control.label !== "string" || control.label.length > 160 || typeof control.required !== "boolean" ||
        (control.options !== undefined && (!Array.isArray(control.options) || control.options.length > 80 || !control.options.every((value) => typeof value === "string" && value.length <= 160)) ) ||
        !["empty", "filled", "approved_fact"].includes(String(control.currentValueKind)) ||
        typeof control.nearText !== "string" || control.nearText.length > 240) {
      throw new BrowserWorkerQueueError(400, "Invalid control model");
    }
    return {
      controlId: control.controlId,
      role: control.role as NavigatorControl["role"],
      label: redactPageText(control.label),
      required: control.required,
      options: ((control.options as string[] | undefined) ?? []).map(redactPageText),
      currentValueKind: control.currentValueKind as NavigatorControl["currentValueKind"],
      nearText: redactPageText(control.nearText),
    };
  });

  const ids = new Set<string>();
  const approvedFacts = model.approvedFacts.map((rawFact) => {
    if (!rawFact || typeof rawFact !== "object" || Array.isArray(rawFact)) throw new BrowserWorkerQueueError(400, "Invalid approved fact reference");
    const fact = rawFact as Record<string, unknown>;
    if (Object.keys(fact).some((key) => !["factId", "question"].includes(key)) ||
        typeof fact.factId !== "string" || !UUID.test(fact.factId) || ids.has(fact.factId.toLowerCase()) ||
        typeof fact.question !== "string" || fact.question.trim().length === 0 || fact.question.length > 400) {
      throw new BrowserWorkerQueueError(400, "Invalid approved fact reference");
    }
    ids.add(fact.factId.toLowerCase());
    return { factId: fact.factId, question: redactPageText(fact.question) };
  });
  return { stepHeadings: (model.stepHeadings as string[]).map(redactPageText), controls, approvedFacts: approvedFacts.slice(0, 100) };
}

function redactPageText(value: string): string {
  return value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted email]")
    .replace(/https?:\/\/\S+/gi, "[redacted URL]")
    .replace(/\b(?:\+?\d[\d ().-]{7,}\d)\b/g, "[redacted number]")
    .slice(0, 300);
}
