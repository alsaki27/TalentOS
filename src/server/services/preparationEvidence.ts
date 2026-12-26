import { createHash } from "node:crypto";
import { degreeLevel, degreeSupportsOption, splitDegree } from "@/lib/ai/ai-apply-agents/degreeEvidence";
import { applicationQuestionKey, normalizeApplicationQuestion, type ApprovedApplicationAnswers } from "@/lib/candidateApplicationFacts";
import { employerSpecificQuestion } from "@/lib/writtenAnswer";
import { isPresentEndDate, savedCurrentFlag } from "@/lib/falood/currentEmployment";

export interface PreparationEvidence {
  resumeVersionId: string;
  pdfHash: string;
  profile: unknown;
  resume: unknown;
  sameJobRevisions?: Record<string, number> | null;
  /** Present only for a candidate-scoped GET /facts on the current ATS lease. */
  resumeLinkedInCandidate?: string;
}

// Only a stopped ticket can request draft context. Excerpts are never
// facts, never serialized to /facts and never used as fill instructions.
export interface PreparationSnapshot extends ApprovedApplicationAnswers {
  workExcerpts?: { candidateId: string; lines: string[] };
}

interface Identity { applicationId: string; candidateId: string; jobId: string }

// Only used to suppress fallback when a verified or blocked question already
// owns this field. Never use a broad alias to choose an answer on the form.
const aliases: Record<string, string[]> = {
  "LinkedIn URL": ["linkedin", "linkedin profile", "linkedin link", "linkedin profile url", "linkedin profile link", "link to linkedin profile"],
  "GitHub URL": ["github", "github profile", "github link", "github profile url", "github profile link", "link to github profile"],
  "Portfolio URL": ["portfolio", "portfolio link", "portfolio website", "link to portfolio", "personal website", "personal website url", "personal site url"],
  Location: ["current location", "current city", "city", "city/region", "city of residence", "city where you live", "where are you currently located"],
  "State/Province": ["state", "province", "state or province", "state of residence", "region"],
  Country: ["country of residence", "current country", "home country"],
  Address: ["street address", "full address", "home address", "full home address", "detailed location & zip code",
    "full address and zip code", "full address & zip code", "full home address and zip code", "full home address & zip code",
    "home address (street address, city, state/province, and zip/postal code)"],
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
  "Graduation year": ["year of graduation"],
  GPA: ["grade point average", "cumulative gpa", "grade point average (gpa)"],
  "Current employer": ["current company", "current employer name", "current company name", "current employer's name", "current company's name"],
  "Current job title": ["current position", "current title", "current role", "current position title", "current role title"],
  "Current employer start date": ["start date at current employer"],
  "Previous employer": ["previous company", "previous employer name", "previous company name"],
  "Previous job title": ["previous position title", "previous role title", "previous position", "previous title"],
  "Previous employer start date": ["start date at previous employer"],
  "Previous employer end date": ["end date at previous employer"],
  "Project titles": ["project names"],
  "Project technologies": ["technologies used in projects"],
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

// An imported résumé can keep "&amp;" from the page it was read from.
function educationText(raw: unknown) {
  return text(typeof raw === "string" ? raw.replace(/&amp;/gi, "&").replace(/&(?:#0?39|apos);/gi, "'") : raw);
}

// "Electrical Engineering" agrees with "Electrical & Computer Engineering".
// "Computer Engineering" does not agree with "Computer Science".
function sameField(a: string, b: string) {
  const words = (value: string) => new Set(normalizeApplicationQuestion(value).match(/[\p{L}\p{N}]+/gu)?.filter(word => word !== "and"));
  const [short, long] = [words(a), words(b)].sort((x, y) => x.size - y.size);
  return short.size >= 2 && [...short].every(word => long.has(word));
}

// A form has room for one school. Use the résumé's single highest degree, and
// only when every entry is recognized and one entry stands alone at the top.
function mainEducation(entries: Record<string, unknown>[]) {
  if (entries.length < 2) return entries[0];
  const levels = entries.map(entry => degreeLevel(educationText(entry.degree) ?? ""));
  if (levels.some(level => level === undefined)) return;
  const top = Math.max(...levels as number[]);
  return levels.filter(level => level === top).length === 1 ? entries[levels.indexOf(top)] : undefined;
}

function consistent(label: string, saved: string, value: string) {
  if (label === "Discipline" && sameField(saved, value)) return true;
  if (label !== "Degree") return normalizeApplicationQuestion(saved) === normalizeApplicationQuestion(value);
  return degreeSupportsOption(saved, value) || degreeSupportsOption(value, saved);
}

// The PDF renderer accepts both Studio documents and Resumify-native JSON.
// Read only the active representation. In particular a hidden skills mode
// and an old header can contain values the candidate has since removed.
function selectedDocument(raw: unknown): Record<string, unknown> {
  const doc = record(raw);
  if (!doc.personalInfo || typeof doc.personalInfo !== "object" || Array.isArray(doc.personalInfo)) return doc;
  const skills = record(doc.skills);
  const personal = record(doc.personalInfo);
  return {
    ...doc, header: { ...personal, portfolio: personal.website },
    skills: skills.mode === "categorized" || (skills.mode !== "simple" && list(skills.categorized).length)
      ? list(skills.categorized) : list(skills.simple),
    experience: list(doc.experience).map(record).map(role =>
      ({ ...role, title: role.jobTitle, bullets: role.bulletPoints })),
    education: list(doc.education).map(record).map(entry =>
      ({ ...entry, school: entry.institution, graduationDate: entry.graduationYear })),
    certifications: [],
  };
}

// Résumés often show the member address without its scheme.
function withScheme(link: unknown) {
  return typeof link === "string" && /^(?:www\.)?linkedin\.com\//i.test(link) ? "https://" + link : link;
}

// A prompt for the candidate's own LinkedIn link, not any mention of LinkedIn.
function linkedInLabel(label: string) {
  return /^(?:.*\byour )?(?:(?:link|url) to (?:your )?)?linked[ _-]?in(?: profile)?(?: url| link)?$/.test(
    normalizeApplicationQuestion(label).replace(/\s*(?:\((?:optional|if (?:available|applicable))\)|[?*:.])+\s*$/u, ""));
}

// Validate the entire literal profile URL. Never follow it or copy a project link.
function publicLink(kind: string, profile: unknown) {
  if (typeof profile !== "string" || profile.length > 300 ||
      !/^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,63}(?:\/[a-z0-9._~-]+)*\/?$/i.test(profile) ||
      /\/\.{1,2}(?:\/|$)|\b(?:password|token|secret|api[-_]?key)\b|tbwq_|tblq_|sk-proj-|sk-ant-/i.test(profile)) return;
  const link = URL.canParse(profile) ? new URL(profile) : undefined;
  if (!link || /\.(?:local|localhost|internal|lan|home|private|invalid)$/.test(link.hostname)) return;
  if (kind === "linkedin" && (!/^(?:www\.)?linkedin\.com$/.test(link.hostname) ||
      !/^\/in\/[\w-]+\/?$/.test(link.pathname))) return;
  if (kind === "github" && (!/^(?:www\.)?github\.com$/.test(link.hostname) ||
      !/^\/[a-z0-9-]{1,39}\/?$/i.test(link.pathname))) return;
  return profile;
}

// Compare only exact, recognized postal regions. Citizenship, employer,
// preferred location and education addresses never establish residence.
const regions = new Map<string, { code: string; country: string }>();
for (const [country, rows] of Object.entries({
  US: "AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|CT Connecticut|DE Delaware|DC District of Columbia|" +
    "FL Florida|GA Georgia|HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiana|" +
    "ME Maine|MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|NE Nebraska|" +
    "NV Nevada|NH New Hampshire|NJ New Jersey|NM New Mexico|NY New York|NC North Carolina|ND North Dakota|OH Ohio|" +
    "OK Oklahoma|OR Oregon|PA Pennsylvania|RI Rhode Island|SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|" +
    "UT Utah|VT Vermont|VA Virginia|WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming",
  CA: "AB Alberta|BC British Columbia|MB Manitoba|NB New Brunswick|NL Newfoundland and Labrador|NS Nova Scotia|" +
    "NT Northwest Territories|NU Nunavut|ON Ontario|PE Prince Edward Island|QC Quebec|QC Québec|SK Saskatchewan|YT Yukon",
})) for (const row of rows.split("|")) {
  const code = row.slice(0, 2);
  for (const word of [code, row.slice(3)]) regions.set(word.toLowerCase(), { code, country });
}
function countryKey(raw: string) {
  const key = normalizeApplicationQuestion(raw).replaceAll(".", "");
  if (/^(?:us|usa|united states(?: of america)?)$/.test(key)) return "US";
  if (/^(?:ca|can|canada)$/.test(key)) return "CA";
}
function place(raw: unknown) {
  const location = text(raw);
  if (!location || !/^[\p{L}][\p{L}\p{M} .,’'-]{1,120}$/u.test(location)) return;
  const parts = location.split(",").map(s => s.trim());
  const [city, state, country] = parts;
  if (parts.length > 3 || parts.some(p => !p) || /^(?:remote|anywhere|various|tbd|hybrid)$/i.test(city)) return;
  const region = state && regions.get(normalizeApplicationQuestion(state));
  if (country && (!region || countryKey(country) !== region.country)) return;
  return { location, city: normalizeApplicationQuestion(city), state, country, region: region || undefined };
}
function samePlace(left: ReturnType<typeof place>, right: ReturnType<typeof place>) {
  return left && right && left.city === right.city && (!left.state || !right.state ||
    (left.region && right.region ? left.region.code === right.region.code :
      normalizeApplicationQuestion(left.state) === normalizeApplicationQuestion(right.state)));
}
function residence(profile: Record<string, unknown>, resume: Record<string, unknown>,
  reserved: Map<string, Array<string | undefined>>) {
  if (reserved.has("Address")) return; // Resolve complete approved addresses together on the worker.
  const header = record(resume.header);
  const overview = place(profile.current_location), document = place(header.location);
  if ((text(profile.current_location) && !overview) || (overview && text(header.location) && !samePlace(overview, document))) return;
  const selected = overview ?? document;
  if (!selected || (!overview && !selected.region)) return;
  if (reserved.get("Location")?.some(value => !samePlace(place(value), selected)) ||
      reserved.get("State/Province")?.some(value => !value || !selected.region ||
        regions.get(normalizeApplicationQuestion(value))?.code !== selected.region.code) ||
      reserved.get("Country")?.some(value => !value || !selected.region || countryKey(value) !== selected.region.country)) return;
  return { ...selected, ref: overview ? "profile:overview.current_location" : "document:tailored.header.location" };
}

// Only compare dates whose precision is known. A year by itself could
// overlap any month of the same year, so it cannot break a tie.
function period(raw: unknown) {
  const value = text(raw);
  if (!value) return;
  const iso = /^((?:19|20)\d{2})(?:-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?)?$/.exec(value);
  const named = /^(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?) ((?:19|20)\d{2})$/i.exec(value);
  if (!iso && !named) return;
  const year = iso ? iso[1] : named![2];
  if (iso?.[3] && new Date(value).toISOString().slice(0, 10) !== value) return;
  const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
  const month = named ? months.indexOf(named[1].slice(0, 3).toLowerCase()) + 1 : Number(iso?.[2]);
  return { value, year, month: month || undefined, first: Number(year) * 12 + (month || 1), last: Number(year) * 12 + (month || 12) };
}
function previousRole(roles: Record<string, unknown>[]) {
  const now = new Date(), month = now.getUTCFullYear() * 12 + now.getUTCMonth() + 1;
  const rows = roles.map(role => ({ role, start: period(role.startDate), end: period(role.endDate) }));
  if (rows.some(({ role, start, end }) => !end || !text(role.company) || !text(role.title) ||
    end.first > month || (role.startDate && !start) || (start && start.first > end.last))) return;
  const [latest, other] = rows.sort((a, b) => b.end!.last - a.end!.last);
  if (latest && (!other || latest.end!.first > other.end!.last)) return latest;
}

// Use the exact, complete approved summary. Require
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

// Work bullets may include names, client details, addresses or instructions.
// Keep complete short technical sentences with a tool named in this snapshot.
// Unknown text is withheld wholesale. Never truncate, redact or paraphrase a
// quote that could be cited to the AE.
const workWords = new Set((
  "analyzed automated built configured created delivered deployed designed developed documented edited enhanced evaluated " +
  "implemented improved integrated led maintained managed migrated monitored optimized planned prepared produced reduced " +
  "reviewed supported tested tracked updated used validated verified worked wrote across based by for into on through " +
  "to under within using via while including team field internal external quality accuracy performance production " +
  "dashboard dashboards applications infrastructure web mobile service workflow workflows processes reporting reports " +
  "software database databases scripts queries pipelines models maps mapping tools equipment project network networks " +
  "fiber routes sites drawings plans layouts construction survey surveys users customers testing features components " +
  "automated automation documentation code platform tools operations system application project management"
).split(" "));
function workExcerpts(resume: Record<string, unknown>, skills: string[]) {
  const words = (value: string) => value.toLowerCase().match(/[\p{L}+#]+/gu) ?? [];
  const anchors = new Set(skills.flatMap(words).filter(token => token.length > 1));
  const name = new Set(words(text(record(resume.header).fullName) ?? ""));
  const lines = new Set<string>();
  for (const role of list(resume.experience).slice(0, 20).map(record)) {
    for (const bullet of list(role.bullets).slice(0, 12)) {
      const line = text(typeof bullet === "string" ? bullet : record(bullet).text);
      if (!line || !/^[\p{L}][\p{L}\d .+#,&%()-]+$/u.test(line) || /\d{4}/.test(line)) continue;
      const tokens = words(line);
      if (tokens.length < 4 || !tokens.some(token => anchors.has(token)) ||
          !tokens.every(token => !name.has(token) && (professionalWords.has(token) || workWords.has(token) || anchors.has(token)))) continue;
      lines.add(line);
      if (lines.size >= 40) return [...lines];
    }
  }
  return [...lines];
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
  purpose: "preparation" | "draft" = "preparation",
): PreparationSnapshot {
  const answers = { ...approved.answers };
  const evidence = { ...approved.evidence };
  const otherEmployer: ApprovedApplicationAnswers["blocked"] = [];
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
    } else {
      reserve(label, value);
      const proof = evidence[label];
      if (proof?.sourceRef.startsWith("document:staff-entry:") &&
          source.sameJobRevisions?.[proof.factId] === proof.revision) {
        evidence[label] = { ...proof, sameJob: true };
      } else if (purpose === "preparation" && employerSpecificQuestion(label)) {
        // Written for another company under the same words.
        delete answers[label];
        delete evidence[label];
        otherEmployer.push({ question: label, reason: "unreviewed" });
      }
    }
  }
  for (const item of approved.blocked) reserve(item.question);

  const profile = record(source.profile);
  const resume = selectedDocument(source.resume);
  const header = record(resume.header);
  // The selected résumé is what the employer receives, so its LinkedIn link
  // wins over an older saved copy or the overview. A refusal to share a link
  // or an answer staff gave for this exact posting still decides.
  const linkedIn = purpose === "preparation" && source.resumeLinkedInCandidate === identity.candidateId
    ? publicLink("linkedin", withScheme(header.linkedin)) : undefined;
  const useResumeLinkedIn = !!linkedIn &&
    !approved.blocked.some(item => item.reason === "declined" && linkedInLabel(item.question)) &&
    !Object.keys(answers).some(label => linkedInLabel(label) && evidence[label]?.sameJob);
  let blocked = otherEmployer.length ? [...approved.blocked, ...otherEmployer] : approved.blocked;
  if (useResumeLinkedIn) {
    for (const label of Object.keys(answers).filter(linkedInLabel)) {
      delete answers[label];
      delete evidence[label];
    }
    blocked = blocked.filter(item => !linkedInLabel(item.question));
    reserved.delete("LinkedIn URL");
  }

  let remaining = 3000 - Object.keys(answers).length - blocked.length;
  function add(label: string, value: string | undefined, sourceRef: string) {
    if (remaining <= 0 || !value || value.length > 1500 || reserved.has(label)) return;
    answers[label] = value;
    evidence[label] = { factId: evidenceId(identity, source, sourceRef, value), revision: 1, sourceRef };
    remaining--;
  }
  // Do not splice a degree from one institution onto a different approved
  // school, or a current title onto an unrelated employer.
  function group(items: Record<string, string | undefined>, only?: readonly string[]) {
    const pairs = Object.entries(items);
    if (pairs.some(([label, value]) => reserved.get(label)?.some((saved, index, all) =>
      !saved || !value || !consistent(label, saved, value) ||
      all.slice(0, index).some(other => !other || !consistent(label, saved, other))))) return;
    for (const [label, value] of pairs) {
      if (!only || only.includes(label)) add(label, value, "document:tailored." + label.toLowerCase().replaceAll(" ", "_"));
    }
  }

  for (const [field, label] of Object.entries({ linkedin: "LinkedIn URL", github: "GitHub URL", portfolio: "Portfolio URL" })) {
    if (profile[field + "_url"] === header[field]) {
      add(label, publicLink(field, header[field]), "document:tailored.header." + field + "+profile:overview." + field + "_url");
    }
  }
  if (useResumeLinkedIn && !answers["LinkedIn URL"]) add("LinkedIn URL", linkedIn, "document:tailored.header.linkedin");
  const local = residence(profile, resume, reserved);
  if (local) {
    add("Location", local.location, local.ref);
    if (local.region) add("State/Province", local.state, local.ref + ".region");
    if (local.country) add("Country", local.country, local.ref + ".country");
  }
  const entry = mainEducation(list(resume.education).map(record));
  if (entry) {
    const subjects = [entry.field, entry.fieldOfStudy, entry.major, entry.discipline];
    const disciplines = new Set(names(subjects.map(educationText)));
    const graduation = period(entry.graduationDate);
    const education = {
      School: educationText(entry.school), Degree: educationText(entry.degree),
      "Graduation date": text(entry.graduationDate), "Graduation year": graduation?.year, GPA: text(entry.gpa),
    };
    // A separately approved major can coexist with a résumé that has no
    // major column. Share the exact date only when the degree itself
    // corroborates that major and the saved date explicitly names a month.
    const major = reserved.get("Discipline");
    if (subjects.every(value => value == null || (typeof value === "string" && !value.trim())) &&
        major?.length === 1 && text(major[0]) && reserved.has("School") && reserved.has("Degree")) {
      const { degree, subject } = splitDegree(education.Degree ?? "");
      if (!subject || consistent("Discipline", major[0]!, subject)) {
        const allowed = subject && graduation?.month ? ["Graduation year", "Graduation date"] : ["Graduation year"];
        group({ ...education, Degree: degree || undefined }, allowed);
      }
    } else {
      // Many résumés name the major only inside the degree.
      group({ ...education, Discipline: disciplines.size === 1 ? [...disciplines][0] :
        disciplines.size ? undefined : splitDegree(education.Degree ?? "").subject });
    }
  }
  const roles = list(resume.experience).map(record);
  const current = roles.filter(role => savedCurrentFlag(role) ?? isPresentEndDate(role.endDate));
  if (current.length === 1) {
    group({ "Current employer": text(current[0].company), "Current job title": text(current[0].title),
      "Current employer start date": text(current[0].company) ? period(current[0].startDate)?.value : undefined });
  }
  const previous = previousRole(roles.filter(role => !current.includes(role)));
  if (previous && current.length <= 1) {
    group({ "Previous employer": text(previous.role.company), "Previous job title": text(previous.role.title),
      "Previous employer start date": previous.start?.value, "Previous employer end date": previous.end?.value });
  }
  const projects = list(resume.projects).map(record).filter(row => row.visible !== false);
  group({ "Project titles": uniqueList(names(projects.map(row => row.name ?? row.title))),
    "Project technologies": uniqueList(names(projects.flatMap(row => list(row.technologies)))) });

  const profileSkills = names(list(profile.verified_skills));
  const resumeSkills = names(list(resume.skills).flatMap(row => typeof row === "string" ? [row] : list(record(row).skills)));
  add("Skills", uniqueList([...profileSkills, ...resumeSkills]),
    resumeSkills.length ? "document:tailored.skills" + (profileSkills.length ? "+profile:overview.verified_skills" : "")
      : "profile:overview.verified_skills");
  add("Certifications", uniqueList(names([
    ...list(resume.certifications).map(row => typeof row === "string" ? row : record(row).name),
    ...list(resume.certificationEntries).map(row => record(row).title),
  ])), "document:tailored.certifications");
  add("Professional summary", professionalSummary(resume, resumeSkills), "document:tailored.professional_summary");

  for (const [field, label] of Object.entries({
    timezone: "Time zone", target_roles: "Target roles",
    preferred_locations: "Preferred locations", location_preference: "Location preference",
    work_mode_preference: "Work mode preference",
  })) add(label, text(profile[field]), "profile:overview." + field);
  add("Target industries", uniqueList(names(list(profile.target_industries))), "profile:overview.target_industries");
  const snapshot: PreparationSnapshot = { answers, evidence, blocked };
  if (purpose === "draft" && !approved.blocked.some(item => /\b(?:skills?|technologies|experience|employer|job title)\b/i.test(item.question))) {
    const lines = workExcerpts(resume, [...profileSkills, ...resumeSkills]);
    if (lines.length) snapshot.workExcerpts = { candidateId: identity.candidateId, lines };
  }
  return snapshot;
}
