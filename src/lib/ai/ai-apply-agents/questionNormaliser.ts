// The Question Normaliser recognises a newly seen question as one of the standard
// declarations in other words. It never answers, never sees a candidate, and a
// match does nothing until a person accepts it.
import { STANDARD_DECLARATIONS } from "@/lib/standardDeclarations";

const MEANINGS: Record<string, { meaning: string; scope: string }> = {
  work_authorized_us: { meaning: "Legally allowed to work for the employer in the country.", scope: "United States, now" },
  sponsorship_now_or_future_us: { meaning: "Needs visa sponsorship to work, now or at any later time.", scope: "United States, now or in the future" },
  sponsorship_now_us: { meaning: "Needs visa sponsorship to work today.", scope: "United States, now only" },
  sponsorship_future_us: { meaning: "Will need visa sponsorship at a later time.", scope: "United States, future only" },
  us_person_export_control: { meaning: "Is a U.S. person under export control rules (citizen, permanent resident, refugee or asylee).", scope: "United States export control" },
  age_18_or_over: { meaning: "Is at least 18 years old.", scope: "the applicant" },
  background_check_consent: { meaning: "Agrees to a background check.", scope: "the applicant, general" },
  drug_screen_consent: { meaning: "Agrees to a drug test.", scope: "the applicant, general" },
  willing_to_relocate: { meaning: "Is willing to move for the job.", scope: "the applicant, no particular place" },
  willing_onsite_or_hybrid: { meaning: "Is willing to work onsite or hybrid.", scope: "the applicant, no particular place or schedule" },
  bound_by_non_compete: { meaning: "Is currently bound by a non-compete agreement.", scope: "the applicant, now" },
  earliest_start_date: { meaning: "The earliest date the applicant can start.", scope: "the applicant" },
};

export const NORMALISER_CATALOGUE = STANDARD_DECLARATIONS.map(item => ({
  key: item.key, ...MEANINGS[item.key], answerType: item.type,
}));
const KEYS = new Set(NORMALISER_CATALOGUE.map(item => item.key));

export const MATCH_REASONS = ["same_fact", "different_scope", "partial_or_wider", "compound", "employer_specific",
  "free_text", "self_identification", "options_unfit", "unsure"] as const;
export type MatchReason = (typeof MATCH_REASONS)[number];

export interface NormaliserQuestion { i: number; label: string; control: string; options: string[] }
export interface NormaliserInput { questions: NormaliserQuestion[]; employer: string }
export interface NormaliserMatch { i: number; key: string; confidence: number; reason: MatchReason }
export interface NormaliserOutput { matches: NormaliserMatch[] }

export const QUESTION_NORMALISER_SYSTEM = `You compare job application questions with a fixed catalogue of standard questions. You never answer a question, and you know nothing about any candidate.

For each question, return the catalogue key only when the question asks for exactly the same fact, with the same scope, as that entry. Scope means the country, the time (now, in the future, or both), and who is being asked about.

Return "none" when any of these is true:
- The question names a different country or region from the entry, or names none where the entry is about one country and the question could be about another.
- The question covers only part of the entry, or more than the entry. "Do you currently require sponsorship" is not "now or in the future".
- The question joins two facts in one.
- Yes would mean the opposite of Yes for the entry. "Can you work without sponsorship" and "Are you free of any non-compete" are the reverse of their entries.
- The question is about a named employer, client, programme, licence or clearance.
- The question asks for an explanation or other free text.
- The question is voluntary self-identification: gender, race or ethnicity, veteran status or disability. Those are handled elsewhere.
- The options cannot carry the entry's answer without interpretation. A yes or no entry needs exactly one option that means yes and one that means no. An extra option such as "Prefer not to say" is allowed.
- You are not sure.

Do not use the options to guess what a candidate would choose. A wrong match puts a legal answer on the wrong question. A missed match only costs a person one minute. When in doubt, answer "none".

Input: {"questions": [{"i": 0, "label": "...", "control": "...", "options": ["..."]}], "catalogue": [{"key": "...", "meaning": "...", "scope": "...", "answerType": "yes_no | date | text"}]}

Return JSON only, one entry for every question, in the same order:
{"matches": [{"i": 0, "key": "<a catalogue key, or none>", "confidence": 0.0, "reason": "${MATCH_REASONS.join(" | ")}"}]}`;

export function buildQuestionNormaliserUserText(input: NormaliserInput): string {
  // The employer's name stays here. Only the guard uses it.
  return JSON.stringify({ questions: input.questions, catalogue: NORMALISER_CATALOGUE });
}

export const questionNormaliserSchema = {
  type: "object", additionalProperties: false, required: ["matches"],
  properties: { matches: { type: "array", items: { type: "object", additionalProperties: false,
    required: ["i", "key", "confidence", "reason"],
    properties: { i: { type: "integer" }, key: { type: "string", enum: [...KEYS, "none"] },
      confidence: { type: "number", minimum: 0, maximum: 1 }, reason: { type: "string", enum: [...MATCH_REASONS] } } } } },
};

export function parseQuestionNormaliser(raw: string): NormaliserOutput | { error: string } {
  try {
    const value = JSON.parse(raw) as { matches?: unknown };
    if (value && Object.keys(value).length === 1 && Array.isArray(value.matches) && value.matches.length <= 10 &&
        value.matches.every((item: any) => item && Object.keys(item).length === 4 && Number.isSafeInteger(item.i) &&
          typeof item.key === "string" && typeof item.confidence === "number" && item.confidence >= 0 && item.confidence <= 1 &&
          MATCH_REASONS.includes(item.reason))) return value as NormaliserOutput;
  } catch { /* A malformed reply proposes nothing. */ }
  return { error: "invalid_question_matches" };
}

export const OTHER_PLACES = /\b(canada|canadian|united kingdom|u\.?k\.?|britain|europe|european|e\.?u\.?|germany|india|australia|new zealand|mexico|ireland|france|netherlands|switzerland|sweden|singapore|japan|china|hong kong|korea|brazil|argentina|colombia|poland|spain|portugal|italy|israel|dubai|u\.?a\.?e\.?|philippines|vietnam|latin america|latam|apac|emea|ontario|quebec|british columbia)\b/i;
// An entry about the United States needs a question that says so. "US" counts only in capitals.
const NAMES_US = /\b(?:US|USA|U\.S\.?(?:A\.?)?)(?![A-Za-z])|\b[Uu]nited [Ss]tates\b|\bUNITED STATES\b/;
// A negated question can turn Yes and No around, which would put the opposite legal answer on the form.
const NEGATED = /\b(?:not|never|without|cannot|unable|unwilling|decline|refuse|object|free (?:of|from)|under 18|younger than|no longer)\b|n['’]t\b/i;
const SELF_IDENTIFICATION = /\b(gender|race|racial|ethnicity|ethnic|hispanic|latino|veteran|disability|disabled|sexual orientation|transgender|pronouns?)\b/i;
const GENERIC_NAME_WORDS = new Set(["inc", "llc", "ltd", "the", "company", "corp", "corporation", "group", "labs", "technologies",
  "technology", "solutions", "services", "systems", "global", "holdings", "and", "software", "health", "energy", "digital", "work", "you"]);

function namesEmployer(label: string, employer: string): boolean {
  const words = new Set(label.toLowerCase().match(/[a-z0-9]+/g) ?? []);
  return (employer.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .some(word => word.length >= 3 && !GENERIC_NAME_WORDS.has(word) && words.has(word));
}

function optionsFit(type: "yes_no" | "date", options: string[]): boolean {
  if (type === "date") return options.length === 0;
  const count = (word: RegExp) => options.filter(option => word.test(option.trim())).length;
  return count(/^yes\b/i) === 1 && count(/^no\b(?!t\b)/i) === 1;
}

/** Code has the last word: anything doubtful becomes "none". */
export function guardQuestionNormaliser(output: NormaliserOutput, input: NormaliserInput): NormaliserOutput | { reject: string } {
  if (output.matches.length !== input.questions.length || output.matches.some((match, at) => match.i !== input.questions[at].i))
    return { reject: "questions_not_covered" };
  return { matches: output.matches.map((match, at) => {
    const question = input.questions[at];
    const entry = NORMALISER_CATALOGUE.find(item => item.key === match.key);
    const none = (reason: MatchReason): NormaliserMatch => ({ ...match, key: "none", reason });
    if (!entry) return { ...match, key: "none" };
    if (match.confidence < 0.9) return none("unsure");
    if (NEGATED.test(question.label)) return none("unsure");
    if (entry.scope.startsWith("United States") && !NAMES_US.test(question.label)) return none("different_scope");
    if (entry.key === "age_18_or_over" && !/\b(?:18|eighteen)\b/i.test(question.label)) return none("different_scope");
    if (OTHER_PLACES.test(question.label)) return none("different_scope");
    if (SELF_IDENTIFICATION.test(question.label)) return none("self_identification");
    if (namesEmployer(question.label, input.employer)) return none("employer_specific");
    if (!optionsFit(entry.answerType, question.options)) return none("options_unfit");
    return match;
  }) };
}
