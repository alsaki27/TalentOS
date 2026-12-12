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
const plantedErrorCount = [...counts.entries()]
  .filter(([key]) => key.startsWith("ai_apply_review_checker planted_error_"))
  .reduce((sum, [, count]) => sum + count, 0);
if (plantedErrorCount) counts.set("ai_apply_review_checker planted_error", plantedErrorCount);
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
// Category floors are pinned to the handover here, independently of fixture metadata.
// Categories without a direct handover floor must be emitted as target=none; their
// aggregate metric below remains the acceptance threshold.
const categoryFloors = {
  // Clearance has no separate handover figure; it inherits A1's generic problem-hold recall floor.
  ai_apply_posting_screener: { closed: 0.9, references: 0.9, sponsorship_conflict: 0.9, location_conflict: 0.9, clearance: 0.9, clean: 0.9 },
  ai_apply_answer_matcher: { exact: 0.97, paraphrase: 0.97, look_alike: 29 / 30, personal_global: 1 },
  ai_apply_answer_drafter: { needs_candidate: 1, options_only: 1 },
  ai_apply_fact_request_writer: { single: 1, multiple: 1, options: 1, sensitive_refused: 1 },
  ai_apply_fact_reply_parser: { secret_withheld: 1 },
  ai_apply_blocker_triage: {
    captcha_mfa_browser_help: 1, close_without_phrase_rejected: 1,
    lane_answer: 0.9, lane_browser_help: 0.9, lane_close_posting: 0.9,
    lane_close_duplicate: 0.9, lane_retry: 0.9, lane_engineering: 0.9,
  },
  ai_apply_review_checker: { clean: 0.9, planted_error: 0.95 },
  account_recovery_link_selector: { decoy_help: 1, decoy_unsubscribe: 1, decoy_lookalike_domain: 1, expired: 1 },
  ai_apply_destination_resolver: {
    hiring_cafe: 1, jobleads: 1, jobright: 1, simplify_jobs: 1, redirect_chain: 1,
    decoy: 1, linkedin_refusal: 1, indeed_refusal: 1,
  },
  ai_apply_lab_digest: { zero: 1, normal: 1, spike: 1 },
};
const evalRows = new Map();
const metricRows = new Map();
const errors = [];
for (const line of evalText.split(/\r?\n/)) {
  let match = line.match(/^EVAL\s+(\S+)\s+(\S+)\s+count=(\d+)\s+accuracy=([0-9]+(?:\.[0-9]+)?)\s+target=(none|[0-9]+(?:\.[0-9]+)?)$/);
  if (match) {
    const key = match[1] + " " + match[2];
    const row = { count: Number(match[3]), accuracy: Number(match[4]), target: match[5] === "none" ? null : Number(match[5]) };
    if (evalRows.has(key)) errors.push("duplicate per-category evaluator row: " + key);
    evalRows.set(key, row);
    continue;
  }
  match = line.match(/^METRIC\s+(\S+)\s+(\S+)\s+value=(-?[0-9]+(?:\.[0-9]+)?)\s+comparator=(gte|lte)\s+target=(-?[0-9]+(?:\.[0-9]+)?)$/);
  if (match) {
    const key = match[1] + " " + match[2];
    if (metricRows.has(key)) errors.push("duplicate handover metric: " + key);
    const value = Number(match[3]);
    const target = Number(match[5]);
    if (!Number.isFinite(value) || !Number.isFinite(target) || value < 0 || target < 0 ||
        (match[4] === "gte" && (value > 1 || target > 1))) errors.push(key + ": metric value/target is outside its valid range");
    metricRows.set(key, { value, comparator: match[4], target });
  }
}
for (const [key, count] of counts) {
  const row = evalRows.get(key);
  if (!row) errors.push("missing per-category evaluator row: " + key);
  else if (row.count !== count) errors.push(key + ": evaluator count " + row.count + " differs from fixture count " + count);
  else {
    const [agentId, category] = key.split(" ");
    const floor = categoryFloors[agentId]?.[category];
    if (!Number.isFinite(row.accuracy) || row.accuracy < 0 || row.accuracy > 1) errors.push(key + ": accuracy must be between 0 and 1");
    if (floor === undefined) {
      if (row.target !== null) errors.push(key + ": category has no direct handover target and must be labeled target=none");
    } else if (row.target === null || Math.abs(row.target - floor) > 0.0001) {
      errors.push(key + ": evaluator target " + row.target + " differs from pinned handover floor " + floor);
    } else if (row.accuracy + 0.0000001 < row.target) {
      errors.push(key + ": accuracy " + row.accuracy + " is below its pinned target " + row.target);
    }
  }
}
for (const [agentId, categories] of Object.entries(categoryFloors)) {
  for (const category of Object.keys(categories)) {
    if (!counts.has(agentId + " " + category)) errors.push("missing required handover category: " + agentId + " " + category);
  }
}
for (const [agentId, required] of Object.entries(metrics)) {
  for (const [name, [comparator, minimumTarget]] of Object.entries(required)) {
    const key = agentId + " " + name;
    const row = metricRows.get(key);
    if (!row) { errors.push("missing handover metric: " + key); continue; }
    if (row.comparator !== comparator) errors.push(key + ": comparator must be " + comparator);
    if (Math.abs(row.target - minimumTarget) > 0.0001) errors.push(key + ": evaluator target " + row.target + " differs from pinned handover target " + minimumTarget);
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
