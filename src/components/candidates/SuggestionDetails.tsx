import type { AiApplyAnswerMatchSuggestion } from "@/lib/aiApplyAnswerMatcher";
import { formatApplicationFactValue } from "@/lib/candidateApplicationFacts";

type Suggestion = { id: string; kind: string; payload: Record<string, unknown> };

const readable = (text: string) => text.replaceAll("_", " ");
const listed = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const records = (value: unknown) => Array.isArray(value)
  ? value.filter((item): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item)) : [];

/** What an agent suggests, in words. The raw record stays one click away. */
const auditReasons: Record<string, string> = {
  contradicts_answer: "These two saved answers cannot both be true.",
  unsupported_by_resume: "This answer says something the résumé does not support.",
  not_an_answer: "This does not look like an answer to the question.",
  wrong_company: "This answer was written for one employer but is saved for all.",
};

export function SuggestionDetails({ suggestion: { id, kind, payload }, matches = [] }: {
  suggestion: Suggestion; matches?: AiApplyAnswerMatchSuggestion[];
}) {
  const match = matches.find(item => item.suggestionId === id);
  const problems = records(payload.checks).filter(check => check.status !== "ok");
  const body = match ? <>
    <strong>{match.question}</strong>
    <p>Suggested answer: {formatApplicationFactValue(match.answer)}</p>
    <p><small>Approved before for “{match.sourceQuestion}”</small></p>
  </> : typeof payload.question === "string" && typeof payload.proposedValue === "string" ? <>
    <strong>{payload.question}</strong>
    <p style={{ whiteSpace: "pre-wrap" }}>Suggested answer: {payload.proposedValue}</p>
    {records(payload.sources).map((source, i) => typeof source.quote === "string" &&
      <p key={i}><small>From {source.type === "resume" ? "the résumé" : source.type === "submission_history" ? "an earlier application" : "a saved answer"}: “{source.quote}”</small></p>)}
    {payload.needsCandidate === true && <p><small>Confirm this with the candidate first.</small></p>}
  </> : kind === "recovery_plan" ? <>
    <strong>{String(payload.owner)} · {readable(String(payload.reason))}</strong>
    <p>{String(payload.instruction)}</p>
    <p><small>Marking this reviewed leaves the ticket and application unchanged.</small></p>
  </> : kind === "posting_closed" ? <>
    <strong>Posting closed</strong>
    <p>The job board no longer lists <a href={String(payload.url)} target="_blank" rel="noreferrer">this posting</a>. The ticket is held from workers.</p>
    <p><small>Open the link first. Confirm keeps the ticket held. “Still open” releases it.</small></p>
  </> : kind === "question_alias" ? <>
    <strong>{String(payload.question)}</strong>
    <p>This question means the same as “{String(payload.declarationQuestion)}”. Use each candidate’s saved answer for it?</p>
    <p><small>Applies to every candidate and employer. Each still needs their own approved answer.</small></p>
  </> : kind === "answer_audit_flag" ? <>
    <p>{auditReasons[String(payload.code)] ?? "Please check this saved answer."}</p>
    <p><strong>{String(payload.question)}</strong><br />{String(payload.value)}</p>
    {payload.againstQuestion ? <p><strong>{String(payload.againstQuestion)}</strong><br />{String(payload.againstValue)}</p> : null}
    <p><small>{payload.code === "contradicts_answer" ? "Neither answer is filled until one is changed or you keep both. " : ""}To change an answer, edit it on the candidate’s profile.</small></p>
  </> : kind === "posting_screen_hold" ? <>
    <strong>This posting may not fit the candidate</strong>
    {listed(payload.reasonCodes).map((code, i) => <p key={code + i}>{readable(code)}: “{listed(payload.quotes)[i]}”</p>)}
    <p><small>Check the posting before anyone applies. Marking this reviewed leaves the ticket unchanged.</small></p>
  </> : problems.length ? <>
    <strong>Check before applying</strong>
    {problems.map((check, i) => <p key={i}>{String(check.displayedLabel ?? readable(String(check.itemKey ?? "Item")))}: {String(check.note ?? check.status)}</p>)}
  </> : <dl style={{ margin: 0 }}>
    {Object.entries(payload).filter(([, value]) => ["string", "number", "boolean"].includes(typeof value)).slice(0, 12)
      .map(([name, value]) => <div key={name}><dt style={{ display: "inline" }}>{readable(name)}: </dt><dd style={{ display: "inline", margin: 0 }}>{String(value)}</dd></div>)}
  </dl>;
  return <div style={{ overflowWrap: "anywhere" }}>
    {body}
    <details><summary>Full record</summary>
      <pre style={{ whiteSpace: "pre-wrap", maxHeight: 240, overflow: "auto" }}>{JSON.stringify(payload, null, 2)}</pre></details>
  </div>;
}
