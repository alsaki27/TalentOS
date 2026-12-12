export type AiApplyAnswerDraftPrefill = {
  id: string;
  question: string;
  proposedValue: string;
  valueKind: "text" | "boolean" | "date" | "option";
  needsCandidate: boolean;
  sources: Array<{ type: "fact" | "resume" | "submission_history"; ref: string; quote: string }>;
};

export function parseAiApplyAnswerDraftPrefill(
  id: string,
  payload: unknown,
  pendingQuestions: readonly string[],
): AiApplyAnswerDraftPrefill | null {
  if (!id || !payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const value = payload as Record<string, unknown>;
  const valueKinds = new Set(["text", "boolean", "date", "option"]);
  if (typeof value.question !== "string" || !pendingQuestions.includes(value.question) ||
      typeof value.proposedValue !== "string" || !value.proposedValue.trim() || value.proposedValue.length > 1200 ||
      !valueKinds.has(String(value.valueKind)) || typeof value.needsCandidate !== "boolean" ||
      !Array.isArray(value.sources) || value.sources.length < 1 || value.sources.length > 5) return null;
  const sources: AiApplyAnswerDraftPrefill["sources"] = [];
  for (const source of value.sources) {
    if (!source || typeof source !== "object" || Array.isArray(source)) return null;
    const item = source as Record<string, unknown>;
    if (!["fact", "resume", "submission_history"].includes(String(item.type)) ||
        typeof item.ref !== "string" || item.ref.length < 1 || item.ref.length > 120 ||
        typeof item.quote !== "string" || !item.quote.trim() || item.quote.length > 500) return null;
    sources.push({ type: item.type as AiApplyAnswerDraftPrefill["sources"][number]["type"], ref: item.ref, quote: item.quote });
  }
  return { id, question: value.question, proposedValue: value.proposedValue,
    valueKind: value.valueKind as AiApplyAnswerDraftPrefill["valueKind"],
    needsCandidate: value.needsCandidate, sources };
}

export function canSaveAiApplyAnswerDraft(needsCandidate: boolean, candidateConfirmed: boolean): boolean {
  return !needsCandidate || candidateConfirmed;
}
