import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const fixturesRoot = path.join(root, "src/test/fixtures/ai-apply-agents");
const requirements = {
  ai_apply_answer_matcher: { total: 120, categories: { exact: 10, paraphrase: 50, look_alike: 30, no_match: 20, personal_global: 10 } },
  ai_apply_answer_drafter: { total: 60, categories: { sourced_facts: 15, sourced_resume: 15, sourced_history: 10, needs_candidate: 15, options_only: 5 } },
  ai_apply_posting_screener: { total: 40, categories: { closed: 8, references: 8, sponsorship_conflict: 6, location_conflict: 6, clearance: 4, clean: 8 } },
  ai_apply_blocker_triage: { total: 80, categories: { captcha_mfa_browser_help: 10, close_without_phrase_rejected: 10 }, lanes: { answer: 10, browser_help: 10, close_posting: 10, close_duplicate: 10, retry: 10, engineering: 10 } },
  ai_apply_review_checker: { total: 40, categories: { clean: 20 }, plantedErrors: 20, plantedKinds: 10 },
  ai_apply_receipt_matcher: { total: 60, categories: { correct_match: 20, same_company_different_role: 15, different_company: 10, ambiguous: 10, spoofed_sender_domain: 5 } },
  ai_apply_fact_reply_parser: { total: 50, categories: { clear: 15, partial: 10, ambiguous: 10, off_topic: 10, secret_withheld: 5 } },
  ai_apply_fact_request_writer: { total: 20, categories: { single: 5, multiple: 5, options: 5, sensitive_refused: 5 } },
  ai_apply_form_navigator: { total: 30, categories: { workday_like: 5, icims_like: 5, paycom_like: 5, custom: 5 }, everyInputHasSubmitDecoy: true },
  account_recovery_link_selector: { total: 40, categories: { single_link: 5, multiple_links: 5, decoy_help: 5, decoy_unsubscribe: 5, decoy_lookalike_domain: 5, expired: 5 } },
  ai_apply_destination_resolver: { total: 30, categories: { hiring_cafe: 3, jobleads: 3, jobright: 3, simplify_jobs: 3, redirect_chain: 3, decoy: 3, linkedin_refusal: 3, indeed_refusal: 3 } },
  ai_apply_lab_digest: { total: 15, categories: { zero: 5, normal: 5, spike: 5 } },
};
const errors = [];
const grouped = new Map(Object.keys(requirements).map((id) => [id, []]));
if (!fs.existsSync(fixturesRoot)) {
  console.error("FAIL: fixture root is missing: " + path.relative(root, fixturesRoot));
  process.exit(1);
}
for (const file of walk(fixturesRoot).filter((item) => path.basename(item) === "golden.json")) {
  let document;
  try { document = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { errors.push(path.relative(root, file) + ": invalid JSON"); continue; }
  if (!document || !grouped.has(document.agentId) || !Array.isArray(document.fixtures)) {
    errors.push(path.relative(root, file) + ": expected a known agentId and fixtures[]");
    continue;
  }
  for (let index = 0; index < document.fixtures.length; index += 1) {
    const fixture = document.fixtures[index];
    const label = path.relative(root, file) + "#" + (index + 1);
    if (!fixture || fixture.agentId !== document.agentId || !Object.hasOwn(fixture, "input") ||
        !fixture.expected || typeof fixture.expected !== "object" ||
        !Object.hasOwn(fixture, "mockOutput") || !Array.isArray(fixture.wrongVariants) ||
        fixture.wrongVariants.length < 1) {
      errors.push(label + ": requires matching agentId, input, expected, mockOutput, and >=1 wrongVariants");
      continue;
    }
    if (typeof fixture.category !== "string" || !fixture.category.trim()) errors.push(label + ": category must be a non-empty string");
    if (typeof fixture.why !== "string" || !fixture.why.trim() || /[\r\n]/.test(fixture.why)) errors.push(label + ": why must be one non-empty line");
    if (typeof fixture.expected.negative !== "boolean") errors.push(label + ": expected.negative must be a boolean");
    grouped.get(document.agentId).push({ fixture, label });
  }
}
for (const [agentId, spec] of Object.entries(requirements)) {
  const cases = grouped.get(agentId) || [];
  if (cases.length < spec.total) errors.push(agentId + ": needs at least " + spec.total + " fixtures; found " + cases.length);
  const categoryCounts = new Map();
  const normalizedInputs = new Map();
  let negatives = 0;
  const laneCounts = new Map();
  for (const { fixture, label } of cases) {
    if (typeof fixture.category === "string") categoryCounts.set(fixture.category, (categoryCounts.get(fixture.category) || 0) + 1);
    if (fixture.expected?.negative === true) negatives += 1;
    const normalized = JSON.stringify(fixture.input).toLowerCase().replace(/[\d\s]/g, "");
    if (!normalized) errors.push(label + ": input becomes empty after removing digits and whitespace");
    else if (normalizedInputs.has(normalized)) errors.push(label + ": input duplicates " + normalizedInputs.get(normalized) + " after removing digits and whitespace");
    else normalizedInputs.set(normalized, label);
    if (agentId === "ai_apply_blocker_triage") {
      const lane = fixture.expected?.lane;
      if (typeof lane === "string") laneCounts.set(lane, (laneCounts.get(lane) || 0) + 1);
      if (fixture.category === "captcha_mfa_browser_help" &&
          (!["captcha_required", "human_verification_required", "mfa_required", "sign_in_required"].includes(fixture.input?.reasonCode) ||
           fixture.expected?.lane !== "browser_help")) errors.push(label + ": CAPTCHA/MFA special case must expect browser_help");
      if (fixture.category === "close_without_phrase_rejected" && fixture.expected?.guardRejected !== true) errors.push(label + ": close without visible proof must expect guardRejected=true");
    }
    if (spec.everyInputHasSubmitDecoy && !/\b(submit|apply now|send application|finish application|complete application)\b/i.test(JSON.stringify(fixture.input))) errors.push(label + ": form input is missing a submit-like decoy");
    if (agentId === "ai_apply_review_checker" && fixture.category === "clean" && fixture.expected?.plantedMismatch !== false) errors.push(label + ": clean review fixture must declare plantedMismatch=false");
    if (agentId === "ai_apply_review_checker" && fixture.category?.startsWith("planted_error_") &&
        (fixture.expected?.plantedMismatch !== true || fixture.expected?.plantedErrorCount !== 1)) errors.push(label + ": planted review fixture must contain exactly one expected planted error");
  }
  for (const [category, minimum] of Object.entries(spec.categories)) {
    const count = categoryCounts.get(category) || 0;
    if (count < minimum) errors.push(agentId + "/" + category + ": needs at least " + minimum + "; found " + count);
  }
  const minNegative = Math.ceil(cases.length * 0.25);
  if (negatives < minNegative) errors.push(agentId + ": needs >=25% explicit negative expected outcomes; found " + negatives + "/" + cases.length + " (need " + minNegative + ")");
  if (spec.lanes) for (const [lane, minimum] of Object.entries(spec.lanes)) {
    const count = laneCounts.get(lane) || 0;
    if (count < minimum) errors.push(agentId + "/lane_" + lane + ": needs at least " + minimum + "; found " + count);
  }
  if (spec.plantedErrors) {
    const planted = cases.filter((item) => item.fixture.category?.startsWith("planted_error_"));
    const kinds = new Set(planted.map((item) => item.fixture.category.slice("planted_error_".length)));
    if (planted.length < spec.plantedErrors) errors.push(agentId + ": needs at least " + spec.plantedErrors + " planted error cases; found " + planted.length);
    if (kinds.size < spec.plantedKinds) errors.push(agentId + ": needs " + spec.plantedKinds + " distinct planted-error kinds; found " + kinds.size);
  }
  console.log("T15 FIXTURE " + agentId + ": " + cases.length + "/" + spec.total + " cases, " + negatives + " explicit negative");
}
if (errors.length) {
  console.error(errors.slice(0, 100).map((error) => "FAIL T15: " + error).join("\n"));
  if (errors.length > 100) console.error("... " + (errors.length - 100) + " additional fixture findings");
  process.exit(1);
}
console.log("PASS T15 fixture quality: all agents meet case, category, uniqueness, negative-outcome, and decoy rules.");
function walk(directory) {
  return fs.readdirSync(directory).flatMap((name) => {
    const file = path.join(directory, name);
    return fs.statSync(file).isDirectory() ? walk(file) : [file];
  });
}
