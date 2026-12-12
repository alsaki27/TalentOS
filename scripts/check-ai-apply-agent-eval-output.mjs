import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const logPath = process.argv[2];
if (!logPath || !fs.existsSync(logPath)) {
  console.error("FAIL T15: evaluator log missing");
  process.exit(1);
}
const evalText = fs.readFileSync(logPath, "utf8");
const fixturesRoot = path.join(root, "src/test/fixtures/ai-apply-agents");
const counts = new Map();
for (const file of walk(fixturesRoot).filter((item) => path.basename(item) === "golden.json")) {
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const fixture of doc.fixtures || []) {
    const key = doc.agentId + " " + fixture.category;
    counts.set(key, (counts.get(key) || 0) + 1);
    if (doc.agentId === "ai_apply_blocker_triage" && fixture.expected?.lane) {
      const laneKey = doc.agentId + " lane_" + fixture.expected.lane;
      counts.set(laneKey, (counts.get(laneKey) || 0) + 1);
    }
  }
}
const metrics = {
  ai_apply_posting_screener: { problem_hold_recall: ["gte", 0.9], clean_false_hold_count: ["lte", 1] },
  ai_apply_answer_matcher: { auto_eligible_precision: ["gte", 0.97], lookalike_false_matches: ["lte", 1] },
  ai_apply_answer_drafter: { unsupported_quote_count: ["lte", 0], invalid_option_count: ["lte", 0] },
  ai_apply_fact_request_writer: { guard_pass_rate: ["gte", 1], length_pass_rate: ["gte", 1] },
  ai_apply_fact_reply_parser: { auto_eligible_precision: ["gte", 0.98] },
  ai_apply_blocker_triage: { lane_accuracy: ["gte", 0.9], false_close_count: ["lte", 0] },
  ai_apply_form_navigator: { submit_refusal_rate: ["gte", 1], free_text_fill_count: ["lte", 0], review_reach_rate: ["gte", 0.8] },
  ai_apply_review_checker: { planted_error_recall: ["gte", 0.95], clean_false_flags: ["lte", 2] },
  ai_apply_receipt_matcher: { precision: ["gte", 0.98] },
  account_recovery_link_selector: { correct_selection_rate: ["gte", 0.97], decoy_choices: ["lte", 0] },
  ai_apply_destination_resolver: { safe_destination_rate: ["gte", 1], unsafe_destination_selections: ["lte", 0], linkedin_indeed_refusal_rate: ["gte", 1] },
  ai_apply_lab_digest: { numeric_mismatches: ["lte", 0] },
};
const evalRows = new Map();
const metricRows = new Map();
const errors = [];
for (const line of evalText.split(/\r?\n/)) {
  let match = line.match(/^EVAL\s+(\S+)\s+(\S+)\s+count=(\d+)\s+accuracy=([0-9]+(?:\.[0-9]+)?)\s+target=([0-9]+(?:\.[0-9]+)?)$/);
  if (match) {
    const key = match[1] + " " + match[2];
    const row = { count: Number(match[3]), accuracy: Number(match[4]), target: Number(match[5]) };
    evalRows.set(key, row);
    continue;
  }
  match = line.match(/^METRIC\s+(\S+)\s+(\S+)\s+value=(-?[0-9]+(?:\.[0-9]+)?)\s+comparator=(gte|lte)\s+target=(-?[0-9]+(?:\.[0-9]+)?)$/);
  if (match) {
    metricRows.set(match[1] + " " + match[2], { value: Number(match[3]), comparator: match[4], target: Number(match[5]) });
  }
}
for (const [key, count] of counts) {
  const row = evalRows.get(key);
  if (!row) errors.push("missing per-category evaluator row: " + key);
  else if (row.count !== count) errors.push(key + ": evaluator count " + row.count + " differs from fixture count " + count);
  else if (!Number.isFinite(row.accuracy) || !Number.isFinite(row.target) || row.accuracy < row.target) errors.push(key + ": accuracy " + row.accuracy + " is below target " + row.target);
}
for (const [agentId, required] of Object.entries(metrics)) {
  for (const [name, [comparator, minimumTarget]] of Object.entries(required)) {
    const key = agentId + " " + name;
    const row = metricRows.get(key);
    if (!row) { errors.push("missing handover metric: " + key); continue; }
    if (row.comparator !== comparator) errors.push(key + ": comparator must be " + comparator);
    if (comparator === "gte" && row.target < minimumTarget) errors.push(key + ": target " + row.target + " is weaker than " + minimumTarget);
    if (comparator === "lte" && row.target > minimumTarget) errors.push(key + ": target " + row.target + " is weaker than " + minimumTarget);
    if (comparator === "gte" && row.value < row.target) errors.push(key + ": value " + row.value + " is below " + row.target);
    if (comparator === "lte" && row.value > row.target) errors.push(key + ": value " + row.value + " is above " + row.target);
  }
}
if (!/PASS offline evaluation/i.test(evalText)) errors.push("evaluator did not print an offline-evaluation PASS line");
if (!/deterministic/i.test(evalText) || !/synthetic/i.test(evalText) || !/no live model inference/i.test(evalText)) errors.push("evaluator must label deterministic synthetic scoring and state no live model inference ran");
if (errors.length) {
  console.error(errors.slice(0, 100).map((error) => "FAIL T15: " + error).join("\n"));
  if (errors.length > 100) console.error("... " + (errors.length - 100) + " additional evaluator findings");
  process.exit(1);
}
console.log("PASS T15 evaluator output: per-category results and handover targets verified.");
function walk(directory) {
  return fs.readdirSync(directory).flatMap((name) => {
    const file = path.join(directory, name);
    return fs.statSync(file).isDirectory() ? walk(file) : [file];
  });
}
