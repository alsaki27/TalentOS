import fields from "../../../scripts/job_pool/fields.json";
import { query } from "@/server/db/neon";

// What the candidates being placed right now are looking for, as totals only:
// no names, ids or free text from a profile leaves this service. Field ids and
// titles are the job pool's own (scripts/job_pool/fields.json), so every job
// source can bring in the same fields.

export interface ActiveCandidateRow {
  id: string;
  roles: string | null;          // candidate and approved résumé target roles, newline separated
  preferred_locations: string | null;
  work_authorization: string | null;
  visa_status: string | null;
  citizenship_status: string | null;
  security_clearance: string | null;
}

const STATES: Record<string, string> = Object.fromEntries(
  ("alabama:AL,alaska:AK,arizona:AZ,arkansas:AR,california:CA,colorado:CO,connecticut:CT,delaware:DE," +
  "district of columbia:DC,florida:FL,georgia:GA,hawaii:HI,idaho:ID,illinois:IL,indiana:IN,iowa:IA,kansas:KS," +
  "kentucky:KY,louisiana:LA,maine:ME,maryland:MD,massachusetts:MA,michigan:MI,minnesota:MN,mississippi:MS," +
  "missouri:MO,montana:MT,nebraska:NE,nevada:NV,new hampshire:NH,new jersey:NJ,new mexico:NM,new york:NY," +
  "north carolina:NC,north dakota:ND,ohio:OH,oklahoma:OK,oregon:OR,pennsylvania:PA,rhode island:RI," +
  "south carolina:SC,south dakota:SD,tennessee:TN,texas:TX,utah:UT,vermont:VT,virginia:VA,washington:WA," +
  "west virginia:WV,wisconsin:WI,wyoming:WY").split(",").map((pair) => pair.split(":")),
);
const CODES = new Set(Object.values(STATES));

export function placesOf(text: string | null): string[] {
  const value = text ?? "";
  const places = new Set<string>();
  if (/\banywhere\b|\brelocat|\bany (?:state|location)|\bnationwide\b|\bopen to\b/i.test(value) && !/\b(?:no|not)\b[^.;,]{0,20}relocat/i.test(value)) places.add("anywhere");
  if (/\bremote\b/i.test(value)) places.add("remote");
  // Longest names first, so "West Virginia" is not also read as "Virginia".
  let rest = value.toLowerCase();
  for (const name of Object.keys(STATES).sort((a, b) => b.length - a.length)) {
    if (rest.includes(name)) { places.add(STATES[name]); rest = rest.split(name).join(" "); }
  }
  // Two-letter codes only as written in capitals, so "in" and "or" are not states.
  for (const code of value.match(/\b[A-Z]{2}\b/g) ?? []) if (CODES.has(code)) places.add(code);
  return places.size ? [...places] : ["anywhere"];
}

const words = (value: string) => ` ${value.toLowerCase().replace(/[^a-z0-9&+]+/g, " ").trim()} `;
const LEVELS = / (?:senior|sr|junior|jr|entry level|associate|lead|i|ii|iii) /g;

export function fieldsOf(roles: string | null): string[] {
  const wanted = (roles ?? "").split(/[\n,;|/]+/).map((role) => words(role).replace(LEVELS, " ")).filter((role) => role.trim());
  return fields.filter((field) => field.titles.some((title) => {
    const known = words(title);
    return wanted.some((role) => role.includes(known) || (role.trim().includes(" ") && known.includes(role)));
  })).map((field) => field.id);
}

export function summarizeActiveFields(rows: ActiveCandidateRow[]) {
  const byField = new Map<string, { candidates: number; places: Map<string, { state: string; candidates: number; citizen: boolean; clearance: boolean }> }>();
  let unmatched = 0;
  for (const row of rows) {
    const status = [row.citizenship_status, row.work_authorization, row.visa_status].filter(Boolean).join(" ");
    const citizen = /\b(?:u\.?s\.?|united states) citizen\b/i.test(status);
    const clearance = Boolean(row.security_clearance?.trim() && !/^(?:no|none|n\/a)\b/i.test(row.security_clearance.trim()));
    const matched = fieldsOf(row.roles);
    if (!matched.length) unmatched += 1;
    for (const id of matched) {
      const entry = byField.get(id) ?? { candidates: 0, places: new Map() };
      entry.candidates += 1;
      for (const state of placesOf(row.preferred_locations)) {
        const place = entry.places.get(state) ?? { state, candidates: 0, citizen: false, clearance: false };
        place.candidates += 1;
        place.citizen ||= citizen;
        place.clearance ||= clearance;
        entry.places.set(state, place);
      }
      byField.set(id, entry);
    }
  }
  return {
    candidates: rows.length,
    unmatched,
    fields: [...byField].map(([field, entry]) => ({ field, candidates: entry.candidates, places: [...entry.places.values()] }))
      .sort((a, b) => b.candidates - a.candidates),
  };
}

export async function activeFields() {
  const rows = await query<ActiveCandidateRow>(
    `SELECT c.id, c.preferred_locations::text, c.work_authorization, c.visa_status,
            r.preferences->>'citizenshipStatus' AS citizenship_status,
            r.preferences->>'securityClearance' AS security_clearance,
            concat_ws(E'\\n', c.target_roles::text, (
              SELECT string_agg(concat_ws(E'\\n', br.target_roles::text, br.target_industry), E'\\n')
                FROM base_resumes br WHERE br.candidate_id = c.id AND br.status = 'approved')) AS roles
       FROM candidates c
       LEFT JOIN scheduled_candidate_logging_candidate_rules r ON r.candidate_id = c.id
      WHERE c.status = 'active' AND c.pipeline_stage = 'applying'`,
  );
  const summary = summarizeActiveFields(rows);
  console.log(`[active fields] ${JSON.stringify({ candidates: summary.candidates, unmatched: summary.unmatched,
    fields: summary.fields.map((f) => [f.field, f.candidates]) })}`);
  return summary;
}
