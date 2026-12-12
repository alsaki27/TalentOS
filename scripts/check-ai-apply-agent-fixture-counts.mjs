import fs from "node:fs";
import path from "node:path";

const root = path.resolve("src/test/fixtures/ai-apply-agents");
const targets = new Map([
  ["ai_apply_posting_screener", 40], ["ai_apply_answer_matcher", 120], ["ai_apply_answer_drafter", 60],
  ["ai_apply_fact_request_writer", 20], ["ai_apply_fact_reply_parser", 50], ["ai_apply_blocker_triage", 80],
  ["ai_apply_form_navigator", 30], ["ai_apply_review_checker", 40], ["ai_apply_receipt_matcher", 60],
  ["ai_apply_lab_digest", 15], ["account_recovery_link_selector", 40],
]);
const additionalMinimums = new Map([["ai_apply_destination_resolver", 30]]);
const allowedAgents = new Set([...targets.keys(), ...additionalMinimums.keys()]);
if (!fs.existsSync(root)) throw new Error(`Fixture directory is missing: ${root}`);
const counts = new Map([...allowedAgents].map(id => [id, 0]));
const errors = [];
for (const file of walk(root).filter(name => name.endsWith(".json"))) {
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { errors.push(`${path.relative(root, file)}: invalid JSON`); continue; }
  if (!doc || typeof doc !== "object" || Array.isArray(doc) || !allowedAgents.has(doc.agentId) || !Array.isArray(doc.fixtures)) {
    errors.push(`${path.relative(root, file)}: expected agentId and fixtures[]`);
    continue;
  }
  for (const fixture of doc.fixtures) {
    if (!fixture || fixture.agentId !== doc.agentId || !Object.hasOwn(fixture, "input") ||
        !Object.hasOwn(fixture, "expected") || !Object.hasOwn(fixture, "mockOutput") ||
        !Array.isArray(fixture.wrongVariants) || fixture.wrongVariants.length < 1) {
      errors.push(`${path.relative(root, file)}: each case needs agentId,input,expected,mockOutput,wrongVariants[]`);
      continue;
    }
    counts.set(doc.agentId, counts.get(doc.agentId) + 1);
  }
}
for (const [id, required] of targets) if (counts.get(id) !== required) errors.push(`${id}: expected ${required} fixtures, found ${counts.get(id)}`);
for (const [id, required] of additionalMinimums) if (counts.get(id) < required) errors.push(`${id}: expected >=${required} fixtures, found ${counts.get(id)}`);
if (errors.length) { console.error(errors.map(error => `FAIL: ${error}`).join("\n")); process.exit(1); }
console.log(`PASS: exact N2 counts for 11 agents; destination resolver >=30 (${[...counts.values()].reduce((a,b)=>a+b,0)} total).`);
function walk(directory) { return fs.readdirSync(directory).flatMap(name => { const file = path.join(directory,name); return fs.statSync(file).isDirectory() ? walk(file) : [file]; }); }
