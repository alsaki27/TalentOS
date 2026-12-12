import fs from "node:fs";
import path from "node:path";

const subscriptionsPath = "src/server/services/aiApplyAgents/subscriptions.ts";
const subscriptionText = fs.readFileSync(subscriptionsPath, "utf8");
const sourceRoot = path.resolve("src");
const sourceFiles = walk(sourceRoot).filter(file => /\.(?:ts|tsx|js|mjs)$/.test(file) &&
  !file.includes(`${path.sep}test${path.sep}`) &&
  !file.includes(`${path.sep}aiApplyAgents${path.sep}`) &&
  !file.includes(`${path.sep}ai-apply-agents${path.sep}`));
const productSource = sourceFiles.map(file => fs.readFileSync(file, "utf8")).join("\n");
const requiredPairs = [
  ["ticket_routed", "ai_apply_posting_screener"],
  ["agent_answer_matched", "ai_apply_answer_drafter"],
  ["worker_result_stored", "ai_apply_review_checker"],
  ["email_triaged", "ai_apply_receipt_matcher"],
  ["candidate_question_requested", "ai_apply_fact_request_writer"],
  ["candidate_reply_ingested", "ai_apply_fact_reply_parser"],
];
const failures = [];
for (const [eventType, agentId] of requiredPairs) {
  const start = subscriptionText.indexOf(`${eventType}:`);
  const end = start < 0 ? -1 : subscriptionText.indexOf("],", start);
  if (start < 0 || end < 0 || !subscriptionText.slice(start, end).includes(`"${agentId}"`)) {
    failures.push(`missing required subscription ${eventType} -> ${agentId}`);
  }
}

const agents = [
  "ai_apply_posting_screener", "ai_apply_answer_matcher", "ai_apply_answer_drafter",
  "ai_apply_fact_request_writer", "ai_apply_fact_reply_parser", "ai_apply_blocker_triage",
  "ai_apply_form_navigator", "ai_apply_review_checker", "ai_apply_receipt_matcher",
  "ai_apply_lab_digest", "account_recovery_link_selector",
];
for (const id of agents) {
  if (id === "ai_apply_lab_digest" || id === "account_recovery_link_selector") continue;
  const subscribed = subscriptionText.includes(`"${id}"`);
  const directlyCalled = productSource.includes(id) || productSource.includes(toRunnerName(id));
  if (!subscribed && !directlyCalled) failures.push(`${id} has neither a product caller nor an outbox subscription`);
}
if (failures.length) {
  console.error(failures.map(message => `FAIL: ${message}`).join("\n"));
  process.exit(1);
}
console.log("PASS: required W5 event pairs exist and every in-scope agent has a product caller or subscription.");

function toRunnerName(id) {
  const suffix = id.replace(/^ai_apply_/, "").replace(/(^|_)([a-z])/g, (_, __, letter) => letter.toUpperCase());
  return `runAiApply${suffix}`;
}
function walk(directory) {
  return fs.readdirSync(directory).flatMap(name => {
    const file = path.join(directory, name);
    return fs.statSync(file).isDirectory() ? walk(file) : [file];
  });
}
