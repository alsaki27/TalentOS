import type { AgentJobData } from "./types";
import { readResumeText } from "./resumeIntegrity";
import { significantTokens } from "./requirementCoverage";

export const EVIDENCE_TAILORING_VERSION = "grounded-edits-v1";

export type PostingLine = { text: string; strength: "required" | "preferred" | "unclear" };
export type TailoringEdit = {
  id: string;
  target: string;
  before: string;
  text: string;
  sources: string[];
};

const jobCache = new Map<string, { lines: PostingLine[]; limited: boolean }>();
const JOB_CACHE_SIZE = 128;
const MAX_EXPERIENCE_EDITS = 3;

const equivalents = [
  ["CAD", "computer-aided design"],
  ["GIS", "geographic information systems"],
  ["OSP", "outside plant"],
  ["SSO", "single sign-on"],
] as const;

function cleanPosting(text: string) {
  return text.replace(/<\s*(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<\/?(?:h[1-6]|p|li|div|section|br)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/[^\S\r\n]+/g, " ").replace(/\r\n?/g, "\n").trim();
}

function postingLines(text: string): PostingLine[] {
  let strength: PostingLine["strength"] = "unclear";
  let boilerplate = false;
  const unique = new Map<string, PostingLine>();
  for (const raw of text.split(/\n|[•●▪]|;\s+|(?<=[.!?])\s+(?=[A-Z])/)) {
    let line = raw.trim().replace(/^(?:[-*–]\s*|\d+[.)]\s+)/, "");
    const [heading] = line.split(":", 1);
    const required = /^(?:(?:minimum|basic|required|technical)\s+)?(?:qualifications|requirements|skills)$/i.test(heading);
    const preferred = /^(?:preferred(?: qualifications| requirements| skills)?|nice to have)$/i.test(heading);
    const duties = /^(?:responsibilities|duties|what you.ll do|about the role)$/i.test(heading);
    if (required || preferred || duties) {
      strength = required ? "required" : preferred ? "preferred" : "unclear";
      boilerplate = false;
      line = line === heading ? "" : line.slice(heading.length + 1).trim();
    } else if (/^(?:about us|about the company|benefits|equal opportunity|how to apply|compensation)\b/i.test(line)) {
      boilerplate = true;
      continue;
    }
    const explicit = /\b(preferred|nice to have|a plus|desirable)\b/i.test(line) ? "preferred"
      : /\b(must|required|minimum|mandatory)\b/i.test(line) ? "required" : null;
    if (!significantTokens(line).length || (boilerplate && !explicit)) continue;
    const key = line.toLowerCase();
    if (!unique.has(key)) unique.set(key, { text: line, strength: explicit ?? strength });
  }
  return [...unique.values()];
}

// Candidate-independent parsing, reused across candidates and stages on the same worker.
export function readTailoringPosting(job: AgentJobData) {
  const raw = job as AgentJobData & {
    description_text?: unknown; description_html?: unknown; raw_description?: unknown;
    raw_source_payload?: { description?: unknown };
  };
  const candidates = [
    raw.description_text, raw.raw_source_payload?.description, raw.raw_description,
    raw.description_html, raw.description, raw.rawDescription,
  ];
  let best = { description: "", lines: [] as PostingLine[], limited: true };
  let bestSignal = -1;
  for (const value of new Set(candidates)) {
    if (typeof value !== "string" || !value.trim()) continue;
    const description = cleanPosting(value);
    if (!description || /^(?:no description available|not available|n\/a)$/i.test(description)) continue;
    let parsed = jobCache.get(description);
    if (!parsed) {
      const lines = postingLines(description);
      parsed = { lines, limited: lines.length < 3 };
      if (jobCache.size >= JOB_CACHE_SIZE) jobCache.delete(jobCache.keys().next().value!);
      jobCache.set(description, parsed);
    }
    const signal = parsed.lines.reduce((score, line) => score + (line.strength === "unclear" ? 1 : 2), 0);
    if (signal > bestSignal) {
      best = { description, ...parsed };
      bestSignal = signal;
    }
  }
  return best;
}

function equivalencePattern([short, long]: (typeof equivalents)[number]) {
  return new RegExp("\\b(?:" + short + "|" + long.replaceAll("-", "[-\\s]") + ")\\b", "gi");
}

function matchingTokens(text: string) {
  for (const pair of equivalents) text = text.replace(equivalencePattern(pair), pair[0]);
  text = text.replace(/\bRESTful\b/gi, "REST").replace(/\bAPIs\b/gi, "API");
  return new Set(significantTokens(text).map(token => token.replace(/(?<=[a-z]{4})s$/, "")));
}

function compareTerms(query: Set<string>, proof: Set<string>, skill: boolean) {
  if (!proof.size) return false;
  let overlap = 0;
  for (const token of proof) if (query.has(token)) overlap++;
  if (skill) return overlap === proof.size;
  return overlap >= Math.min(2, proof.size) && overlap >= proof.size / 4;
}

function matchesTailoringEvidence(line: string, evidence: string, skill: boolean) {
  return compareTerms(matchingTokens(line), matchingTokens(evidence), skill);
}

export function createTailoringMatcher() {
  const cache = new Map<string, Set<string>>();
  function tokens(text: string) {
    const cached = cache.get(text);
    if (cached) return cached;
    const result = matchingTokens(text);
    cache.set(text, result);
    return result;
  }
  return (line: string, evidence: string, skill: boolean) => compareTerms(tokens(line), tokens(evidence), skill);
}

function applyPostingTerminology(text: string, jobText: string) {
  for (const pair of equivalents) {
    const pattern = equivalencePattern(pair);
    const wanted = jobText.match(pattern)?.[0];
    if (!wanted || (pair[0] === "CAD" && (/\d\s*CAD\b|\bCAD\s*[$\d]/i.test(text) ||
      /\d\s*CAD\b|\bCAD\s*[$\d]/i.test(jobText)))) continue;
    // Preserve names that already include both forms.
    if (text.match(pattern)?.length === 1) text = text.replace(pattern, wanted);
  }
  return text;
}

// Move an explicit tool clause while leaving the action, result and numbers together.
function emphasizeTool(text: string, jobText: string) {
  const sentence = text.replace(/\s+/g, " ").trim();
  const punctuation = sentence.match(/[.!?]$/)?.[0] ?? "";
  const body = punctuation ? sentence.slice(0, -1) : sentence;
  const match = body.match(/^([A-Z][a-z]+ed\b[^.!?;,]+?) using ([^!?;,]+)(, (?:including|supporting|contributing|while)\b[^!?;]+)?$/);
  if (!match || /\b(?:not|without|only|instead of|rather than)\b/i.test(sentence)) return text;
  const [, action, tool, detail = ""] = match;
  const object = action.replace(/^[A-Z][a-z]+ed(?: and [a-z]+ed)?\s+/, "");
  if (/\b(?:for|with|while|or|who|which|that|through|by)\b|\band (?:[a-z]+ed|built|led|ran|wrote|made)\b/i.test(object) ||
      /\.\s|\b(?:to|for|with|while|that|which|after|before|from|then)\b/i.test(tool) ||
      /\.\s/.test(detail) || !matchesTailoringEvidence(jobText, tool, true)) return text;
  return "Using " + tool + ", " + action[0].toLowerCase() + action.slice(1) + detail + punctuation;
}

// A full stop here ends an abbreviation: "M.S.", "Ph.D.", "U.S.", an initial, or one of these words.
const ABBREVIATED = /(?:^|[\s(,/])(?:[A-Za-z]{1,4}(?:\.[A-Za-z]{1,4})+|[A-Za-z]|Dr|Mr|Mrs|Ms|Prof|Sr|Jr|St|Mt|Ft|Inc|Co|Corp|Ltd|Bros|Univ|Dept|Eng|No|Nos|vs|etc|approx|est)\.$/i;

/** Joins a piece that only looked like a sentence to the next one. Two real sentences may stay together, which moves neither apart. */
function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  for (const piece of text.split(/(?<=[.!?])\s+(?=[A-Z])/)) {
    const last = sentences.length - 1;
    if (last >= 0 && ABBREVIATED.test(sentences[last])) sentences[last] += " " + piece;
    else sentences.push(piece);
  }
  return sentences;
}

function emphasizeSentence(text: string, jobText: string) {
  const sentences = splitSentences(text);
  if (sentences.length < 2 || sentences.some(s =>
    /^(?:I|It|They|These|This|That|Then|Afterwards?|Additionally|Also|Previously|However|Following|Before|After|When|While|Since|As a result)\b/i.test(s)
  )) return text;
  const match = sentences.findIndex(sentence => matchesTailoringEvidence(jobText, sentence, false));
  return match > 0 ? [sentences[match], ...sentences.filter((_, index) => index !== match)].join(" ") : text;
}

export function buildTailoringEdits(
  summary: string | null,
  experience: { id: string; text: string; jobText: string; kind: "bullet" | "paragraph" }[],
  skills: { id: string; text: string }[],
  jobText: string,
): TailoringEdit[] {
  const edits: TailoringEdit[] = [];
  if (summary) {
    const focused = applyPostingTerminology(emphasizeSentence(summary, jobText), jobText);
    if (focused !== summary) {
      edits.push({ id: "summary-focus", target: "summary", before: summary, text: focused, sources: ["base-summary"] });
    }
    // A complete, standalone accomplishment can be cited in the summary.
    // A base that has no summary retains that presentation.
    const accomplishment = experience.find(item => item.kind === "bullet" &&
      /^[A-Z][a-z]+ed\b[^.!?]+[.!?]?$/.test(item.text) && item.text.length <= 160 &&
      !/\b(?:not|without|only|this|these|those|above)\b/i.test(item.text));
    if (accomplishment && summary.length + accomplishment.text.length <= 390 &&
        !summary.toLowerCase().includes(accomplishment.text.replace(/[.!?]$/, "").toLowerCase())) {
      const lead = applyPostingTerminology(emphasizeTool(accomplishment.text, accomplishment.jobText), accomplishment.jobText);
      const sentence = /[.!?]$/.test(lead) ? lead : lead + ".";
      edits.push({
        id: "summary-" + accomplishment.id, target: "summary", before: summary,
        text: sentence + " " + focused, sources: ["base-summary", accomplishment.id],
      });
    }
    // A confirmed skill can be stated as a skill. It cannot be attached to
    // an employer or turned into a claim about experience there.
    const relevantSkills = skills.filter(skill => skill.text.length <= 40 &&
      /^[\p{L}\p{N} .+#()/-]+$/u.test(skill.text) &&
      !/\b(?:years?|months?|licenses?|certifi(?:ed|cation)|clearance|authorization)\b/i.test(skill.text) &&
      !matchesTailoringEvidence(focused, skill.text, true)).slice(0, 2);
    const skillText = relevantSkills.map(skill => skill.text).join(" and ");
    if (skillText && focused.length + skillText.length <= 365) {
      const ending = /[.!?]$/.test(focused) ? "" : ".";
      edits.push({
        id: "summary-skills", target: "summary", before: summary,
        text: focused + ending + " Skills include " + skillText + ".",
        sources: ["base-summary", ...relevantSkills.map(skill => skill.id)],
      });
    }
  }
  for (const item of experience) {
    const focus = emphasizeTool(item.kind === "bullet" ? item.text : emphasizeSentence(item.text, item.jobText), item.jobText);
    const text = applyPostingTerminology(focus, item.jobText);
    if (text !== item.text) {
      edits.push({ id: "edit-" + item.id, target: item.id, before: item.text, text, sources: [item.id] });
    }
  }
  return edits;
}

export function selectedTailoringEdits(value: unknown, offered: TailoringEdit[]): TailoringEdit[] {
  const ids = Array.isArray(value) ? value : [];
  const choices = new Map(offered.map(edit => [edit.id, edit]));
  const accepted = new Map<string, TailoringEdit>();
  let experienceCount = 0;
  for (const id of ids) {
    const edit = typeof id === "string" ? choices.get(id) : undefined;
    if (!edit || accepted.has(edit.target)) continue;
    if (edit.target !== "summary" && experienceCount >= MAX_EXPERIENCE_EDITS) continue;
    accepted.set(edit.target, edit);
    if (edit.target !== "summary") experienceCount++;
  }
  return [...accepted.values()];
}

export function corroboratedEvidenceContext(item: { description?: unknown }, baseText: string) {
  // Confidence alone is not approval. A bank entry can only corroborate
  // wording already sourced from the candidate's base resume.
  return readResumeText(item.description).replace(/\s+/g, " ").toLowerCase() ===
    baseText.replace(/\s+/g, " ").toLowerCase();
}
