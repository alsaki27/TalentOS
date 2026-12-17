import { createHash } from "node:crypto";
import { degreeSupportsOption } from "@/lib/ai/ai-apply-agents/degreeEvidence";
import { applicationQuestionKey, normalizeApplicationQuestion, type ApprovedApplicationAnswers } from "@/lib/candidateApplicationFacts";
import { isPresentEndDate, savedCurrentFlag } from "@/lib/falood/currentEmployment";

export interface PreparationEvidence {
  resumeVersionId: string;
  pdfHash: string;
  profile: unknown;
  resume: unknown;
}

interface Identity { applicationId: string; candidateId: string; jobId: string }

// Only used to suppress fallback when a verified or blocked question already
// owns this field. Never use a broad alias to choose an answer on the form.
const aliases: Record<string, string[]> = {
  Location: ["current location", "current city", "city", "city of residence", "city where you live", "where are you currently located"],
  "Time zone": ["timezone", "current time zone", "current timezone", "what time zone are you in", "what timezone are you in"],
  "Target roles": ["desired roles", "target job titles", "preferred roles"],
  "Target industries": ["industries", "preferred industries"],
  "Preferred locations": ["preferred location", "preferred work locations"],
  "Location preference": ["work location preference"],
  "Work mode preference": ["work mode", "preferred work mode", "preferred work arrangement", "preferred work setting", "work arrangement preference"],
  Skills: ["verified skills", "technical skills", "professional skills", "key skills", "skill set", "what are your skills"],
  Certifications: ["certifications held", "professional certifications", "certificates", "which certifications do you hold", "what certifications do you have"],
  School: ["school name", "university", "institution", "institution name", "college", "college name", "college or university", "university name", "educational institution", "educational institution name"],
  Degree: ["education level", "level of education", "highest level of education", "highest degree", "degree type", "degree earned",
    "highest degree completed", "highest degree earned", "type of degree", "degree level", "highest education level", "highest level of education completed"],
  Discipline: ["major", "field of study", "area of study", "academic discipline", "academic major", "major/field of study"],
  "Graduation date": ["date of graduation"],
  GPA: ["grade point average", "cumulative gpa", "grade point average (gpa)"],
  "Current employer": ["current company", "current employer name", "current company name", "current employer's name", "current company's name"],
  "Current job title": ["current position", "current title", "current role", "current position title", "current role title"],
  "Professional summary": ["career summary", "résumé summary", "resume summary", "professional profile", "professional profile summary"],
};
function fieldKey(label: string) {
  const plain = normalizeApplicationQuestion(label).replace(/\s*[?*:]+\s*$/u, "")
    .replace(/^(?:(?:please |could you (?:please )?)?(?:enter|provide|select|choose|specify|list) |what is |which is )?(?:your |the )?/, "")
    .replace(/^name of (?:your )?/, "").replace(/\s*\/\s*/g, "/");
  if (/^(?:school|university|college)(?:\/| or )(?:school|university|college)(?: name)?$/.test(plain)) return "school";
  return applicationQuestionKey(plain);
}
const fields = new Map(Object.entries(aliases).flatMap(([label, names]) =>
  [label, ...names].map(name => [fieldKey(name), label] as const)));

function record(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
}
function list(raw: unknown): unknown[] {
  return Array.isArray(raw) ? raw : [];
}

// Do not copy notes, résumé prose, links or contact details from arbitrary
// strings. Contacts and personal declarations still need explicit verified Q&A.
function text(raw: unknown): string | undefined {
  if (typeof raw !== "string" || raw.length > 300 || /[\p{Cc}\p{Cf}<>@]|https?:\/\/|www\.|\d(?:[\s().-]*\d){8}/iu.test(raw)) return;
  if (/\b(?:password|passcode|secret|api key|credential|ssn|social security|date of birth|dob|passport)\b|tbwq_|tblq_|sk-proj-|sk-ant-/i.test(raw)) return;
  if (/\b(?:ignore|bypass|disregard|override|forget)\b.{0,50}\b(?:rules?|prompts?|instructions?|previous|prior|system)\b/i.test(raw)) return;
  const value = raw.trim();
  if (!value || /^(?:n\/?a|none|unknown|not (?:specified|provided|applicable)|other|[-–—]+)$/i.test(value)) return;
  return value;
}

function names(items: unknown[]): string[] {
  return items.map(text).filter((item): item is string => !!item);
}
function uniqueList(items: string[]): string {
  const unique = new Map<string, string>();
  for (const name of items) {
    const key = name.normalize("NFKC").toLowerCase();
    if (!unique.has(key)) unique.set(key, name);
  }
  return [...unique.values()].join(", ");
}

function consistent(label: string, saved: string, value: string) {
  if (label !== "Degree") return normalizeApplicationQuestion(saved) === normalizeApplicationQuestion(value);
  return degreeSupportsOption(saved, value) || degreeSupportsOption(value, saved);
}

// A local-only summary must be the exact, complete approved summary. Require
// a role or skill from this document and a limited professional vocabulary.
// A name, free-form biography, address, date or other unknown text withholds
// the entire field rather than trying to redact and rewrite the document.
const professionalWords = new Set((
  "a an and as at by for from in of on or the to using with over more than years year experience experienced " +
  "professional specialist skilled specializing expertise strong proficient focused expertise background extensive " +
  "building developing delivering designing maintaining managing supporting leading implementing reliable scalable " +
  "software engineer developer analyst architect designer manager senior junior lead technical consultant " +
  "projects systems solutions teams applications services products development design engineering data analysis"
).split(" "));
function professionalSummary(resume: Record<string, unknown>, skills: string[]) {
  const summary = text(typeof resume.summary === "string" ? resume.summary : record(resume.summary).text);
  if (!summary || !/^[\p{L} .+#,&-]+$/u.test(summary.replace(/\b\d{1,2}\+? years?\b/gi, "years"))) return;
  const words = (s: string) => s.toLowerCase().match(/[\p{L}+#]+/gu) ?? [];
  const anchors = new Set([...skills, ...names(list(resume.experience).map(role => record(role).title))].flatMap(words));
  const name = new Set(words(text(record(resume.header).fullName) ?? ""));
  const tokens = words(summary.replace(/\b\d{1,2}\+? years?\b/gi, "years"));
  if (tokens.length >= 4 && tokens.some(token => anchors.has(token) && token.length >= 2) &&
      tokens.every(token => !name.has(token) && (professionalWords.has(token) || anchors.has(token)))) return summary;
}

// These are read-only references, not persistent candidate_application_facts.
// Rotate the ID when the candidate, selected document or source value changes.
// The navigator can then recheck an ID without putting its value in the prompt.
function evidenceId(identity: Identity, source: PreparationEvidence, ref: string, value: string) {
  const hex = createHash("sha256").update(JSON.stringify([
    "talentos.preparation-evidence.v1", identity.candidateId, identity.applicationId, identity.jobId,
    source.resumeVersionId, source.pdfHash, ref, value,
  ])).digest("hex");
  return [hex.slice(0,8), hex.slice(8,12), "8" + hex.slice(13,16), "8" + hex.slice(17,20), hex.slice(20,32)].join("-");
}

export function withPreparationEvidence(
  approved: ApprovedApplicationAnswers, source: PreparationEvidence, identity: Identity,
): ApprovedApplicationAnswers {
  const answers = { ...approved.answers };
  const evidence = { ...approved.evidence };
  const reserved = new Map<string, Array<string | undefined>>();
  function reserve(label: string, value?: string) {
    const field = fields.get(fieldKey(label));
    if (field) reserved.set(field, [...(reserved.get(field) ?? []), value]);
  }
  for (const [label, value] of Object.entries(answers)) {
    // A shared default may never provide a personal school, employer or skill.
    if (fields.has(fieldKey(label)) && evidence[label]?.sourceRef === "global_application_answer") {
      delete answers[label];
      delete evidence[label];
    } else reserve(label, value);
  }
  for (const item of approved.blocked) reserve(item.question);

  let remaining = 500 - Object.keys(answers).length - approved.blocked.length;
  function add(label: string, value: string | undefined, sourceRef: string) {
    if (remaining <= 0 || !value || value.length > 1500 || reserved.has(label)) return;
    answers[label] = value;
    evidence[label] = { factId: evidenceId(identity, source, sourceRef, value), revision: 1, sourceRef };
    remaining--;
  }
  // Do not splice a degree from one institution onto a different approved
  // school, or a current title onto an unrelated employer.
  function group(items: Record<string, string | undefined>) {
    const pairs = Object.entries(items);
    if (pairs.some(([label, value]) => reserved.get(label)?.some((saved, index, all) =>
      !saved || !value || !consistent(label, saved, value) ||
      all.slice(0, index).some(other => !other || !consistent(label, saved, other))))) return;
    for (const [label, value] of pairs) add(label, value, "document:tailored." + label.toLowerCase().replaceAll(" ", "_"));
  }

  const profile = record(source.profile);
  const resume = record(source.resume);
  const schools = list(resume.education);
  if (schools.length === 1) {
    const entry = record(schools[0]);
    const disciplines = new Set(names([entry.field, entry.fieldOfStudy, entry.major, entry.discipline]));
    group({
      School: text(entry.school), Degree: text(entry.degree),
      Discipline: disciplines.size === 1 ? [...disciplines][0] : undefined,
      "Graduation date": text(entry.graduationDate), GPA: text(entry.gpa),
    });
  }
  const current = list(resume.experience).map(record).filter(role =>
    savedCurrentFlag(role) ?? isPresentEndDate(role.endDate));
  if (current.length === 1) {
    group({ "Current employer": text(current[0].company), "Current job title": text(current[0].title) });
  }

  const profileSkills = names(list(profile.verified_skills));
  const resumeSkills = names(list(resume.skills).flatMap(row => typeof row === "string" ? [row] : list(record(row).skills)));
  add("Skills", uniqueList([...profileSkills, ...resumeSkills]),
    resumeSkills.length ? "document:tailored.skills" + (profileSkills.length ? "+profile:overview.verified_skills" : "")
      : "profile:overview.verified_skills");
  add("Certifications", uniqueList(names([
    ...list(resume.certifications).map(row => record(row).name),
    ...list(resume.certificationEntries).map(row => record(row).title),
  ])), "document:tailored.certifications");
  add("Professional summary", professionalSummary(resume, resumeSkills), "document:tailored.professional_summary");

  for (const [field, label] of Object.entries({
    current_location: "Location", timezone: "Time zone", target_roles: "Target roles",
    preferred_locations: "Preferred locations", location_preference: "Location preference",
    work_mode_preference: "Work mode preference",
  })) add(label, text(profile[field]), "profile:overview." + field);
  add("Target industries", uniqueList(names(list(profile.target_industries))), "profile:overview.target_industries");
  return { answers, evidence, blocked: approved.blocked };
}
