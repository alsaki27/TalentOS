import fs from "node:fs";
import path from "node:path";

const root = path.resolve("src/test/fixtures/ai-apply-agents");
const targets = new Map([
  ["ai_apply_posting_screener", 40],
  ["ai_apply_answer_matcher", 120],
  ["ai_apply_answer_drafter", 60],
  ["ai_apply_fact_request_writer", 20],
  ["ai_apply_fact_reply_parser", 50],
  ["ai_apply_blocker_triage", 80],
  ["ai_apply_form_navigator", 30],
  ["ai_apply_review_checker", 40],
  ["ai_apply_receipt_matcher", 60],
  ["ai_apply_lab_digest", 15],
  ["account_recovery_link_selector", 40],
]);

if (!fs.existsSync(root)) throw new Error(`Fixture directory is missing: ${root}`);
const counts = new Map([...targets.keys()].map(id => [id, 0]));
const errors = [];
for (const file of walk(root).filter(name => name.endsWith(".json"))) {
  let fixture;
  try { fixture = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { errors.push(`${path.relative(root, file)}: invalid JSON`); continue; }
  if (!fixture || typeof fixture !== "object" || Array.isArray(fixture) || !targets.has(fixture.agentId) ||
      !Object.hasOwn(fixture, "input") || !Object.hasOwn(fixture, "expected") || !Object.hasOwn(fixture, "mockOutput")) {
    errors.push(`${path.relative(root, file)}: expected agentId, input, expected, and mockOutput`);
    continue;
  }
  counts.set(fixture.agentId, counts.get(fixture.agentId) + 1);
}
for (const [id, required] of targets) {
  const count = counts.get(id);
  if (count !== required) errors.push(`${id}: expected ${required} fixtures, found ${count}`);
}
if (errors.length) {
  console.error(errors.map(error => `FAIL: ${error}`).join("\n"));
  process.exit(1);
}
console.log(`PASS: all 11 agents have exact N2 counts (${[...counts.values()].reduce((sum, count) => sum + count, 0)} synthetic fixtures).`);

function walk(directory) {
  return fs.readdirSync(directory).flatMap(name => {
    const file = path.join(directory, name);
    return fs.statSync(file).isDirectory() ? walk(file) : [file];
  });
}
