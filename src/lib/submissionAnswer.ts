import { parseApplicationFactDraft, type ApplicationFactValueKind } from "./candidateApplicationFacts";
import { SENSITIVE_SUBMISSION_FIELD, type SubmissionRecord } from "./submissionRecords";

type Entry = Pick<SubmissionRecord, "id" | "question" | "answer" | "field_type" | "field_key">;
type Answer = { question: string; value: string | boolean; valueKind: ApplicationFactValueKind };

export function fieldTypeLabel(type: string) {
  switch (type.toLowerCase()) {
    case "text": case "textbox": return "Text box";
    case "textarea": return "Long text";
    case "select-one": case "select": return "Dropdown";
    case "select-multiple": return "Multi-select";
    case "radio": return "Radio button";
    case "checkbox": return "Checkbox";
    default: return type || "Unspecified";
  }
}

// Render exactly what an approval will put into the answer library. The original
// encoded option values stay on the submission record for source inspection.
function decode(record: Entry): Answer | null {
  const type = record.field_type.toLowerCase();
  const question = record.question.trim();
  const answer = record.answer.trim();
  if (!answer) return null;
  if (type === "select-one" || type === "select-multiple") {
    const options = JSON.parse(answer);
    if (!Array.isArray(options) || !options.length || (type === "select-one" && options.length !== 1)) return null;
    const labels: string[] = [];
    for (const option of options) {
      if (typeof option?.value !== "string" || !option.value.trim() || typeof option.text !== "string") return null;
      const label = option.text.trim() || option.value.trim();
      if (/^(?:please )?(?:select|choose)(?: one| an option)?[.…]*$/i.test(label)) return null;
      labels.push(label);
    }
    return { question, value: labels.join(", "), valueKind: "option" };
  }
  if (type === "radio" || type === "checkbox") {
    const choice = JSON.parse(answer);
    if (typeof choice?.checked !== "boolean") return null;
    if (type === "checkbox") return { question, value: choice.checked, valueKind: "boolean" };
    if (!choice.checked || typeof choice.value !== "string") return null;
    const [group, ...label] = question.split(" — ");
    const value = label.join(" — ").trim() || choice.value.trim();
    if (!value || (!label.length && value === "on")) return null;
    return { question: group, value, valueKind: "option" };
  }
  return { question, value: answer, valueKind: type === "date" ? "date" : "text" };
}

export function submissionAnswer(record: Entry) {
  let answer: Answer | null;
  try { answer = decode(record); } catch { answer = null; }
  const sensitive = SENSITIVE_SUBMISSION_FIELD.test([record.question, record.field_key, record.field_type].join(" "))
    || /^(?:file|hidden|password)$/i.test(record.field_type);
  const draft = answer && !sensitive ? parseApplicationFactDraft({
    ...answer, disposition: "known", section: "Verified submissions",
    sourceKind: "document", sourceRef: `submission-record:${record.id}`,
  }) : null;
  return { answer, draft };
}
