import { normalizeApplicationQuestion } from "@/lib/candidateApplicationFacts";
import { canDraftQuestion, draftFieldApplies, isDraftEvidence, type AnswerDrafterFact, type AnswerDrafterHistory } from "@/lib/ai/ai-apply-agents/answerDrafter";
import type { PreparationSnapshot } from "../preparationEvidence";
import { isDurationQuestion, parseExperience } from "@/lib/ai/ai-apply-agents/experienceDuration";
import { loadApprovedHistory } from "./answerMemory";

const resumeFields = new Set(["School", "Degree", "Discipline", "Graduation date", "Graduation year", "GPA",
  "Current employer", "Current job title", "Skills", "Certifications", "Previous employer", "Previous job title",
  "Project titles", "Project technologies", "Professional summary"]);
const profileFields = new Map([
  ["profile:overview.verified_skills", "Skills"], ["profile:overview.target_roles", "Target roles"],
  ["profile:overview.target_industries", "Target industries"],
]);
const stop = new Set(("a an and are as at be been by can could describe did do does for from give have how i in is it " +
  "list many me of on or please provide share tell that the their this to us use used using was we were what when where " +
  "which with would you your listed shown resume résumé cv about").split(" "));
const synonyms = new Map<string, string>();
for (const group of [
  "skill skills tool tools software framework frameworks technology technologies language languages",
  "major discipline", "certification certifications certificate certificates", "project projects",
  "school college university", "degree degrees", "employment employer company", "position title role roles titles positions",
  "industry industries", "preferred target targeting desired seeking",
]) {
  const terms = group.split(" ");
  for (const key of terms) synonyms.set(key, terms[0]);
}
function terms(text: string) {
  const words = normalizeApplicationQuestion(text).match(/[\p{L}\p{N}]+(?:[+#]+|\.[\p{L}\p{N}]+)*/gu) ?? [];
  return new Set(words.filter(word => !stop.has(word)).map(word => synonyms.get(word) ?? word));
}
const contextBound = /\b(?:this (?:employer|position|company|job|role|application)|our (?:team|company)|your company|cover letter|why (?:do|would) you|reference contacts?)\b/i;
const broadTerms = new Set(["experience", "project", "work", "professional", "skill", "preferred", "primary",
  "current", "previous", "other", "recent", "relevant", "proficiency", "level", "programming"]);

type Entry = AnswerDrafterFact & { kind: "history" | "resume" | "fact" };
function rank(target: string, keys: Set<string>, entry: Entry): number {
  const { question, value } = entry;
  if (!draftFieldApplies(question, target)) return 0;
  if (question === "Graduation year") return 100;
  if (isDurationQuestion(target) || isDurationQuestion(question)) {
    const duration = parseExperience(target);
    return duration && duration.scope === parseExperience(question)?.scope ? 100 : 0;
  }
  const work = /^Work experience \d+$/.test(question);
  const label = terms(work ? "Work experience" : question), answer = terms(value);
  let score = 0, topics = 0, matchedTopics = 0;
  for (const word of keys) {
    // General labels like "experience" alone cannot tie two unrelated
    // projects to one another. Retain exact product names and qualifiers.
    const broad = broadTerms.has(word);
    if (!broad) topics++;
    if (!label.has(word) && !answer.has(word)) continue;
    if (!broad) matchedTopics++;
    score += (label.has(word) ? 3 : 1) * (broad ? 1 : 4);
  }
  if (topics && !matchedTopics && entry.kind !== "resume") return 0;
  if (work && !matchedTopics) return 0;
  if (entry.kind === "history" && (matchedTopics !== topics ||
      ["preferred", "current", "previous", "primary", "professional"].some(word => keys.has(word) && !label.has(word)))) return 0;
  return score;
}

// Each invocation is scoped to one server-bound candidate, job and approved
// résumé. Rebuild on every request so edits and revocations take effect.
export async function prepareAnswerRetrieval(candidateId: string, snapshot: PreparationSnapshot) {
  const blocked = new Set(snapshot.blocked.map(entry => normalizeApplicationQuestion(entry.question)));
  const facts: (AnswerDrafterFact & { revision: number; recorded: boolean })[] = [];
  const entries: Entry[] = [];
  for (const [question, value] of Object.entries(snapshot.answers)) {
    const ref = snapshot.evidence[question];
    if (!ref || ref.sourceRef === "global_application_answer" || blocked.has(normalizeApplicationQuestion(question)) ||
        (ref.expiresAt && !(Date.parse(ref.expiresAt) > Date.now())) || !isDraftEvidence(question, value) ||
        question.length > 300 || contextBound.test(question + " " + value)) continue;
    const fact = { id: ref.factId, question, value };
    if (ref.sourceRef.startsWith("document:tailored.")) {
      if (!resumeFields.has(question)) continue;
      entries.push({ ...fact, kind: ref.sourceRef.includes("+profile:") ? "fact" : "resume" });
    } else if (ref.sourceRef.startsWith("profile:")) {
      if (profileFields.get(ref.sourceRef) === question) entries.push({ ...fact, kind: "fact" });
    } else {
      facts.push({ ...fact, revision: ref.revision, recorded: ref.sourceRef.startsWith("document:submission-record:") });
    }
  }
  if (snapshot.workExcerpts?.candidateId === candidateId) {
    snapshot.workExcerpts.lines.forEach((value, i) => {
      const question = "Work experience " + (i + 1);
      if (isDraftEvidence(question, value) && !contextBound.test(value)) {
        entries.push({ id: question, question, value, kind: "resume" });
      }
    });
  }

  const history = await loadApprovedHistory(candidateId, facts.map(fact => fact.id));
  for (const { id, question, value, revision, recorded } of facts) {
    const ref = "history:" + id + ":" + revision;
    if (history.has(ref)) entries.push({ id: ref, question, value, kind: "history" });
    else if (!recorded) entries.push({ id: "fact:" + id + ":" + revision, question, value, kind: "fact" });
  }

  return (question: string) => {
    if (!canDraftQuestion(question) || blocked.has(normalizeApplicationQuestion(question))) {
      return { approvedFacts: [], submissionHistory: [], resumeSummary: "" };
    }
    const keys = terms(question);
    const ranked = entries.map(entry => ({ entry, score: rank(question, keys, entry) }))
      .filter(row => row.score > 0).sort((a, b) => b.score - a.score);
    const approvedFacts: AnswerDrafterFact[] = [], submissionHistory: AnswerDrafterHistory[] = [], lines: string[] = [];
    for (const { entry } of ranked) {
      const { id, question: label, value, kind } = entry;
      if (kind === "history" && submissionHistory.length < 4) submissionHistory.push({ id, question: label, answer: value });
      if (kind === "fact" && approvedFacts.length < 8) approvedFacts.push({ id, question: label, value });
      if (kind === "resume" && lines.join("\n").length + label.length + value.length + 3 <= 5000) lines.push(label + ": " + value);
    }
    return { approvedFacts, submissionHistory, resumeSummary: lines.join("\n") };
  };
}
