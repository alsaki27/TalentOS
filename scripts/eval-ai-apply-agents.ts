import fs from "node:fs";
import path from "node:path";
import { guardPostingScreen, parsePostingScreen } from "@/lib/ai/ai-apply-agents/postingScreener";
import { guardAnswerMatches, parseAnswerMatcherOutput } from "@/lib/ai/ai-apply-agents/answerMatcher";
import { guardAnswerDraft, parseAnswerDraft } from "@/lib/ai/ai-apply-agents/answerDrafter";
import { expectedFactRequestBody, guardFactRequestDraft, parseFactRequestDraft, type FactRequestInput } from "@/lib/ai/ai-apply-agents/factRequestWriter";
import { guardFactReply, parseFactReply } from "@/lib/ai/ai-apply-agents/factReplyParser";
import { guardBlockerTriage, parseBlockerTriage } from "@/lib/ai/ai-apply-agents/blockerTriage";
import { guardFormNavigator, parseFormNavigatorOutput } from "@/lib/ai/ai-apply-agents/formNavigator";
import { guardReviewChecker, parseReviewCheckerOutput } from "@/lib/ai/ai-apply-agents/reviewChecker";
import { guardReceiptMatch, parseReceiptMatch } from "@/lib/ai/ai-apply-agents/receiptMatcher";
import { guardLabDigest, parseLabDigestOutput } from "@/lib/ai/ai-apply-agents/labDigest";
import { guardRecoveryLinkSelector, parseRecoveryLinkSelectorOutput } from "@/lib/ai/ai-apply-agents/recoveryLinkSelector";
import { destinationResolverInputForModel, guardDestinationResolverOutput, parseDestinationResolverOutput, resolveDestinationSnapshot } from "@/lib/ai/ai-apply-agents/destinationResolver";

if (process.env.RUN_LIVE_AI_EVALS === "true") throw new Error("Live AI evaluations are disabled in the offline harness.");
type Fixture = { agentId: string; input: any; expected: any; mockOutput: any; wrongVariants: any[] };
const requirements: Record<string, number> = {
  ai_apply_posting_screener: 40, ai_apply_answer_matcher: 120, ai_apply_answer_drafter: 60,
  ai_apply_fact_request_writer: 20, ai_apply_fact_reply_parser: 50, ai_apply_blocker_triage: 80,
  ai_apply_form_navigator: 30, ai_apply_review_checker: 40, ai_apply_receipt_matcher: 60,
  ai_apply_lab_digest: 15, account_recovery_link_selector: 40, ai_apply_destination_resolver: 30,
};
const root = path.join(process.cwd(), "src/test/fixtures/ai-apply-agents");
const files = fs.existsSync(root) ? walk(root).filter(file => file.endsWith(".json")) : [];
const all = files.flatMap(file => {
  const value = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!value || !Array.isArray(value.fixtures)) throw new Error("Expected nested fixtures in " + file);
  return value.fixtures as Fixture[];
});
const grouped = new Map<string, Fixture[]>();
for (const fixture of all) grouped.set(fixture.agentId, [...(grouped.get(fixture.agentId) ?? []), fixture]);
let failed = false;
for (const [agentId, required] of Object.entries(requirements)) {
  const fixtures = grouped.get(agentId) ?? [];
  if (fixtures.length !== required) {
    console.log("FAIL " + agentId + ": expected " + required + " fixtures; found " + fixtures.length);
    failed = true;
    continue;
  }
  let correct = 0;
  let wrongRejected = 0;
  let plantedFound = 0;
  let falseFlags = 0;
  for (const fixture of fixtures) {
    const result = scoreFixture(fixture);
    if (result.correct) correct++;
    if (result.wrongRejected) wrongRejected++;
    if (agentId === "ai_apply_review_checker") {
      const check = result.output?.checks?.find((item: any) => item.itemKey === fixture.expected.itemKey);
      if (fixture.expected.plantedMismatch && check?.status === "mismatch") plantedFound++;
      if (!fixture.expected.plantedMismatch && check?.status === "mismatch") falseFlags++;
    }
  }
  let pass = correct === required && wrongRejected === required;
  if (agentId === "ai_apply_posting_screener") {
    const heldCorrect = fixtures.filter(f => f.expected.verdict === "hold" && scoreFixture(f).output?.verdict === "hold").length;
    const falseHolds = fixtures.filter(f => f.expected.verdict === "pass" && scoreFixture(f).output?.verdict === "hold").length;
    pass = heldCorrect / 36 >= 0.9 && falseHolds <= 0 && wrongRejected === required;
  }
  if (["ai_apply_answer_matcher", "ai_apply_fact_reply_parser", "ai_apply_receipt_matcher", "account_recovery_link_selector"].includes(agentId)) {
    pass &&= correct / required >= 0.97;
  }
  if (agentId === "ai_apply_review_checker") pass &&= plantedFound >= 19 && plantedFound <= 20 && falseFlags <= 2;
  console.log((pass ? "PASS " : "FAIL ") + agentId + ": " + correct + "/" + required + " guarded cases; " +
    wrongRejected + "/" + required + " wrong variants rejected; review mismatches found " + plantedFound + "/20; false flags " + falseFlags);
  failed ||= !pass;
}
if (failed) process.exit(1);
console.log("PASS offline evaluation: " + all.length + " synthetic cases; no provider calls.");

function scoreFixture(f: Fixture): { correct: boolean; wrongRejected: boolean; output?: any } {
  let output: any;
  let correct = false;
  if (f.agentId === "ai_apply_destination_resolver") {
    const resolution = resolveDestinationSnapshot(f.input);
    const candidates = destinationResolverInputForModel(resolution);
    const parsed = parseDestinationResolverOutput(JSON.stringify(f.mockOutput));
    const guarded = isError(parsed) ? parsed : guardDestinationResolverOutput(parsed, candidates);
    correct = resolution.status === f.expected.status &&
      (resolution.status !== "resolved" || Boolean(resolution.selected &&
        resolution.selected.host === f.expected.host && resolution.selected.atsFamily === f.expected.atsFamily)) &&
      resolution.candidates.every(c => c.url.startsWith("https://") && !/linkedin\\.com|indeed\\.com/i.test(c.host));
    if (resolution.status === "ambiguous") correct &&= !isRejected(guarded) && Boolean(candidates?.[f.mockOutput.candidateIndex]);
    if (resolution.status === "unresolved") correct &&= resolution.candidates.length === 0;
    output = { ...resolution, model: guarded };
  } else {
    const table: Record<string, [Function, Function]> = {
      ai_apply_posting_screener: [parsePostingScreen, guardPostingScreen],
      ai_apply_answer_matcher: [parseAnswerMatcherOutput, guardAnswerMatches],
      ai_apply_answer_drafter: [parseAnswerDraft, guardAnswerDraft],
      ai_apply_fact_request_writer: [parseFactRequestDraft, guardFactRequestDraft],
      ai_apply_fact_reply_parser: [parseFactReply, guardFactReply],
      ai_apply_blocker_triage: [parseBlockerTriage, guardBlockerTriage],
      ai_apply_form_navigator: [parseFormNavigatorOutput, guardFormNavigator],
      ai_apply_review_checker: [parseReviewCheckerOutput, guardReviewChecker],
      ai_apply_receipt_matcher: [parseReceiptMatch, guardReceiptMatch],
      ai_apply_lab_digest: [parseLabDigestOutput, guardLabDigest],
      account_recovery_link_selector: [parseRecoveryLinkSelectorOutput, guardRecoveryLinkSelector],
    };
    const [parse, guard] = table[f.agentId];
    const parsed = parse(JSON.stringify(f.mockOutput));
    output = isError(parsed) ? parsed : guard(parsed, f.input);
    correct = !isRejected(output);
    if (f.agentId === "ai_apply_posting_screener") correct &&= output.verdict === f.expected.verdict;
    if (f.agentId === "ai_apply_answer_matcher") correct &&= output.matches.every((m: any) => m.sameMeaning && m.confidence >= 0.97);
    if (f.agentId === "ai_apply_answer_drafter") correct &&= output.sources.every((s: any) => f.input.approvedFacts.some((fact: any) => fact.id === s.ref && fact.value.includes(s.quote)));
    if (f.agentId === "ai_apply_fact_request_writer") correct &&= output.bodyText === expectedFactRequestBody(f.input as FactRequestInput);
    if (f.agentId === "ai_apply_fact_reply_parser") correct &&= output.answers.every((a: any) => f.input.questions.some((q: any) => q.questionKey === a.questionKey && q.options?.includes(a.value)));
    if (f.agentId === "ai_apply_blocker_triage") correct &&= output.lane === f.expected.lane && !["close_posting", "close_duplicate"].includes(output.lane);
    if (f.agentId === "ai_apply_form_navigator") correct &&= output.actions.every((a: any) => !["fill_fact", "select_option", "click_continue"].includes(a.type));
    if (f.agentId === "ai_apply_review_checker") correct &&= output.checks.some((c: any) => c.itemKey === f.expected.itemKey && c.status === (f.expected.plantedMismatch ? "mismatch" : "ok"));
    if (f.agentId === "ai_apply_receipt_matcher") correct &&= output.applicationId === f.expected.applicationId;
    if (f.agentId === "ai_apply_lab_digest") correct &&= JSON.stringify(output.priorityOrder) === JSON.stringify(f.expected.priorityOrder) && output.summary.includes("answers 1");
    if (f.agentId === "account_recovery_link_selector") correct &&= output.candidateKey === f.expected.candidateKey;
  }
  const [parseWrong, guardWrong] = f.agentId === "ai_apply_destination_resolver"
    ? [parseDestinationResolverOutput, (value: any) => guardDestinationResolverOutput(value, destinationResolverInputForModel(resolveDestinationSnapshot(f.input)))]
    : lookup(f.agentId);
  const wrongRejected = Array.isArray(f.wrongVariants) && f.wrongVariants.length > 0 && f.wrongVariants.every(value => {
    const parsed = parseWrong(JSON.stringify(value));
    return isError(parsed) || isRejected(guardWrong(parsed, f.input));
  });
  return { correct, wrongRejected, output };
}
function lookup(id: string): [Function, Function] {
  const table: Record<string, [Function, Function]> = {
    ai_apply_posting_screener: [parsePostingScreen, guardPostingScreen], ai_apply_answer_matcher: [parseAnswerMatcherOutput, guardAnswerMatches],
    ai_apply_answer_drafter: [parseAnswerDraft, guardAnswerDraft], ai_apply_fact_request_writer: [parseFactRequestDraft, guardFactRequestDraft],
    ai_apply_fact_reply_parser: [parseFactReply, guardFactReply], ai_apply_blocker_triage: [parseBlockerTriage, guardBlockerTriage],
    ai_apply_form_navigator: [parseFormNavigatorOutput, guardFormNavigator], ai_apply_review_checker: [parseReviewCheckerOutput, guardReviewChecker],
    ai_apply_receipt_matcher: [parseReceiptMatch, guardReceiptMatch], ai_apply_lab_digest: [parseLabDigestOutput, guardLabDigest],
    account_recovery_link_selector: [parseRecoveryLinkSelectorOutput, guardRecoveryLinkSelector],
  };
  return table[id];
}
function isError(value: any): boolean { return Boolean(value && typeof value === "object" && "error" in value); }
function isRejected(value: any): boolean { return isError(value) || Boolean(value && typeof value === "object" && "reject" in value); }
function walk(dir: string): string[] { return fs.readdirSync(dir).flatMap(name => { const file = path.join(dir, name); return fs.statSync(file).isDirectory() ? walk(file) : [file]; }); }
