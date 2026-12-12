import fs from "node:fs";
import path from "node:path";

const fixtureRoot = path.join(process.cwd(), "src/test/fixtures/ai-apply-agents");
const files = fs.existsSync(fixtureRoot)
  ? walk(fixtureRoot).filter(file => file.endsWith(".json"))
  : [];
const live = process.env.RUN_LIVE_AI_EVALS === "true";

if (live) {
  throw new Error("Live AI evaluations are not run by the agent harness. Use an owner-approved runbook and never put credentials in this environment.");
}
if (files.length === 0) {
  throw new Error("Offline AI Apply evaluation failed: no agent fixtures exist. The harness never treats an empty evaluation set as a pass. No provider calls made.");
}

let checked = 0;
for (const file of files) {
  const fixture = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
  if (!fixture || typeof fixture !== "object" || typeof fixture.agentId !== "string" ||
      typeof fixture.input !== "object" || fixture.input === null || !("expected" in fixture)) {
    throw new Error(`Invalid evaluation fixture shape: ${path.relative(process.cwd(), file)}`);
  }
  checked++;
}
const byAgent = new Map<string, number>();
for (const file of files) {
  const fixture = JSON.parse(fs.readFileSync(file, "utf8")) as { agentId: string };
  byAgent.set(fixture.agentId, (byAgent.get(fixture.agentId) ?? 0) + 1);
}
const minimumExamplesPerAgent = 40;
const requiredAgentIds = [
  "ai_apply_posting_screener", "ai_apply_answer_matcher", "ai_apply_answer_drafter",
  "ai_apply_fact_request_writer", "ai_apply_fact_reply_parser", "ai_apply_blocker_triage",
  "ai_apply_form_navigator", "ai_apply_review_checker", "ai_apply_receipt_matcher",
  "ai_apply_lab_digest", "account_recovery_link_selector",
];
const deficient = requiredAgentIds.filter(id => (byAgent.get(id) ?? 0) < minimumExamplesPerAgent);
if (deficient.length) {
  throw new Error(`Offline AI Apply evaluation failed: require at least ${minimumExamplesPerAgent} fixtures for each of ${requiredAgentIds.length} agents; ${deficient.map(id => `${id}=${byAgent.get(id) ?? 0}`).join(", ")}. Fixture-count validation is not a model-quality score. No provider calls made.`);
}
console.log(`Offline AI Apply evaluation: ${checked} fixture records shape-checked and minimum per-agent counts met. This is not a model-quality score. No provider calls made.`);

function walk(directory: string): string[] {
  return fs.readdirSync(directory).flatMap(name => {
    const file = path.join(directory, name);
    return fs.statSync(file).isDirectory() ? walk(file) : [file];
  });
}
