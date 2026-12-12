import { query } from "@/server/db/neon";
import type { AutomationControlState } from "@/lib/automationTypes";
import type { PilotReadiness, ReadinessCheck, ReadinessStatus } from "@/lib/automationReadinessTypes";
import { listAutomationControlStates } from "./automationControls";
import { configuredAtsPreparationPolicies } from "./browserWorkerEmployerPolicy";
import { browserQueueSnapshotSql } from "./browserWorkerQueueService";

// Read-only checklist for "can we turn on the real-candidate pilot?". Every
// check is tolerant: a missing table or a failing query yields "unknown" with
// the table named and never throws. Only counts, names of environment
// variables, candidate names and candidate ids are returned. Never an
// environment value (other than the pilot candidate ids the pilot itself is
// defined by), email, password or link.

/** Keep in step with EXPECTED_TABLES in scripts/release/apply-ai-apply-schema.sh (a test compares them). */
export const EXPECTED_SCHEMA_TABLES = [
  "candidate_employer_accounts", "candidate_employer_account_events", "browser_handoff_tickets",
  "candidate_employer_credentials", "global_application_answers", "candidate_employer_credential_versions",
  "ai_apply_agent_settings", "ai_apply_agent_runs", "ai_apply_agent_suggestions",
  "ai_apply_ticket_events", "ai_apply_outbox", "employer_account_recovery_requests", "automation_controls",
] as const;

const EXTRA_TABLES = [
  "ai_apply_pilot_candidates", "browser_worker_queue_workers", "candidates", "applications",
  "application_resume_versions", "application_resume_exports", "ai_automations",
] as const;

const MAX_PILOT_CANDIDATES = 10;
const WORKER_WINDOW = "2 minutes";
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

interface PgLikeError { code?: string; message?: string }

function errorRelation(error: unknown): string | null {
  const e = (error ?? {}) as PgLikeError;
  const match = /relation "([^"]+)" does not exist/i.exec(e.message ?? "");
  return match ? (match[1].split(".").pop() ?? match[1]) : null;
}

/** Plain text for a failed read: names the table when the error says so, never the raw message. */
function failureText(error: unknown, tables: readonly string[]): string {
  const relation = errorRelation(error);
  if (relation) return `Could not check: table ${relation} is missing.`;
  const code = (error as PgLikeError | null)?.code;
  return `Could not check: the query on ${tables.join(", ")} failed${code ? ` (code ${code})` : ""}.`;
}

const check = (id: string, label: string, status: ReadinessStatus, detail: string, fix: string): ReadinessCheck =>
  ({ id, label, status, detail, fix });

const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type TablePresence = Map<string, boolean>;

async function probeTables(): Promise<TablePresence | null> {
  try {
    const names = [...new Set<string>([...EXPECTED_SCHEMA_TABLES, ...EXTRA_TABLES])];
    const rows = await query<{ name: string; present: boolean }>(
      `SELECT t AS name, to_regclass(t) IS NOT NULL AS present FROM unnest($1::text[]) AS t`, [names]);
    const map: TablePresence = new Map(names.map(name => [name, false]));
    for (const row of Array.isArray(rows) ? rows : []) map.set(String(row.name), row.present === true);
    return map;
  } catch {
    return null;
  }
}

function missingOf(tables: TablePresence | null, needed: readonly string[]): string[] | null {
  if (!tables) return null; // could not probe at all
  return needed.filter(name => tables.get(name) !== true);
}

/** An "unknown" result when the tables a check needs are missing or could not be probed; otherwise null. */
function unavailable(id: string, label: string, tables: TablePresence | null, needed: readonly string[],
  fix: string): ReadinessCheck | null {
  const missing = missingOf(tables, needed);
  if (missing === null) {
    return check(id, label, "unknown", `Could not check the database for ${needed.join(", ")}.`,
      "Check that the database is reachable, then reload this panel.");
  }
  if (!missing.length) return null;
  return check(id, label, "unknown", `Cannot check: ${plural(missing.length, "table")} not installed (${missing.join(", ")}).`, fix);
}

const APPLY_SCHEMA_FIX = "Run scripts/release/apply-ai-apply-schema.sh against the database to install the missing tables.";

function schemaCheck(tables: TablePresence | null): ReadinessCheck {
  if (!tables) {
    return check("schema", "Database schema installed", "unknown", "Could not read the database to look for the AI Apply tables.",
      "Check that the database is reachable, then reload this panel.");
  }
  const missing = EXPECTED_SCHEMA_TABLES.filter(name => tables.get(name) !== true);
  if (!missing.length) {
    return check("schema", "Database schema installed", "pass",
      `All ${EXPECTED_SCHEMA_TABLES.length} AI Apply tables are installed.`, "Nothing to do.");
  }
  return check("schema", "Database schema installed", "fail",
    `${missing.length} of ${EXPECTED_SCHEMA_TABLES.length} tables are missing: ${missing.join(", ")}.`, APPLY_SCHEMA_FIX);
}

function cloudflareFix(envVar: string): string {
  return envVar.includes(" and ")
    ? `In Cloudflare set ${envVar.replace(" and ", " and set ")} so the environment allows this, then redeploy.`
    : `In Cloudflare set ${envVar}=true, then redeploy.`;
}

function envCeilingCheck(controls: AutomationControlState[] | null): ReadinessCheck {
  const label = "Environment allows every automation";
  if (!controls) {
    return check("env_ceilings", label, "unknown", "Could not read the automation controls.", "Reload this panel; if it persists, check the database connection.");
  }
  const gated = controls.filter(control => control.envVar);
  const blocked = gated.filter(control => !control.envAllows);
  if (!blocked.length) {
    return check("env_ceilings", label, "pass", `All ${gated.length} environment ceilings allow their automation.`, "Nothing to do.");
  }
  return check("env_ceilings", label, "fail",
    `${blocked.length} of ${gated.length} ceilings are off: ${blocked.map(control => control.envVar).join(", ")}.`,
    "In Cloudflare set each variable named here, then redeploy; the Controls below stay locked until you do.");
}

function controlChecks(controls: AutomationControlState[] | null, controlsTable: boolean | null): ReadinessCheck[] {
  if (!controls) return [];
  return controls.filter(control => control.key !== "ai_apply_pause_all").map(control => {
    const id = `control:${control.key}`;
    const setting = controlsTable === true ? (control.dbEnabled ? "turned on" : "turned off") : "setting unknown";
    const state = `${control.label}: environment ${control.envAllows ? "allows it" : "does not allow it"}; ${setting}; ${control.effective ? "effective" : "not effective"}.`;
    if (!control.envAllows) {
      return check(id, control.label, "fail", state,
        control.envVar ? cloudflareFix(control.envVar) : "Allow this in the environment, then redeploy.");
    }
    if (controlsTable !== true) {
      return check(id, control.label, "unknown", `${state} Table automation_controls is not installed or could not be read.`, APPLY_SCHEMA_FIX);
    }
    return check(id, control.label, "pass", state,
      control.dbEnabled ? "Nothing to do." : "The environment allows it. Turn it on in the Controls below when you are ready for the pilot.");
  });
}

function pausedCheck(controls: AutomationControlState[] | null, controlsTable: boolean | null): ReadinessCheck {
  const label = "AI Apply is not paused";
  if (controlsTable !== true) {
    return check("not_paused", label, "unknown", "Table automation_controls is not installed or could not be read; AI Apply reads as not paused.", APPLY_SCHEMA_FIX);
  }
  const pause = controls?.find(control => control.key === "ai_apply_pause_all");
  if (!pause) return check("not_paused", label, "unknown", "Could not read the pause setting.", "Reload this panel.");
  return pause.dbEnabled
    ? check("not_paused", label, "fail", "AI Apply is paused; nothing is claimed or dispatched.", "Use Resume at the top of this page when you are ready.")
    : check("not_paused", label, "pass", "AI Apply is not paused.", "Nothing to do.");
}

interface PilotCandidate { id: string; name: string | null }
interface PilotList { candidates: PilotCandidate[]; total: number; dbCount: number | null; envCount: number; rolloutAll: boolean; dbError: string | null }

function envPilotIds(): { ids: string[]; rolloutAll: boolean } {
  if (process.env.AI_APPLY_ROLLOUT === "all") return { ids: [], rolloutAll: true };
  if (process.env.AI_APPLY_ROLLOUT !== "pilot") return { ids: [], rolloutAll: false };
  const raw = process.env.AI_APPLY_PILOT_CANDIDATE_IDS;
  if (!raw || raw.length > 4000) return { ids: [], rolloutAll: false };
  const items = raw.split(",").map(item => item.trim().toLowerCase());
  return { ids: items.every(item => UUID.test(item)) ? [...new Set(items)] : [], rolloutAll: false };
}

async function loadPilotList(tables: TablePresence | null): Promise<PilotList> {
  const env = envPilotIds();
  const out: PilotList = { candidates: [], total: 0, dbCount: null, envCount: env.ids.length, rolloutAll: env.rolloutAll, dbError: null };
  const byId = new Map<string, string | null>();
  if (tables?.get("ai_apply_pilot_candidates") === true) {
    try {
      const rows = await query<{ id: string; name: string | null }>(
        `SELECT p.candidate_id::text AS id, c.name
           FROM ai_apply_pilot_candidates p LEFT JOIN candidates c ON c.id = p.candidate_id
          WHERE p.active ORDER BY p.added_at DESC, p.candidate_id LIMIT 200`);
      const list = Array.isArray(rows) ? rows : [];
      out.dbCount = list.length;
      for (const row of list) byId.set(String(row.id).toLowerCase(), row.name ?? null);
    } catch (error) { out.dbError = failureText(error, ["ai_apply_pilot_candidates"]); }
  }
  const envOnly = env.ids.filter(id => !byId.has(id));
  if (envOnly.length && tables?.get("candidates") === true) {
    try {
      const rows = await query<{ id: string; name: string | null }>(
        `SELECT id::text AS id, name FROM candidates WHERE id = ANY($1::uuid[])`, [envOnly]);
      const names = new Map((Array.isArray(rows) ? rows : []).map(row => [String(row.id).toLowerCase(), row.name ?? null]));
      for (const id of envOnly) byId.set(id, names.get(id) ?? null);
    } catch { for (const id of envOnly) byId.set(id, null); }
  } else {
    for (const id of envOnly) byId.set(id, null);
  }
  const all = [...byId.entries()].map(([id, name]) => ({ id, name }));
  out.total = all.length;
  out.candidates = all.slice(0, MAX_PILOT_CANDIDATES);
  return out;
}

function pilotListCheck(list: PilotList, tables: TablePresence | null): ReadinessCheck {
  const label = "Pilot candidates chosen";
  const fix = "Add at least one candidate in Pilot candidates below, or set AI_APPLY_ROLLOUT=pilot and AI_APPLY_PILOT_CANDIDATE_IDS in Cloudflare.";
  if (list.total > 0) {
    const parts = [];
    if (list.dbCount) parts.push(`${plural(list.dbCount, "active candidate")} in TalentOS`);
    if (list.envCount) parts.push(`${plural(list.envCount, "candidate")} in AI_APPLY_PILOT_CANDIDATE_IDS`);
    const capped = list.total > MAX_PILOT_CANDIDATES ? ` The first ${MAX_PILOT_CANDIDATES} are checked below.` : "";
    return check("pilot_candidates", label, "pass", `${parts.join(" and ")}.${capped}`,
      list.dbCount ? "Nothing to do. The TalentOS list is used only when the pilot-candidates control is effective." : "Nothing to do.");
  }
  if (list.rolloutAll) {
    return check("pilot_candidates", label, "fail",
      "AI_APPLY_ROLLOUT is set to all, which enrols every candidate instead of a pilot.",
      "In Cloudflare set AI_APPLY_ROLLOUT=pilot and list the pilot candidates before the real-candidate pilot.");
  }
  if (list.dbError) return check("pilot_candidates", label, "unknown", list.dbError, fix);
  if (tables?.get("ai_apply_pilot_candidates") !== true) {
    return check("pilot_candidates", label, "unknown",
      "No candidates in AI_APPLY_PILOT_CANDIDATE_IDS, and table ai_apply_pilot_candidates is not installed or could not be read.", APPLY_SCHEMA_FIX);
  }
  return check("pilot_candidates", label, "fail", "No active pilot candidates in TalentOS and none in AI_APPLY_PILOT_CANDIDATE_IDS.", fix);
}

const who = (c: PilotCandidate) => `${c.name ?? "Unnamed candidate"} (${c.id})`;

async function perCandidateChecks(list: PilotList, tables: TablePresence | null): Promise<ReadinessCheck[]> {
  const out: ReadinessCheck[] = [];
  const ids = list.candidates.map(c => c.id);
  if (!ids.length) return out;

  // Registered on an online worker.
  let workerCounts: Map<string, number> | null = null;
  let workerFailure: string | null = null;
  if (tables?.get("browser_worker_queue_workers") === true) {
    try {
      const rows = await query<{ id: string; workers: string }>(
        `SELECT cid::text AS id, count(w.id)::text AS workers
           FROM unnest($1::uuid[]) AS cid
           LEFT JOIN browser_worker_queue_workers w
             ON w.revoked_at IS NULL AND w.last_seen_at > now() - interval '${WORKER_WINDOW}'
            AND cid = ANY(w.advertised_candidate_ids)
          GROUP BY cid`, [ids]);
      workerCounts = new Map((Array.isArray(rows) ? rows : []).map(row => [String(row.id).toLowerCase(), num(row.workers)]));
    } catch (error) { workerFailure = failureText(error, ["browser_worker_queue_workers"]); }
  }

  // Ready tickets (applications only), then how many of those have an approved tailored PDF export.
  let ready: Map<string, number> | null = null;
  let readyFailure: string | null = null;
  if (tables?.get("applications") === true) {
    try {
      const rows = await query<{ id: string; ready: string }>(
        `SELECT a.candidate_id::text AS id, count(*)::text AS ready
           FROM applications a
          WHERE a.candidate_id = ANY($1::uuid[])
            AND COALESCE(a.application_stage, a.ae_stage) = 'ready_for_application'
            AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
          GROUP BY a.candidate_id`, [ids]);
      ready = new Map((Array.isArray(rows) ? rows : []).map(row => [String(row.id).toLowerCase(), num(row.ready)]));
    } catch (error) { readyFailure = failureText(error, ["applications"]); }
  }
  let pdfs: Map<string, number> | null = null;
  let pdfFailure: string | null = null;
  const pdfTables = ["applications", "application_resume_versions", "application_resume_exports"] as const;
  let pdfExact = false;
  if (pdfTables.every(name => tables?.get(name) === true)) {
    // Prefer the exact eligibility the PC's queue applies (approved PDF with
    // a usable stored copy, review approved, candidate applying, job active).
    // If that query cannot run, fall back to an approximate PDF-only count.
    try {
      const rows = await query<{ id: string; with_pdf: string }>(
        `SELECT a.candidate_id::text AS id, count(*)::text AS with_pdf
           FROM applications a ${browserQueueSnapshotSql.sourceJoins}
          WHERE a.candidate_id = ANY($1::uuid[]) AND ${browserQueueSnapshotSql.ready}
          GROUP BY a.candidate_id`, [ids]);
      pdfs = new Map((Array.isArray(rows) ? rows : []).map(row => [String(row.id).toLowerCase(), num(row.with_pdf)]));
      pdfExact = true;
    } catch {
      try {
        const rows = await query<{ id: string; with_pdf: string }>(
          `SELECT a.candidate_id::text AS id, count(*)::text AS with_pdf
             FROM applications a
            WHERE a.candidate_id = ANY($1::uuid[])
              AND COALESCE(a.application_stage, a.ae_stage) = 'ready_for_application'
              AND a.applied_at IS NULL AND a.ae_applied_at IS NULL
              AND EXISTS (
                SELECT 1 FROM application_resume_versions v
                JOIN application_resume_exports x ON x.application_id = a.id AND x.resume_version_id = v.id
               WHERE v.id = a.tailored_resume_version_id AND v.status = 'approved'
                 AND x.status = 'created' AND x.export_type = 'pdf'
                 AND x.content_sha256 ~ '^[a-f0-9]{64}$' AND x.file_size_bytes BETWEEN 5 AND 1999999)
            GROUP BY a.candidate_id`, [ids]);
        pdfs = new Map((Array.isArray(rows) ? rows : []).map(row => [String(row.id).toLowerCase(), num(row.with_pdf)]));
      } catch (error) { pdfFailure = failureText(error, [...pdfTables]); }
    }
  }

  for (const candidate of list.candidates) {
    const base = `candidate:${candidate.id}`;
    const name = who(candidate);

    const workerLabel = `${name}: registered on an online lab PC`;
    const workerMissing = unavailable(`${base}:worker`, workerLabel, tables, ["browser_worker_queue_workers"], APPLY_SCHEMA_FIX);
    if (workerMissing) out.push(workerMissing);
    else if (!workerCounts) out.push(check(`${base}:worker`, workerLabel, "unknown", workerFailure ?? "Could not check the lab PCs.", "Reload this panel."));
    else {
      const n = workerCounts.get(candidate.id) ?? 0;
      out.push(n > 0
        ? check(`${base}:worker`, workerLabel, "pass", `${plural(n, "online lab PC")} advertise this candidate.`, "Nothing to do.")
        : check(`${base}:worker`, workerLabel, "fail", "No lab PC seen in the last 2 minutes advertises this candidate.",
          "Sign this candidate into a lab PC, start the worker, and confirm it appears under Lab PCs."));
    }

    const readyLabel = `${name}: has a ticket ready for application`;
    const pdfLabel = `${name}: approved tailored PDF on ready tickets`;
    const readyMissing = unavailable(`${base}:ready`, readyLabel, tables, ["applications"], APPLY_SCHEMA_FIX);
    const pdfMissing = unavailable(`${base}:pdf`, pdfLabel, tables, pdfTables, APPLY_SCHEMA_FIX);
    const counts = { ready: ready?.get(candidate.id) ?? 0, pdf: pdfs?.get(candidate.id) ?? 0 };
    if (readyMissing) out.push(readyMissing);
    else if (!ready) out.push(check(`${base}:ready`, readyLabel, "unknown", readyFailure ?? "Could not check applications.", "Reload this panel."));
    else {
      out.push(counts.ready > 0
        ? check(`${base}:ready`, readyLabel, "pass", `${plural(counts.ready, "application")} in stage ready_for_application.`, "Nothing to do.")
        : check(`${base}:ready`, readyLabel, "fail", "No application is in stage ready_for_application.",
          "Move at least one of this candidate's applications to Ready for application on the AE queue."));
    }
    if (pdfMissing) out.push(pdfMissing);
    else if (!ready || !pdfs) out.push(check(`${base}:pdf`, pdfLabel, "unknown", pdfFailure ?? readyFailure ?? "Could not check resume exports.", "Reload this panel."));
    else if (counts.ready === 0) {
      out.push(check(`${base}:pdf`, pdfLabel, "unknown", "No ready tickets, so there is nothing to check yet.",
        "Get a ticket to Ready for application first; then this check can run."));
    } else {
      out.push(counts.pdf === counts.ready
        ? check(`${base}:pdf`, pdfLabel, "pass", `${counts.pdf} of ${counts.ready} ready tickets ${pdfExact ? "pass every check the PC applies (approved PDF, review approved, candidate applying, job active)" : "have an approved tailored PDF (approximate: the full PC check could not run)"}.`, "Nothing to do.")
        : check(`${base}:pdf`, pdfLabel, "fail", `${counts.pdf} of ${counts.ready} ready tickets ${pdfExact ? "pass every check the PC applies (approved PDF, review approved, candidate applying, job active)" : "have an approved tailored PDF (approximate: the full PC check could not run)"}.`,
          "Approve the tailored resume and wait for its PDF to be created for each ready ticket."));
    }
  }
  return out;
}

function atsOriginsCheck(controls: AutomationControlState[] | null): ReadinessCheck {
  const label = "ATS preparation origins configured";
  const ats = controls?.find(control => control.key === "ats_preparation");
  if (!ats) return check("ats_origins", label, "unknown", "Could not read the ATS preparation control.", "Reload this panel.");
  if (!ats.effective) {
    return check("ats_origins", label, "unknown",
      "Not evaluated: ATS form preparation is not effective yet, so no origins are loaded.",
      "Make ATS form preparation effective first (environment, control and not paused), then set AI_APPLY_ATS_PREPARATION_SITES.");
  }
  try {
    const count = configuredAtsPreparationPolicies().length;
    return count > 0
      ? check("ats_origins", label, "pass", `${plural(count, "ATS origin")} configured for preparation.`, "Nothing to do.")
      : check("ats_origins", label, "fail", "ATS preparation is effective but no valid origins are configured.",
        "In Cloudflare set AI_APPLY_ATS_PREPARATION_SITES to a valid list of approved portals, plus BROWSER_WORKER_QUEUE_ENABLED and AI_APPLY_QUEUE_ENABLED as true.");
  } catch {
    return check("ats_origins", label, "unknown", "Could not read the configured origins.", "Reload this panel.");
  }
}

async function agentsCheck(tables: TablePresence | null): Promise<ReadinessCheck> {
  const label = "AI agents are not in auto mode";
  const needed = ["ai_apply_agent_settings", "ai_automations"];
  const missing = unavailable("agents", label, tables, needed, APPLY_SCHEMA_FIX);
  if (missing) return missing;
  try {
    const rows = await query<{ mode: string; n: string }>(
      `SELECT s.mode, count(*)::text AS n
         FROM ai_apply_agent_settings s JOIN ai_automations a ON a.id = s.automation_id
        WHERE a.group_label = 'AI Apply Agents' GROUP BY s.mode ORDER BY s.mode`);
    const counts = new Map((Array.isArray(rows) ? rows : []).map(row => [String(row.mode), num(row.n)]));
    const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
    const modes = ["off", "shadow", "suggest", "auto"].filter(mode => counts.has(mode)).map(mode => `${counts.get(mode)} ${mode}`);
    const detail = total ? `${plural(total, "AI Apply agent")}: ${modes.join(", ")}.` : "No AI Apply agents are configured.";
    const auto = counts.get("auto") ?? 0;
    return auto > 0
      ? check("agents", label, "fail", `${detail} ${plural(auto, "agent")} can act without review.`,
        "On the Agents tab set every agent to shadow or suggest until the pilot has run cleanly.")
      : check("agents", label, "pass", detail, "Nothing to do.");
  } catch (error) {
    return check("agents", label, "unknown", failureText(error, needed), "Reload this panel.");
  }
}

async function workerOnlineCheck(tables: TablePresence | null): Promise<ReadinessCheck> {
  const label = "A lab PC worker is online";
  const missing = unavailable("worker_online", label, tables, ["browser_worker_queue_workers"], APPLY_SCHEMA_FIX);
  if (missing) return missing;
  try {
    const rows = await query<{ online: string; total: string }>(
      `SELECT count(*) FILTER (WHERE last_seen_at > now() - interval '${WORKER_WINDOW}')::text AS online, count(*)::text AS total
         FROM browser_worker_queue_workers WHERE revoked_at IS NULL`);
    const online = num(rows?.[0]?.online);
    const total = num(rows?.[0]?.total);
    return online > 0
      ? check("worker_online", label, "pass", `${online} of ${plural(total, "lab PC")} seen in the last 2 minutes.`, "Nothing to do.")
      : check("worker_online", label, "fail", `${plural(total, "registered lab PC")}, none seen in the last 2 minutes.`,
        total ? "Start the browser worker on a lab PC and check it can reach TalentOS." : "Register a lab PC worker, then start it.");
  } catch (error) {
    return check("worker_online", label, "unknown", failureText(error, ["browser_worker_queue_workers"]), "Reload this panel.");
  }
}

export async function buildPilotReadiness(): Promise<PilotReadiness> {
  const [tables, controls] = await Promise.all([
    probeTables(),
    listAutomationControlStates().catch((): AutomationControlState[] | null => null),
  ]);
  const controlsTable = tables ? tables.get("automation_controls") === true : null;
  const list = await loadPilotList(tables);

  const checks: ReadinessCheck[] = [
    schemaCheck(tables),
    envCeilingCheck(controls),
    ...controlChecks(controls, controlsTable),
    pausedCheck(controls, controlsTable),
    pilotListCheck(list, tables),
    ...(await perCandidateChecks(list, tables)),
    atsOriginsCheck(controls),
    await agentsCheck(tables),
    await workerOnlineCheck(tables),
  ];
  const summary = { pass: 0, fail: 0, unknown: 0 };
  for (const item of checks) summary[item.status] += 1;
  return {
    generatedAt: new Date().toISOString(),
    ready: summary.fail === 0 && summary.unknown === 0,
    summary,
    checks,
  };
}
