// Obvious misfits that need no AI check. Deliberately narrow: a missed good job
// is worse than an irrelevant one, so anything unclear goes to the AI.

const FAMILIES: Record<string, RegExp> = {
  electrical: /\b(electrical|electronics?|power|substation|solar|photovoltaic|relay|protection|hardware|rf)\b/i,
  mechanical: /\b(mechanical|hvac|piping|thermal|mep)\b/i,
  civil: /\b(civil|structural|transportation|geotechnical|construction|survey(or)?|land development|steel detail\w*)\b/i,
  drafting: /\b(cad|drafter|drafting|draftsman|designer|detailer|revit|bim|vdc)\b/i,
  gis: /\b(gis|geospatial|osp|outside plant|fiber|telecom\w*)\b/i,
  data: /\b(data|business intelligence|bi|analytics|business analyst|operations analyst|reporting)\b/i,
  finance: /\b(accountant|accounting|finance|financial|accounts (payable|receivable)|credit|loan|fp&a|audit(or)?|tax)\b/i,
  software: /\b(software|developer|full[- ]?stack|back[- ]?end|front[- ]?end|devops|machine learning|ai engineer|cloud engineer)\b/i,
  it: /\b(it|information technology|help ?desk|service desk|desktop|technical support|systems? admin\w*)\b/i,
  network: /\bnetwork(ing)?\b/i,
  semiconductor: /\b(semiconductor|wafer|vlsi|asic|fpga|fab|process engineer)\b/i,
  manufacturing: /\b(manufacturing|production|quality|industrial|assembly|machinist|cnc)\b/i,
  marketing: /\b(marketing|seo|social media|content|growth)\b/i,
  sales: /\b(sales|account executive|business development)\b/i,
  health: /\b(nurse|nursing|physician|therapist|pharmac\w+|dental|clinical|medical assistant|caregiver)\b/i,
  people: /\b(recruiter|human resources|hr|talent acquisition)\b/i,
  legal: /\b(attorney|lawyer|paralegal|legal)\b/i,
  service: /\b(driver|warehouse|cashier|retail|cook|server|barista|janitor|custodian|security guard|teacher)\b/i,
};

// Work that people move between, so it never counts as the wrong role.
const RELATED = [
  ["drafting", "civil", "mechanical", "electrical", "gis"],
  ["electrical", "semiconductor", "manufacturing", "mechanical", "network"],
  ["data", "finance", "software", "it", "marketing", "sales"],
  ["it", "network", "gis", "software"],
  ["manufacturing", "mechanical", "civil"],
];

export const familiesOf = (text: string): string[] =>
  Object.entries(FAMILIES).filter(([, pattern]) => pattern.test(text)).map(([family]) => family);

const related = (a: string, b: string) => a === b || RELATED.some((group) => group.includes(a) && group.includes(b));

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?\\s*|\\d{1,2}/";
const RANGE = new RegExp(`\\b((?:19|20)\\d\\d)\\s*(?:-|–|—|to)\\s*(?:(?:${MONTH})?(?:19|20)\\d\\d|present|current|now)`, "gi");

/** Years since the earliest dated entry. It counts study too, so it errs high. */
export function documentedYears(resume: string, now = new Date()): number | null {
  const starts = [...resume.matchAll(RANGE)].map((match) => Number(match[1])).filter((year) => year >= 1970);
  return starts.length ? now.getUTCFullYear() - Math.min(...starts) : null;
}

/** The smallest number of years the text insists on. */
export function minimumYears(description: string): number | null {
  const found: number[] = [];
  for (const sentence of description.split(/(?<=[.!?;])\s+|\n/)) {
    if (!/\b(minimum|at least|must|requires?|required|mandatory)\b/i.test(sentence)
      || /\b(preferred|a plus|desired|nice to have|or equivalent|in lieu)\b/i.test(sentence)) continue;
    for (const match of sentence.matchAll(/\b(\d{1,2})\s*(?:\+|(?:-|–|to)\s*\d{1,2}\s*\+?)?\s*(?:or more\s+)?(?:years?|yrs?)\b/gi)) {
      if (Number(match[1]) <= 20) found.push(Number(match[1]));
    }
  }
  return found.length ? Math.min(...found) : null;
}

const SENIOR = /\b(senior|sr\.?|principal|staff engineer|director|head of|chief|vice president|vp|manager)\b/i;

export function prefilterReason(input: { title: string; description: string; resumes: string[]; roles: string; now?: Date }): string | null {
  const jobFamilies = familiesOf(input.title);
  const candidateFamilies = familiesOf(input.roles);
  if (jobFamilies.length && candidateFamilies.length
    && !jobFamilies.some((job) => candidateFamilies.some((own) => related(job, own)))) return "Wrong kind of role.";
  const years = input.resumes.map((resume) => documentedYears(resume, input.now)).filter((n): n is number => n !== null);
  if (!years.length) return null;
  const experience = Math.max(...years);
  if (SENIOR.test(input.title) && experience < 4) return "Too senior.";
  const needed = minimumYears(input.description);
  if (needed !== null && needed >= experience + 3) return "Asks for far more experience.";
  return null;
}

/** The role words a candidate is being placed for, from preferences and resumes. */
export function rolesOf(preferences: Record<string, unknown>, resumes: { target_roles?: unknown; target_industry?: string | null; name?: string | null }[]): string {
  return [preferences?.roles, ...resumes.flatMap((r) => [r.target_industry, r.name, ...(Array.isArray(r.target_roles) ? r.target_roles : [])])]
    .filter((value): value is string => typeof value === "string").join("\n");
}
