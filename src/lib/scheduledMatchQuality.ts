import { needsClearanceOrCitizenship } from "@/lib/candidateJobMatcher";
/** Admission policy for automated suggestions. Manual extension captures keep their review flow. */
export const SCHEDULED_MATCH_POLICY_VERSION = "review-v2";
export const SCHEDULED_MATCH_MIN_SCORE = 70;

export interface MatchRequirementEvidence {
  requirement: string;
  assessment: "met" | "gap" | "unknown";
  jd_quote: string;
  resume_quote: string;
}
export interface ScheduledMatchAssessment {
  role_fit: "aligned" | "mismatch" | "unknown";
  seniority_fit: "aligned" | "mismatch" | "unknown";
  experience_fit: "meets" | "shortfall" | "unknown" | "not_stated";
  preferences_fit: "compatible" | "conflict" | "unknown";
  requirements: MatchRequirementEvidence[];
}
export interface ScheduledMatchQuality {
  policyVersion: typeof SCHEDULED_MATCH_POLICY_VERSION;
  assessment?: ScheduledMatchAssessment;
  reasons: string[];
  inputHashes?: { resumeContent: string; jobDescription: string };
}

const normalize = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();
// A quote must use the source's words in order. Punctuation, bullets and dashes
// that a model tidies up do not make it a different quote.
const quotable = (value: string) => ` ${value.toLowerCase().replace(/[^\p{L}\p{N}+#%$]+/gu, " ").trim()} `;
const quotes = (source: string, quote: string) => quotable(source).includes(quotable(quote));
const invalid = (message: string): never => { throw new Error(`Invalid scheduled match evidence: ${message}`); };

/** A point is only "met" when both its quotes are in the exact redacted input
 * supplied to the model. One that cannot be checked is kept as "unknown", for
 * the recruiter to check, and its unverified quote is dropped. */
export function parseScheduledAssessment(value: unknown, description: string, resume: string): ScheduledMatchAssessment {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid("assessment is missing");
  const row = value as Record<string, unknown>;
  const enumValue = <T extends string>(key: string, allowed: readonly T[]): T => {
    if (typeof row[key] !== "string" || !allowed.includes(row[key] as T)) return invalid(`${key} is invalid`);
    return row[key] as T;
  };
  if (!Array.isArray(row.requirements) || row.requirements.length < 3 || row.requirements.length > 10) {
    return invalid("three to ten core requirements are required");
  }
  const seen = new Set<string>();
  let claimedMet = 0;
  const requirements = row.requirements.flatMap((item: unknown): MatchRequirementEvidence[] => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return invalid("requirement is invalid");
    const r = item as Record<string, unknown>;
    if (typeof r.requirement !== "string" || !r.requirement.trim()) return invalid("requirement label is invalid");
    if (!["met", "gap", "unknown"].includes(String(r.assessment))) return invalid("requirement assessment is invalid");
    const jdQuote = typeof r.jd_quote === "string" && r.jd_quote.trim().length >= 20 && r.jd_quote.length <= 300
      && quotes(description, r.jd_quote) ? r.jd_quote.trim() : "";
    const resumeQuote = typeof r.resume_quote === "string" && r.resume_quote.length <= 300 && r.resume_quote.trim()
      && quotes(resume, r.resume_quote) ? r.resume_quote.trim() : "";
    if (jdQuote) {
      // The same job line twice is one requirement.
      if (seen.has(normalize(jdQuote))) return [];
      seen.add(normalize(jdQuote));
    }
    let assessment = r.assessment as MatchRequirementEvidence["assessment"];
    if (assessment === "met") claimedMet++;
    if (!jdQuote || (assessment === "met" && resumeQuote.length < 20)) assessment = "unknown";
    return [{ requirement: r.requirement.trim().slice(0, 160), assessment, jd_quote: jdQuote, resume_quote: resumeQuote }];
  });
  // Nothing checkable is not a partial answer: it is a made-up one.
  if (!requirements.some(r => r.jd_quote)) return invalid("no job quote is in the supplied description");
  if (claimedMet && !requirements.some(r => r.assessment === "met")) return invalid("no met requirement has a supporting quote");
  // An attractive set of three easy duties must not hide an explicit mandatory
  // experience/credential clause elsewhere in the JD. Ambiguous omissions hold
  // the pair rather than manufacture a positive recommendation.
  for (const clause of description.split(/[\n.!?;]+/).map(normalize)) {
    const mandatory = clause.replace(/\bno (?:security )?clearance (?:is )?(?:required|needed)\b|\b(?:security )?clearance (?:is )?not (?:required|needed)\b/g, "");
    if (!/\b(minimum|at least|must|requires?|required|mandatory)\b/.test(mandatory)
      || !/\b(years?|yrs?|licen[cs]e|licensure|certification|clearance)\b/.test(mandatory)) continue;
    const years=mandatory.match(/\b\d+(?:\s*[-–]\s*\d+)?\+?\s*(?:years?|yrs?)\b/)?.[0];
    if (!requirements.some(r => {
      if (!r.jd_quote) return false;
      const quote=normalize(r.jd_quote).replace(/[.!?;]+$/, "");
      return (clause.includes(quote) || quote.includes(clause))
        && (years ? quote.includes(years) : /\b(years?|yrs?|licen[cs]e|licensure|certification|clearance)\b/.test(quote));
    })) return invalid("an explicit mandatory experience or credential clause was omitted");
    if (/\b(years?|yrs?)\b/.test(mandatory) && row.experience_fit === "not_stated") return invalid("mandatory experience was marked not stated");
  }
  return {
    role_fit: enumValue("role_fit", ["aligned", "mismatch", "unknown"]),
    seniority_fit: enumValue("seniority_fit", ["aligned", "mismatch", "unknown"]),
    experience_fit: enumValue("experience_fit", ["meets", "shortfall", "unknown", "not_stated"]),
    preferences_fit: enumValue("preferences_fit", ["compatible", "conflict", "unknown"]),
    requirements,
  };
}

// What reaches a recruiter's review queue: a close match, not a proven one.
// Missing skills, location preferences and the model's own cautions are shown to
// the recruiter; the wrong role, too senior or short on experience are not
// queued. A person still approves before anything becomes an application.
export function scheduledSuggestionQuality(input: {
  tier: string; score: number; hardGates: string[]; assessment?: ScheduledMatchAssessment;
  inputHashes?: ScheduledMatchQuality["inputHashes"];
}): ScheduledMatchQuality {
  const reasons: string[] = [];
  if (input.tier === "reject") reasons.push("AI tier is reject.");
  if (!Number.isInteger(input.score) || input.score < SCHEDULED_MATCH_MIN_SCORE || input.score > 100) reasons.push(`AI score must be an integer from ${SCHEDULED_MATCH_MIN_SCORE} to 100.`);
  const a = input.assessment;
  if (!a) reasons.push("Structured job-to-resume evidence is missing.");
  else {
    if (a.requirements.length < 3) reasons.push("At least three core requirements need evidence.");
    if (a.role_fit === "mismatch") reasons.push("Role family is mismatch.");
    if (a.seniority_fit === "mismatch") reasons.push("Seniority is mismatch.");
    if (a.experience_fit === "shortfall") reasons.push("Required experience is shortfall.");
  }
  return { policyVersion: SCHEDULED_MATCH_POLICY_VERSION, assessment: a, reasons: [...new Set(reasons)], inputHashes: input.inputHashes };
}

/** What a recruiter should check on a queued match. */
export function reviewCautions(hardGates: string[], assessment?: ScheduledMatchAssessment): string[] {
  const unmet = (assessment?.requirements ?? []).filter((r) => r.assessment !== "met").map((r) => `${r.requirement}: ${r.assessment}.`);
  if (assessment?.preferences_fit === "conflict") unmet.push("Candidate preferences conflict.");
  return [...new Set([...hardGates, ...unmet])].slice(0, 12);
}

export function scheduledJobQualityReasons(job: { title: string; company: string | null; posted_at: string | null }, description: string, freshnessDays: number, now = new Date()): string[] {
  const reasons: string[] = [];
  if (!job.title.trim() || !job.company?.trim()) reasons.push("Job title or employer is missing.");
  if (needsClearanceOrCitizenship(`${job.title} ${description}`)) reasons.push("Needs a security clearance or U.S. citizenship; these jobs are skipped.");
  if (description.trim().length < 500) reasons.push("Job description is too thin for an evidence-based recommendation (minimum 500 characters).");
  const posted = job.posted_at ? new Date(job.posted_at) : null;
  // Publisher dates are often date-only. Compare UTC calendar dates to avoid midnight/timezone artifacts.
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const postedDay = posted && Number.isFinite(posted.getTime()) ? Date.UTC(posted.getUTCFullYear(), posted.getUTCMonth(), posted.getUTCDate()) : null;
  if (postedDay === null) reasons.push("Publisher posting date is missing or invalid; ingestion time cannot prove freshness.");
  else if (postedDay > today) reasons.push("Publisher posting date is in the future.");
  else if (postedDay < today - freshnessDays * 86_400_000) reasons.push(`Publisher posting date is older than ${freshnessDays} days.`);
  return reasons;
}
