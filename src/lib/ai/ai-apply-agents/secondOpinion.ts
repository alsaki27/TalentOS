import type { AiApplyAgentId } from "@/server/services/aiApplyAgents/aiApplyAgentSettings";
import type { AnswerMatcherOutput } from "./answerMatcher";
import type { AnswerDrafterOutput } from "./answerDrafter";
import type { FormNavigatorInput, FormNavigatorOutput } from "./formNavigator";
import type { ReviewCheckerOutput } from "./reviewChecker";
import type { BlockerTriageOutput } from "./blockerTriage";
import type { NormaliserOutput } from "./questionNormaliser";
import { auditFlagKey, type AuditOutput } from "./answerAuditor";
import type { StuckOutput } from "./stuckStep";
import type { PostingScreenerOutput } from "./postingScreener";
import { normalizeApplicationQuestion } from "@/lib/candidateApplicationFacts";

export const VERIFIER_MODEL = "qwen3.7-plus";
export const VERIFIER_SUFFIX = "-verify-v1";
export const VERIFIER_INSTRUCTION = " Independently verify the evidence. Abstain on missing or conflicting support. Return only the required JSON.";
export type VerificationStatus = "agreed" | "disagreed" | "unavailable" | "not_independent" | "limited";
export type Trigger = "unknown" | "uncertain" | "conflict" | "conversion" | "citation" | "review";

// An agent with a case here must also be named in the check at the top of
// getProviderForAutomation, or its second opinion always fails.
// Called only after the ordinary parser and guard. Never give Qwen the first
// model's proposed answer, any extra facts or a second source of authority.
export function verificationTrigger(agent: AiApplyAgentId, input: unknown, raw: unknown, result: unknown): Trigger | null {
  switch (agent) {
    case "ai_apply_answer_drafter": {
      const draft = result as AnswerDrafterOutput;
      if (draft.needsCandidate) return "unknown";
      if (draft.sources?.some(s => s.type === "resume" || s.type === "submission_history")) return "citation";
      return draft.confidence < 0.95 ? "uncertain" : null;
    }
    case "ai_apply_answer_matcher": {
      const rows = (result as AnswerMatcherOutput).matches ?? [];
      if (rows.some(m => "convertedValue" in m)) return "conversion";
      return rows.some(m => !m.sameMeaning || m.confidence < 0.95) ? "uncertain" : null;
    }
    case "ai_apply_form_navigator": {
      const proposal = result as FormNavigatorOutput;
      if (!proposal.actions) return null;
      if (proposal.actions.length < (input as FormNavigatorInput).controls.length ||
          proposal.actions.some(a => a.type === "stop")) return "unknown";
      return proposal.confidence <= 0.95 ? "uncertain" : null;
    }
    case "ai_apply_blocker_triage": {
      const triage = result as BlockerTriageOutput;
      if ((raw as BlockerTriageOutput).lane !== triage.lane) return "conflict";
      return triage.confidence < 0.95 ? "uncertain" : null;
    }
    case "ai_apply_posting_screener":
      return (result as PostingScreenerOutput).verdict === "hold" ? "conflict" : null;
    case "ai_apply_answer_auditor": return "conflict";
    case "ai_apply_question_normaliser":
      return (result as NormaliserOutput).matches.some(match => match.key !== "none") ? "conflict" : null;
    case "ai_apply_freefall": {
      const plan = result as StuckOutput;
      return plan.remedy !== "stop" && plan.confidence < 0.85 ? "uncertain" : null;
    }
    case "ai_apply_review_checker":
      return (result as ReviewCheckerOutput).overall === "check_first" ? "review" : null;
    default: return null;
  }
}

// Compare values only after both results have passed the same policy.
// A second opinion may withhold a proposal, never introduce or upgrade one.
export function reconcileOpinions<O>(agent: AiApplyAgentId, first: O, other: O | null) {
  const finish = (value: unknown, agreed: boolean) => ({ output: value as O | null, agreed });
  switch (agent) {
    case "ai_apply_answer_drafter": {
      const a = first as AnswerDrafterOutput, b = other as AnswerDrafterOutput | null;
      if (a.needsCandidate) return finish(a, !!b?.needsCandidate);
      const agrees = b && !b.needsCandidate && b.proposedValue === a.proposedValue &&
        a.valueKind === b.valueKind && b.confidence >= 0.95;
      return agrees ? finish(a, true) : finish({ ...a, needsCandidate: true, proposedValue: "", sources: [], confidence: 0 }, false);
    }
    case "ai_apply_answer_matcher": {
      const a = first as AnswerMatcherOutput, b = other as AnswerMatcherOutput | null;
      const rows = new Map(b?.matches.map(m => [normalizeApplicationQuestion(m.question), m]));
      let agreed = true;
      const matches = a.matches.map(m => {
        const n = rows.get(normalizeApplicationQuestion(m.question));
        if (n && n.sameMeaning === m.sameMeaning && n.factId === m.factId &&
            n.globalAnswerId === m.globalAnswerId && (!m.sameMeaning || n.confidence >= 0.95)) return m;
        agreed = false;
        if (!m.sameMeaning || (!b && m.confidence >= 0.95 && !("convertedValue" in m))) return m;
        return { question:m.question, sameMeaning:false, factId:null, globalAnswerId:null,
          confidence:0, reason:"independent_match_unconfirmed" };
      });
      return finish({ ...a, matches }, agreed);
    }
    case "ai_apply_form_navigator": {
      const a = first as FormNavigatorOutput, b = other as FormNavigatorOutput | null;
      const byId = new Map(b?.actions.map(item => [item.controlId, item]));
      let agreed = a.actions.length === byId.size;
      const actions = a.actions.map(item => {
        const check = byId.get(item.controlId);
        if (check?.type === item.type && check?.factId === item.factId) return item;
        agreed = false;
        return { type:"stop", controlId:item.controlId };
      });
      return finish({ ...a, actions, reason: actions.some(item => item.type === "fill_fact") ? "fact_match" : "no_match" },agreed);
    }
    case "ai_apply_review_checker": {
      const a = first as ReviewCheckerOutput, b = other as ReviewCheckerOutput | null;
      const byKey = new Map(b?.checks.map(c=>[c.itemKey,c.status]));
      // Keep the entire deterministic checklist, including every mismatch.
      return finish(a, !!b && a.overall === b.overall && a.checks.every(c=>byKey.get(c.itemKey)===c.status));
    }
    case "ai_apply_blocker_triage": {
      const a = first as BlockerTriageOutput, b = other as BlockerTriageOutput | null;
      const agree = a.lane === b?.lane;
      // Don't lose a required human handoff if a provider is unavailable.
      return finish(agree || a.lane === "browser_help" || a.lane === "answer" ? a : null, agree);
    }
    case "ai_apply_posting_screener": {
      // Keep only the reasons both models found. Losing one never adds another.
      const a = first as PostingScreenerOutput, b = other as PostingScreenerOutput | null;
      const reasons = a.reasons.filter(reason => b?.reasons.some(item => item.code === reason.code));
      return finish(reasons.length ? { ...a, reasons } : null, reasons.length > 0 && reasons.length === a.reasons.length);
    }
    case "ai_apply_answer_auditor": {
      // Keep a flag only when both models raise it.
      const a = first as AuditOutput, b = other as AuditOutput | null;
      const theirs = new Set(b?.flags.map(auditFlagKey));
      const flags = a.flags.filter(flag => theirs.has(auditFlagKey(flag)));
      return finish({ flags }, !!b && flags.length === a.flags.length && flags.length === b.flags.length);
    }
    case "ai_apply_question_normaliser": {
      // Keep a key only when both models give it.
      const a = first as NormaliserOutput, b = other as NormaliserOutput | null;
      const theirs = new Map(b?.matches.map(match => [match.i, match.key]));
      const matches = a.matches.map(match => match.key === "none" || theirs.get(match.i) === match.key
        ? match : { ...match, key: "none", reason: "unsure" as const });
      return finish({ matches }, !!b && matches.every((match, at) => match.key === a.matches[at].key));
    }
    case "ai_apply_freefall": {
      const a = first as StuckOutput, b = other as StuckOutput | null;
      return finish(a.remedy === b?.remedy ? a : null, a.remedy === b?.remedy);
    }
    default: return finish(null, false);
  }
}
