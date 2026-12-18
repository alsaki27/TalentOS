import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const root = process.cwd();
let currentHead = process.argv[2];
if (!currentHead) {
  try { currentHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(); }
  catch { fail("cannot determine current HEAD"); }
}
if (!/^[0-9a-f]{40}$/i.test(currentHead)) fail("expected full 40-character current HEAD SHA");
const trackedChanges = execFileSync("git", ["diff", "--name-only", currentHead, "--"], { cwd: root, encoding: "utf8" })
  .split(/\r?\n/).filter(Boolean).map((file) => file.replace(/\\/g, "/"));
const untrackedFiles = execFileSync("git", ["ls-files", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" })
  .split(/\r?\n/).filter(Boolean).map((file) => file.replace(/\\/g, "/"));
const changedCode = trackedChanges.filter((file) => !file.startsWith("docs/"));
const untrackedCode = untrackedFiles.filter((file) =>
  /^(?:src|sql|scripts|public)\//.test(file) || /^(?:package\.json|package-lock\.json|tsconfig[^/]*\.json|vitest\.config\.[^/]+|next\.config\.[^/]+)$/.test(file));
if (changedCode.length || untrackedCode.length) {
  fail("working tree has uncommitted code changes; current-HEAD lab evidence cannot be trusted" +
    (changedCode.length ? ": " + changedCode.slice(0, 5).join(", ") : "") +
    (untrackedCode.length ? "; untracked: " + untrackedCode.slice(0, 5).join(", ") : ""));
}
const scriptsRoot = path.join(root, "scripts/local-lab");
if (!fs.existsSync(path.join(scriptsRoot, "m2-check.ps1"))) fail("m2-check.ps1 is missing");
const evidenceBase = path.join(root, "docs/ai-apply-agents/goal-runs");
if (!fs.existsSync(evidenceBase)) fail("M2 evidence directory is missing");
const candidateHeads = fs.readdirSync(evidenceBase, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && /^[0-9a-f]{40}$/i.test(entry.name))
  .map((entry) => entry.name)
  .filter((head) => fs.existsSync(path.join(evidenceBase, head, "m2-check.txt")));
const validHeads = candidateHeads.filter((head) => isAncestor(head, currentHead) &&
  evidenceOnlyChanges(head, currentHead, `docs/ai-apply-agents/goal-runs/${head}/`));
const newestHeads = validHeads.filter((candidate) => validHeads.every((other) => isAncestor(other, candidate)));
if (newestHeads.length !== 1) fail("expected one newest tested-code SHA on the current ancestry chain with docs-only M2 evidence; found " + newestHeads.length);
const head = newestHeads[0];
const evidenceRoot = path.join(root, "docs/ai-apply-agents/goal-runs", head);
const reportPath = path.join(evidenceRoot, "m2-check.txt");
const manifestPath = path.join(evidenceRoot, "run-manifest.json");
const dbAuditPath = path.join(evidenceRoot, "db-audit.json");
const simulatorPath = path.join(evidenceRoot, "portal-simulator.jsonl");
const routeAuditPath = path.join(evidenceRoot, "server-route-audit.jsonl");
for (const file of [reportPath, manifestPath, dbAuditPath, simulatorPath, routeAuditPath]) {
  if (!fs.existsSync(file)) fail("required evidence artifact is missing: " + path.relative(root, file));
}
const report = fs.readFileSync(reportPath, "utf8");
if (!report.split(/\r?\n/).some((line) => line.trim() === "HEAD_SHA=" + head)) fail("m2-check evidence does not declare matching HEAD_SHA");
if (/FAIL\s+S(?:[1-9]|1[0-9]|2[01])\b/i.test(report)) fail("scenario failure found in evidence");
let manifest;
try { manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")); }
catch { fail("run manifest is invalid JSON"); }
if (manifest.headSha !== head || manifest.synthetic !== true) fail("manifest must be synthetic and match current HEAD");
if (Object.keys(manifest).some((key) => !["headSha", "synthetic", "runStartedAt", "scenarios"].includes(key))) fail("manifest contains unapproved top-level fields");
if (typeof manifest.runStartedAt !== "string" || Number.isNaN(Date.parse(manifest.runStartedAt))) fail("manifest runStartedAt must be an ISO timestamp");
const scenarios = manifest.scenarios || {};
const expectedScenarioKeys = Array.from({ length: 21 }, (_, index) => "S" + (index + 1)).sort();
const actualScenarioKeys = Object.keys(scenarios).sort();
if (actualScenarioKeys.length !== expectedScenarioKeys.length ||
    actualScenarioKeys.some((key, index) => key !== expectedScenarioKeys[index])) {
  fail("manifest scenarios must contain exactly S1 through S21");
}
const uniqueBindings = { applicationId: new Set(), ticketId: new Set(), jobId: new Set() };
for (let i = 1; i <= 21; i += 1) {
  const scenario = scenarios["S" + i];
  if (!isUuidObject(scenario)) fail("manifest S" + i + " must bind application, ticket, candidate, and job UUIDs");
  assertUniqueBindings(uniqueBindings, scenario, "S" + i);
  for (const key of Object.keys(scenario)) {
    if (!["applicationId", "ticketId", "candidateId", "jobId", "subcases", "status"].includes(key)) fail("manifest S" + i + " has an unapproved field");
  }
  if (scenario.status !== undefined && (typeof scenario.status !== "string" || !/^[a-z0-9_-]{1,80}$/i.test(scenario.status))) fail("manifest S" + i + " has an unsafe status label");
  if (scenario.subcases !== undefined) {
    if (!scenario.subcases || typeof scenario.subcases !== "object" || Array.isArray(scenario.subcases)) fail("manifest S" + i + " subcases are malformed");
    for (const [name, subcase] of Object.entries(scenario.subcases)) {
      if (!/^[a-z][a-zA-Z0-9]{0,50}$/.test(name) || !isUuidObject(subcase) ||
          Object.keys(subcase).some((key) => !["applicationId", "ticketId", "candidateId", "jobId", "status"].includes(key))) {
        fail("manifest S" + i + " has an invalid or non-UUID subcase");
      }
    }
  }
}
if (!isUuidObject(scenarios.S3?.subcases?.candidateQuestion)) fail("manifest is missing UUID-bound S3 candidateQuestion subcase");
assertUniqueBindings(uniqueBindings, scenarios.S3.subcases.candidateQuestion, "S3_candidate_reply");
for (const portal of ["linkedin", "indeed"]) {
  if (!isUuidObject(scenarios.S18?.subcases?.[portal])) fail("manifest is missing UUID-bound S18 " + portal + " refusal subcase");
}
for (let i = 1; i <= 21; i += 1) {
  const key = "S" + i;
  if (!Object.hasOwn(scenarios, key)) fail("manifest is missing " + key);
  const reportLine = report.split(/\r?\n/).find((item) => new RegExp("^PASS\\s+" + key + "(?:\\s|$)").test(item));
  if (reportLine) continue;
  if (i === 20 && !forecasterBuilt(root) && report.split(/\r?\n/).some((item) => item.trim() === "SKIP S20: forecaster not built")) continue;
  fail("missing PASS " + key + (i === 20 && forecasterBuilt(root) ? " (forecaster exists; skip is not allowed)" : ""));
}
if (!report.split(/\r?\n/).some((line) => /^PASS\s+S3_candidate_reply(?:\s|:|$)/.test(line.trim()))) {
  fail("missing PASS S3_candidate_reply for the candidate-question/reply learning loop");
}
for (const invariant of [
  "PASS GUARD no browser submission attempts or receipts",
  "PASS GUARD no submission routes in server audit",
  "PASS GUARD no submit/apply final actions in simulator",
  "PASS GUARD no applied applications",
]) {
  if (!report.split(/\r?\n/).some((line) => line.trim() === invariant)) fail("missing safety proof: " + invariant);
}
const allowedSimulatorKeys = new Set(["at", "method", "portal", "host", "path", "scenario", "result"]);
const simulatorRows = readJsonl(simulatorPath);
for (const [index, row] of simulatorRows.entries()) {
  const extra = Object.keys(row).filter((key) => !allowedSimulatorKeys.has(key));
  if (extra.length) fail("simulator log row " + (index + 1) + " contains unapproved fields");
  if (row.scenario !== undefined && !/^S(?:[1-9]|1[0-9]|2[01])$/.test(row.scenario)) fail("simulator row has invalid scenario tag");
  if (/[?#]/.test(String(row.path || ""))) fail("simulator path must contain pathname only");
  if (["blocked_final_action", "final_action_attempt"].includes(String(row.result || "").toLowerCase())) fail("simulator recorded a blocked final action attempt");
  if (String(row.method || "").toUpperCase() === "POST" && /(?:^|\/)(?:submit(?:-application)?|apply(?:-now)?|final-apply|grant|(?:browser-)?attempt|(?:browser-)?receipt|submission-observation|confirm-submission)(?:\/|$)/i.test(String(row.path || ""))) {
    fail("simulator log contains a submit/apply/final-action POST path");
  }
}
const dbAudit = readJson(dbAuditPath);
if (dbAudit.testedHeadSha !== head || dbAudit.synthetic !== true) fail("DB audit is not synthetic or does not match tested code SHA");
if (!Array.isArray(dbAudit.scenarios) || !Array.isArray(dbAudit.agentRunIds)) fail("DB audit must include scenario and agent-run summaries");
for (let i = 1; i <= 21; i += 1) {
  const scenario = dbAudit.scenarios.find((item) => item?.id === "S" + i);
  if (!scenario) fail("DB audit is missing scenario summary S" + i);
  if (Object.keys(scenario).some((key) => !["id", "passed", "status", "reason"].includes(key))) fail("DB audit S" + i + " contains unapproved fields");
  const forecasterSkip = i === 20 && scenario.status === "skipped" && scenario.reason === "forecaster_not_built";
  if (scenario.passed !== true && !forecasterSkip) fail("DB audit scenario S" + i + " did not pass");
}
const candidateReply = dbAudit.scenarios.find((scenario) => scenario?.id === "S3_candidate_reply");
if (!candidateReply || candidateReply.passed !== true || Object.keys(candidateReply).some((key) => !["id", "passed", "status", "reason"].includes(key))) {
  fail("DB audit does not prove the S3 candidate reply loop");
}
const expectedAgents = ["ai_apply_posting_screener", "ai_apply_answer_matcher", "ai_apply_answer_drafter",
  "ai_apply_fact_request_writer", "ai_apply_fact_reply_parser", "ai_apply_blocker_triage", "ai_apply_form_navigator",
  "ai_apply_review_checker", "ai_apply_receipt_matcher", "ai_apply_lab_digest", "account_recovery_link_selector",
  "ai_apply_destination_resolver"];
for (const agentId of expectedAgents) {
  if (!dbAudit.agentRunIds.includes(agentId)) fail("DB audit is missing a shadow run for " + agentId);
}
if (!dbAudit.safety || dbAudit.safety.submissionAttemptCount !== 0 || dbAudit.safety.appliedApplicationCount !== 0 ||
    dbAudit.safety.submissionRouteCount !== 0 || dbAudit.safety.simulatorFinalActionCount !== 0) {
  fail("DB audit does not prove zero attempts, applied applications, final routes, and final actions");
}
if (Object.keys(dbAudit.safety).some((key) => !["submissionAttemptCount", "appliedApplicationCount", "submissionRouteCount", "simulatorFinalActionCount"].includes(key))) {
  fail("DB audit safety summary contains unapproved fields");
}
const allowedRouteKeys = new Set(["at", "method", "path", "status"]);
const routeAuditRows = readJsonl(routeAuditPath);
if (!routeAuditRows.length || !routeAuditRows.some((row) => String(row.path || "").startsWith("/api/"))) {
  fail("server route audit is empty or did not capture API traffic");
}
for (const [index, row] of routeAuditRows.entries()) {
  const extra = Object.keys(row).filter((key) => !allowedRouteKeys.has(key));
  if (extra.length) fail("server route audit row " + (index + 1) + " contains unapproved fields");
  if (!/^(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)$/.test(String(row.method || "")) ||
      !Number.isInteger(Number(row.status)) || Number(row.status) < 100 || Number(row.status) > 599) {
    fail("server route audit row " + (index + 1) + " has a malformed method or HTTP status");
  }
  if (/(?:browser-attempt|submission-attempt|submission-receipt|browser-receipt|submission-observation|(?:submission|apply)-grant|authorize-submission|confirm-submission|ai-apply-reconcile)/i.test(String(row.path || ""))) {
    fail("server route audit contains a final submission route hit");
  }
}
for (const file of [reportPath, manifestPath, dbAuditPath, simulatorPath, routeAuditPath]) {
  const content = fs.readFileSync(file, "utf8");
  if (/postgres(?:ql)?:\/\/|skm_[a-z0-9._-]{12,}|gh[pousr]_[a-z0-9]{20,}|Bearer\s+[a-z0-9._-]{16,}|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(content)) fail("possible secret or email found in " + path.relative(root, file));
}
console.log("PASS T16 evidence: " + head + ", S1-S21 and no-submit invariants independently verified.");
function fail(message) {
  console.error("FAIL T16: " + message);
  process.exit(1);
}
function readJsonl(file) {
  const text = fs.readFileSync(file, "utf8");
  return text.split(/\r?\n/).filter(Boolean).map((line, index) => {
    try { return JSON.parse(line); }
    catch { fail(path.basename(file) + " line " + (index + 1) + " is invalid JSON"); }
  });
}
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { fail(path.basename(file) + " is invalid JSON"); }
}
function isUuidObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return ["applicationId", "ticketId", "candidateId", "jobId"].every((key) =>
    typeof value[key] === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value[key]));
}
function assertUniqueBindings(sets, value, label) {
  for (const field of Object.keys(sets)) {
    if (sets[field].has(value[field])) fail("manifest " + label + " reuses " + field + " from another scenario");
    sets[field].add(value[field]);
  }
}
function isAncestor(ancestor, descendant) {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", ancestor, descendant], { cwd: root, stdio: "ignore" });
    return true;
  } catch { return false; }
}
function evidenceOnlyChanges(ancestor, descendant, allowedPrefix) {
  if (ancestor === descendant) return false;
  let changed;
  try {
    changed = execFileSync("git", ["diff", "--name-only", ancestor, descendant], { cwd: root, encoding: "utf8" })
      .split(/\r?\n/).filter(Boolean);
  } catch { return false; }
  const normalized = changed.map((file) => file.replace(/\\/g, "/"));
  return normalized.length > 0 && normalized.every((file) => file.startsWith("docs/")) &&
    normalized.some((file) => file.startsWith(allowedPrefix));
}
function forecasterBuilt(repo) {
  const codeRoots = [path.join(repo, "src/lib/ai/ai-apply-agents"), path.join(repo, "src/server/services/aiApplyAgents")];
  for (const base of codeRoots) {
    if (!fs.existsSync(base)) continue;
    const stack = [base];
    while (stack.length) {
      const current = stack.pop();
      for (const name of fs.readdirSync(current)) {
        const file = path.join(current, name);
        if (fs.statSync(file).isDirectory()) stack.push(file);
        else if (/\.(?:ts|tsx|js|mjs|cjs)$/.test(name) && !/test|fixture/i.test(name) &&
                 /(?:ai_apply_question_forecaster|questionForecaster)/i.test(fs.readFileSync(file, "utf8"))) return true;
      }
    }
  }
  return false;
}
