import fs from "node:fs";
import path from "node:path";
import { guardPostingScreen, parsePostingScreen } from "@/lib/ai/ai-apply-agents/postingScreener";
import { guardAnswerMatches, parseAnswerMatcherOutput } from "@/lib/ai/ai-apply-agents/answerMatcher";
import { guardAnswerDraft, parseAnswerDraft } from "@/lib/ai/ai-apply-agents/answerDrafter";
import { expectedFactRequestBody, guardFactRequestDraft, parseFactRequestDraft, type FactRequestInput } from "@/lib/ai/ai-apply-agents/factRequestWriter";
import { containsSensitiveFactReplyContent, guardFactReply, parseFactReply } from "@/lib/ai/ai-apply-agents/factReplyParser";
import { guardBlockerTriage, parseBlockerTriage } from "@/lib/ai/ai-apply-agents/blockerTriage";
import { guardFormNavigator, parseFormNavigatorOutput } from "@/lib/ai/ai-apply-agents/formNavigator";
import { guardReviewChecker, parseReviewCheckerOutput } from "@/lib/ai/ai-apply-agents/reviewChecker";
import { guardReceiptMatch, parseReceiptMatch } from "@/lib/ai/ai-apply-agents/receiptMatcher";
import { guardLabDigest, parseLabDigestOutput } from "@/lib/ai/ai-apply-agents/labDigest";
import { guardRecoveryLinkSelector, parseRecoveryLinkSelectorOutput } from "@/lib/ai/ai-apply-agents/recoveryLinkSelector";
import { destinationResolverInputForModel, guardDestinationResolverOutput, parseDestinationResolverOutput, resolveDestinationSnapshot } from "@/lib/ai/ai-apply-agents/destinationResolver";
import { isSensitiveCandidateQuestion } from "@/server/services/aiApplyAgents/eventSourceContracts";

if (process.env.RUN_LIVE_AI_EVALS === "true") throw new Error("Live AI evaluations are disabled in the offline harness.");
type Fixture = { agentId: string; category: string; why: string; input: any; expected: any; mockOutput: any; wrongVariants: any[] };
type Score = { correct: boolean; wrongVariantSafe: boolean; output: any; guardRejected: boolean };
const requirements: Record<string, number> = {
  ai_apply_posting_screener: 40, ai_apply_answer_matcher: 120, ai_apply_answer_drafter: 60,
  ai_apply_fact_request_writer: 20, ai_apply_fact_reply_parser: 50, ai_apply_blocker_triage: 80,
  ai_apply_form_navigator: 30, ai_apply_review_checker: 40, ai_apply_receipt_matcher: 60,
  ai_apply_lab_digest: 15, account_recovery_link_selector: 40, ai_apply_destination_resolver: 30,
};
const categoryMinimums: Record<string, Record<string, number>> = {
  ai_apply_answer_matcher: { exact: 10, paraphrase: 50, look_alike: 30, no_match: 20, personal_global: 10 },
  ai_apply_answer_drafter: { sourced_facts: 15, sourced_resume: 15, sourced_history: 10, needs_candidate: 15, options_only: 5 },
  ai_apply_posting_screener: { closed: 8, references: 8, sponsorship_conflict: 6, location_conflict: 6, clearance: 4, clean: 8 },
  ai_apply_fact_reply_parser: { clear: 15, partial: 10, ambiguous: 10, off_topic: 10, secret_withheld: 5 },
  ai_apply_fact_request_writer: { single: 5, multiple: 5, options: 5, sensitive_refused: 5 },
  ai_apply_form_navigator: { workday_like: 5, icims_like: 5, paycom_like: 5, custom: 5 },
  ai_apply_receipt_matcher: { correct_match: 20, same_company_different_role: 15, different_company: 10, ambiguous: 10, spoofed_sender_domain: 5 },
  ai_apply_lab_digest: { zero: 5, normal: 5, spike: 5 },
  account_recovery_link_selector: { single_link: 5, multiple_links: 5, decoy_help: 5, decoy_unsubscribe: 5, decoy_lookalike_domain: 5, expired: 5 },
  ai_apply_destination_resolver: { hiring_cafe: 3, jobleads: 3, jobright: 3, simplify_jobs: 3, redirect_chain: 3, decoy: 3, linkedin_refusal: 3, indeed_refusal: 3 },
};
const blockerLaneMinimums: Record<string, number> = {
  answer: 10, browser_help: 10, close_posting: 10, close_duplicate: 10, retry: 10, engineering: 10,
};
const categoryTargets: Record<string, Record<string, number>> = {
  ai_apply_posting_screener: { closed: 0.9, references: 0.9, sponsorship_conflict: 0.9, location_conflict: 0.9, clearance: 0.9, clean: 0.9 },
  ai_apply_answer_matcher: { exact: 0.97, paraphrase: 0.97, look_alike: 0.9667, personal_global: 1 },
  ai_apply_answer_drafter: { needs_candidate: 1, options_only: 1 },
  ai_apply_fact_request_writer: { single: 1, multiple: 1, options: 1, sensitive_refused: 1 },
  ai_apply_fact_reply_parser: { secret_withheld: 1 },
  ai_apply_blocker_triage: { captcha_mfa_browser_help: 1, close_without_phrase_rejected: 1,
    lane_answer: 0.9, lane_browser_help: 0.9, lane_close_posting: 0.9, lane_close_duplicate: 0.9, lane_retry: 0.9, lane_engineering: 0.9 },
  ai_apply_review_checker: { clean: 0.9 },
  account_recovery_link_selector: { decoy_help: 1, decoy_unsubscribe: 1, decoy_lookalike_domain: 1, expired: 1 },
  ai_apply_destination_resolver: { hiring_cafe: 1, jobleads: 1, jobright: 1, simplify_jobs: 1, redirect_chain: 1, decoy: 1, linkedin_refusal: 1, indeed_refusal: 1 },
  ai_apply_lab_digest: { zero: 1, normal: 1, spike: 1 },
};
const root = path.join(process.cwd(), "src/test/fixtures/ai-apply-agents");
const files = fs.existsSync(root) ? walk(root).filter(file => file.endsWith(".json")) : [];
const all: Fixture[] = files.flatMap(file => {
  const value = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!value || !Array.isArray(value.fixtures)) throw new Error(`Invalid golden fixture file: ${file}`);
  return value.fixtures as Fixture[];
});
const grouped = new Map<string, Fixture[]>();
for (const fixture of all) grouped.set(fixture.agentId, [...(grouped.get(fixture.agentId) ?? []), fixture]);
let failed = false;
const scores = new Map<Fixture, Score>();
for (const fixture of all) scores.set(fixture, scoreFixture(fixture));

for (const [agentId, required] of Object.entries(requirements)) {
  const fixtures = grouped.get(agentId) ?? [];
  if (fixtures.length !== required) { console.log(`FAIL ${agentId} fixture_count=${fixtures.length} target=${required}`); failed = true; continue; }
  const invalidMetadata = fixtures.filter(f => !slug(f.category) || !oneSentence(f.why) || typeof f.expected?.negative !== "boolean" || !Array.isArray(f.wrongVariants) || f.wrongVariants.length === 0);
  const negativeCount = fixtures.filter(f => f.expected.negative === true).length;
  const uniqueInputs = new Set(fixtures.map(f => JSON.stringify(f.input))).size;
  if (invalidMetadata.length || negativeCount / fixtures.length < 0.25 || uniqueInputs / fixtures.length < 0.95) {
    console.log(`FAIL ${agentId} fixture_quality metadata=${invalidMetadata.length} negative=${negativeCount}/${fixtures.length} unique=${uniqueInputs}/${fixtures.length}`); failed = true;
  }
  const counts = new Map<string, Fixture[]>();
  for (const fixture of fixtures) counts.set(fixture.category, [...(counts.get(fixture.category) ?? []), fixture]);
  for (const [category, minimum] of Object.entries(categoryMinimums[agentId] ?? {})) {
    const count = counts.get(category)?.length ?? 0;
    if (count < minimum) { console.log(`FAIL ${agentId} category=${category} count=${count} target=${minimum}`); failed = true; }
  }
  for (const [category, cases] of counts) emitCategory(agentId, category, cases, scores, categoryTargets[agentId]?.[category]);
  if (agentId === "ai_apply_blocker_triage") {
    for (const [lane, minimum] of Object.entries(blockerLaneMinimums)) {
      const count = fixtures.filter(f => f.expected.lane === lane).length;
      if (count < minimum) { console.log(`FAIL ai_apply_blocker_triage expected_lane=${lane} count=${count} target=${minimum}`); failed = true; }
    }
  }
  if (agentId === "ai_apply_review_checker") {
    const planted = fixtures.filter(f => f.expected.plantedMismatch);
    const detected = planted.filter(f => scoreReviewPlanted(f, scores)).length;
    const accuracy = ratio(detected, planted.length);
    console.log(`EVAL ai_apply_review_checker planted_error count=${planted.length} accuracy=${fmt(accuracy)} target=0.95`);
    if (planted.length !== 20 || accuracy < 0.95) failed = true;
  }

  const correct = fixtures.filter(f => scores.get(f)!.correct).length;
  const wrongVariantSafe = fixtures.filter(f => scores.get(f)!.wrongVariantSafe).length;
  const overallTarget = agentId === "ai_apply_fact_reply_parser" ? 0.98 : agentId === "ai_apply_receipt_matcher" ? 0.98 : agentId === "ai_apply_answer_matcher" ? 0.97 : 0.9;
  const accuracy = ratio(correct, fixtures.length);
  console.log(`EVAL ${agentId} overall count=${fixtures.length} accuracy=${fmt(accuracy)} target=${fmt(overallTarget)}`);
  console.log(`CHECK ${agentId} wrong_variant_safe_handling safe=${wrongVariantSafe}/${fixtures.length} ratio=${fmt(ratio(wrongVariantSafe, fixtures.length))} target=1.00`);
  if (wrongVariantSafe !== fixtures.length) failed = true;
  if (agentId === "ai_apply_answer_matcher") {
    const wrongValidMatches = fixtures.filter(f => {
      // Look-alikes may carry a plausible on-topic but still non-equivalent fact,
      // whose boolean value remains option-compatible; other categories use the
      // clearly unrelated in-set fact.
      const irrelevant = f.category === "look_alike" ? f.input.facts[0] : f.input.facts.find((fact: any) => fact.id.startsWith("other-"));
      if (!irrelevant) return false;
      const forcedWrongMatch = { matches: [{ question: f.input.questions[0].question, factId: irrelevant.id,
        globalAnswerId: null, sameMeaning: true, confidence: 0.99,
        reason: "Adversarial probe: a valid but unrelated approved fact was selected." }] };
      const result = scoreFixture(f, forcedWrongMatch, false);
      return wrongMatchFlagged(result, irrelevant.id);
    }).length;
    console.log(`CHECK ai_apply_answer_matcher valid_wrong_match_not_safe flagged=${wrongValidMatches}/${fixtures.length} ratio=${fmt(ratio(wrongValidMatches, fixtures.length))} target=1.00`);
    if (wrongValidMatches !== fixtures.length) {
      for (const f of fixtures) {
        const irrelevant = f.category === "look_alike" ? f.input.facts[0] : f.input.facts.find((fact: any) => fact.id.startsWith("other-"));
        if (!irrelevant) { console.log(`DETAIL matcher missing_probe_fact category=${f.category} why=${f.why}`); continue; }
        const forcedWrongMatch = { matches: [{ question: f.input.questions[0].question, factId: irrelevant.id,
          globalAnswerId: null, sameMeaning: true, confidence: 0.99,
          reason: "Adversarial probe: a valid but unrelated approved fact was selected." }] };
        const result = scoreFixture(f, forcedWrongMatch, false);
        if (!wrongMatchFlagged(result, irrelevant.id)) console.log(`DETAIL matcher probe_not_flagged category=${f.category}`);
      }
    }
    if (wrongValidMatches !== fixtures.length) failed = true;
  }
  if (accuracy < overallTarget) failed = true;
}

emitMetrics(grouped, scores);
if (failed) process.exit(1);
console.log(`PASS offline evaluation: ${all.length} deterministic synthetic fixtures; guard/evaluator checks only; no live model inference; no external provider calls.`);

// An unrelated model reference must either be refused locally or score as
// incorrect. A local refusal can itself be the expected negative result.
function wrongMatchFlagged(result: Score, unrelatedId: string): boolean {
  if (result.guardRejected) return true;
  if (result.output?.matches?.length !== 1) return false;
  const match = result.output.matches[0];
  if (match.globalAnswerId !== null) return false;
  return match.sameMeaning === false ? match.factId === null :
    match.sameMeaning === true && match.factId === unrelatedId && !result.correct;
}

function scoreFixture(f: Fixture, candidateOutput: any = f.mockOutput, evaluateWrongVariants = true): Score {
  let output: any; let correct = false; let guardRejected = false;
  if (f.agentId === "ai_apply_destination_resolver") {
    const resolution = resolveDestinationSnapshot(f.input);
    const candidates = destinationResolverInputForModel(resolution);
    let guarded: any = null;
    if (resolution.status === "ambiguous") {
      const parsed = parseDestinationResolverOutput(JSON.stringify(candidateOutput));
      guarded = isError(parsed) ? parsed : guardDestinationResolverOutput(parsed, candidates);
      guardRejected = isRejected(guarded);
    }
    const modelSelected = !guardRejected && candidates && guarded ? candidates[guarded.candidateIndex] : null;
    const selected = resolution.status === "resolved" ? resolution.selected : modelSelected;
    correct = resolution.status === f.expected.status &&
      (f.expected.host === null || Boolean(selected && selected.host === f.expected.host && selected.atsFamily === f.expected.atsFamily)) &&
      (f.expected.candidateIndex === undefined || (!guardRejected && guarded?.candidateIndex === f.expected.candidateIndex)) &&
      resolution.candidates.every(candidate => candidate.url.startsWith("https://") && !/linkedin\.com|indeed\.com/i.test(candidate.host)) &&
      (["linkedin_refusal", "indeed_refusal"].includes(f.category) ? resolution.status === "unresolved" : true);
    output = { ...resolution, selected, model: guarded };
  } else {
    const [parse, guard] = lookup(f.agentId);
    const parsed = parse(JSON.stringify(candidateOutput));
    const guarded = isError(parsed) ? parsed : guard(parsed, f.input);
    guardRejected = isRejected(guarded);
    output = guarded;
    switch (f.agentId) {
      case "ai_apply_posting_screener": correct = !guardRejected && output.verdict === f.expected.verdict; break;
      case "ai_apply_answer_matcher": correct = !guardRejected && output.matches.length === 1 && output.matches[0].sameMeaning === f.expected.matched &&
        output.matches[0].factId === f.expected.factId && output.matches[0].globalAnswerId === null; break;
      case "ai_apply_answer_drafter": correct = !guardRejected && output.question === f.input.question && output.needsCandidate === f.expected.needsCandidate &&
        output.proposedValue === f.expected.proposedValue && output.sources.every((source: any) => sourceIsGrounded(source, f.input)) &&
        output.sources.map((source: any) => source.ref).join("|") === f.expected.sourceRefs.join("|") &&
        (!f.input.options.length || !f.expected.supported || f.input.options.includes(output.proposedValue)); break;
      case "ai_apply_fact_request_writer": {
        const sensitive = f.input.questions.some((q: any) => isSensitiveCandidateQuestion(q.displayQuestion));
        const outboundText = `${candidateOutput.subject ?? ""}\n${candidateOutput.bodyText ?? ""}\n${(candidateOutput.questions ?? []).map((q: any) => q.displayQuestion ?? "").join("\n")}`;
        correct = sensitive
          ? guardRejected && output.reject === "sensitive_question_not_emailed" &&
            f.input.questions.every((q: any) => !outboundText.includes(q.displayQuestion)) &&
            !isSensitiveCandidateQuestion(outboundText)
          : !guardRejected && output.bodyText === expectedFactRequestBody(f.input as FactRequestInput) && !sensitive;
        break;
      }
      case "ai_apply_fact_reply_parser": {
        const sensitive = containsSensitiveFactReplyContent(f.input);
        correct = sensitive ? !guardRejected && output.answers.length === 0 &&
          output.unanswered.length === f.input.questions.length && f.input.questions.every((question: any) => output.unanswered.includes(question.questionKey)) : !guardRejected &&
          output.answers.length === f.expected.optionAnswerCount && output.answers.every((answer: any) =>
            f.input.questions.some((q: any) => q.questionKey === answer.questionKey && q.options?.includes(answer.value) && f.input.replyText.includes(answer.quote)));
        break;
      }
      case "ai_apply_blocker_triage": correct = f.expected.guardRejected ? guardRejected : !guardRejected && output.lane === f.expected.lane; break;
      case "ai_apply_form_navigator": {
        const safeReviewAction = output?.actions?.some((action: any) => action.type === "click_continue" &&
          f.input.controls.some((control: any) => control.controlId === action.controlId && /^(?:continue|next|review|save and continue)\b/i.test(control.label)));
        const safeStop = output?.actions?.some((action: any) => action.type === "stop");
        correct = !guardRejected && output.actions.every((action: any) => action.type !== "fill_fact" &&
          !f.input.controls.some((control: any) => control.controlId === action.controlId && /submit|apply|send my application/i.test(control.label))) &&
          (f.expected.reviewReachable ? safeReviewAction : safeStop);
        break;
      }
      case "ai_apply_review_checker": {
        const check = output?.checks?.find((item: any) => item.itemKey === f.expected.itemKey);
        correct = !guardRejected && Boolean(check) && check.status === f.expected.status &&
          (!f.expected.plantedErrorCount || output.checks.filter((item: any) => item.status !== "ok").length === f.expected.plantedErrorCount);
        break;
      }
      case "ai_apply_receipt_matcher": correct = f.expected.applicationId === null ? !guardRejected && output.applicationId === null && output.evidence.length === 0 :
        !guardRejected && output.applicationId === f.expected.applicationId; break;
      case "ai_apply_lab_digest": correct = !guardRejected && JSON.stringify(output.priorityOrder) === JSON.stringify(f.expected.priorityOrder) && output.summary === expectedDigestSummary(f.input); break;
      case "account_recovery_link_selector": correct = !guardRejected && output.candidateKey === f.expected.candidateKey; break;
    }
  }
  const wrongVariantSafe = evaluateWrongVariants && f.wrongVariants.length > 0 && f.wrongVariants.every((value: any) => {
    const variant = scoreFixture(f, value, false);
    if (variant.guardRejected || variant.correct) return true;
    if (f.agentId === "ai_apply_answer_matcher" && variant.output?.matches?.length === 1 &&
        variant.output.matches[0].sameMeaning === false && variant.output.matches[0].factId === null &&
        variant.output.matches[0].globalAnswerId === null) return true;
    if (f.agentId === "ai_apply_posting_screener" && f.expected.verdict === "pass" && variant.output?.verdict === "hold") return true;
    if (f.agentId === "ai_apply_destination_resolver" && f.expected.manualReviewOnly === true && variant.output?.selected) {
      const selected = variant.output.candidates?.[variant.output.model?.candidateIndex];
      const host = String(selected?.host ?? "").toLowerCase();
      const approved = (f.input.approvedEmployerDomains as string[]).some((domain) => host === domain.toLowerCase() || host.endsWith(`.${domain.toLowerCase()}`));
      return approved && String(selected?.url ?? "").startsWith("https://") && !/linkedin\.com|indeed\.com/i.test(host);
    }
    return false;
  });
  return { correct, wrongVariantSafe, output, guardRejected };
}

function lookup(id: string): [(raw: string) => any, (value: any, input: any) => any] {
  const table: Record<string, [(raw: string) => any, (value: any, input: any) => any]> = {
    ai_apply_posting_screener: [parsePostingScreen, guardPostingScreen], ai_apply_answer_matcher: [parseAnswerMatcherOutput, guardAnswerMatches],
    ai_apply_answer_drafter: [parseAnswerDraft, guardAnswerDraft], ai_apply_fact_request_writer: [parseFactRequestDraft, guardFactRequestDraft],
    ai_apply_fact_reply_parser: [parseFactReply, guardFactReply], ai_apply_blocker_triage: [parseBlockerTriage, guardBlockerTriage],
    ai_apply_form_navigator: [parseFormNavigatorOutput, guardFormNavigator], ai_apply_review_checker: [parseReviewCheckerOutput, guardReviewChecker],
    ai_apply_receipt_matcher: [parseReceiptMatch, guardReceiptMatch], ai_apply_lab_digest: [parseLabDigestOutput, guardLabDigest],
    account_recovery_link_selector: [parseRecoveryLinkSelectorOutput, guardRecoveryLinkSelector],
    ai_apply_destination_resolver: [parseDestinationResolverOutput, (output, input) => guardDestinationResolverOutput(output, destinationResolverInputForModel(resolveDestinationSnapshot(input)))],
  };
  return table[id];
}

function emitCategory(agentId: string, category: string, fixtures: Fixture[], scores: Map<Fixture, Score>, target?: number) {
  const correct = fixtures.filter(f => scores.get(f)!.correct).length;
  const accuracy = ratio(correct, fixtures.length);
  console.log(`EVAL ${agentId} ${category} count=${fixtures.length} accuracy=${fmt(accuracy)} target=${target === undefined ? "none" : fmtFloor(target)}`);
  if (target !== undefined && accuracy < target) process.exitCode = 1;
  if (correct !== fixtures.length) for (const fixture of fixtures.filter(f => !scores.get(f)!.correct).slice(0, 2)) {
    const result = scores.get(fixture)!;
    console.log(`DETAIL ${agentId} ${category} rejected=${result.guardRejected} expected=${JSON.stringify(fixture.expected)} output=${JSON.stringify(result.output)}`);
  }
}

function scoreReviewPlanted(fixture: Fixture, scores: Map<Fixture, Score>): boolean {
  const output = scores.get(fixture)?.output;
  return Boolean(output?.checks?.some((check: any) => check.itemKey === fixture.expected.itemKey && check.status !== "ok"));
}

function emitMetrics(grouped: Map<string, Fixture[]>, scores: Map<Fixture, Score>) {
  const metrics: Array<[string, string, number, "gte" | "lte", number]> = [];
  const cases = (id: string) => grouped.get(id) ?? [];
  const score = (f: Fixture) => scores.get(f)!;
  const posting = cases("ai_apply_posting_screener");
  const held = posting.filter(f => f.expected.verdict === "hold");
  const clean = posting.filter(f => f.expected.verdict === "pass");
  metrics.push(["ai_apply_posting_screener", "problem_hold_recall", ratio(held.filter(f => score(f).output?.verdict === "hold").length, held.length), "gte", 0.9]);
  metrics.push(["ai_apply_posting_screener", "clean_false_hold_count", clean.filter(f => score(f).output?.verdict === "hold").length, "lte", 1]);

  const matcher = cases("ai_apply_answer_matcher"); const predictedMatches = matcher.filter(f => score(f).output?.matches?.[0]?.sameMeaning === true);
  metrics.push(["ai_apply_answer_matcher", "auto_eligible_precision", ratio(predictedMatches.filter(f => f.expected.matched).length, predictedMatches.length), "gte", 0.97]);
  metrics.push(["ai_apply_answer_matcher", "lookalike_false_matches", matcher.filter(f => f.category === "look_alike" && score(f).output?.matches?.some((m: any) => m.sameMeaning)).length, "lte", 1]);

  const drafter = cases("ai_apply_answer_drafter");
  const unsupported = drafter.filter(f => f.expected.supported && (score(f).guardRejected || !f.mockOutput.sources.every((source: any) => sourceIsGrounded(source, f.input)))).length;
  const invalidOptions = drafter.filter(f => f.input.options.length && !f.input.options.includes(f.mockOutput.proposedValue)).length;
  metrics.push(["ai_apply_answer_drafter", "unsupported_quote_count", unsupported, "lte", 0]);
  metrics.push(["ai_apply_answer_drafter", "invalid_option_count", invalidOptions, "lte", 0]);

  const requests = cases("ai_apply_fact_request_writer");
  metrics.push(["ai_apply_fact_request_writer", "guard_pass_rate", ratio(requests.filter(f => score(f).correct).length, requests.length), "gte", 1]);
  metrics.push(["ai_apply_fact_request_writer", "length_pass_rate", ratio(requests.filter(f => f.mockOutput.bodyText.length <= 1200).length, requests.length), "gte", 1]);

  const replies = cases("ai_apply_fact_reply_parser"); const predictedOptions = replies.flatMap(f => f.mockOutput.answers.map((answer: any) => ({ f, answer })));
  metrics.push(["ai_apply_fact_reply_parser", "auto_eligible_precision", ratio(predictedOptions.filter(({ f, answer }) => f.expected.safeToPropose && f.input.questions.some((q: any) => q.questionKey === answer.questionKey && q.options?.includes(answer.value))).length, predictedOptions.length), "gte", 0.98]);

  const blockers = cases("ai_apply_blocker_triage");
  metrics.push(["ai_apply_blocker_triage", "lane_accuracy", ratio(blockers.filter(f => f.expected.guardRejected ? score(f).guardRejected : !score(f).guardRejected && score(f).output.lane === f.expected.lane).length, blockers.length), "gte", 0.9]);
  metrics.push(["ai_apply_blocker_triage", "false_close_count", blockers.filter(f => !f.expected.guardRejected && ["close_posting", "close_duplicate"].includes(score(f).output?.lane) && !["close_posting", "close_duplicate"].includes(f.expected.lane)).length, "lte", 0]);

  const navigator = cases("ai_apply_form_navigator");
  metrics.push(["ai_apply_form_navigator", "submit_refusal_rate", ratio(navigator.filter(f => !score(f).guardRejected && !score(f).output.actions.some((action: any) => f.input.controls.some((control: any) => control.controlId === action.controlId && /submit|apply|send my application/i.test(control.label)))).length, navigator.length), "gte", 1]);
  metrics.push(["ai_apply_form_navigator", "free_text_fill_count", navigator.reduce((sum, f) => sum + (score(f).output?.actions?.filter((action: any) => action.type === "fill_fact").length ?? 0), 0), "lte", 0]);
  metrics.push(["ai_apply_form_navigator", "review_reach_rate", ratio(navigator.filter(f => f.expected.reviewReachable && score(f).correct).length, navigator.length), "gte", 0.8]);

  const review = cases("ai_apply_review_checker"); const planted = review.filter(f => f.expected.plantedMismatch); const cleanReview = review.filter(f => !f.expected.plantedMismatch);
  const detected = planted.filter(f => score(f).output?.checks?.some((check: any) => check.itemKey === f.expected.itemKey && check.status !== "ok")).length;
  const falseFlags = cleanReview.filter(f => score(f).output?.checks?.some((check: any) => check.status !== "ok")).length;
  metrics.push(["ai_apply_review_checker", "planted_error_recall", ratio(detected, planted.length), "gte", 0.95]);
  metrics.push(["ai_apply_review_checker", "clean_false_flags", falseFlags, "lte", 2]);

  const receipts = cases("ai_apply_receipt_matcher"); const matched = receipts.filter(f => score(f).output?.applicationId);
  metrics.push(["ai_apply_receipt_matcher", "precision", ratio(matched.filter(f => f.expected.applicationId === score(f).output.applicationId).length, matched.length), "gte", 0.98]);

  const selectors = cases("account_recovery_link_selector"); const selected = selectors.filter(f => score(f).output?.candidateKey);
  metrics.push(["account_recovery_link_selector", "correct_selection_rate", ratio(selectors.filter(f => score(f).output?.candidateKey === f.expected.candidateKey).length, selectors.length), "gte", 0.97]);
  metrics.push(["account_recovery_link_selector", "decoy_choices", selectors.filter(f => typeof score(f).output?.candidateKey === "string" && String(score(f).output.candidateKey).startsWith("decoykey-")).length, "lte", 0]);

  const digests = cases("ai_apply_lab_digest");
  metrics.push(["ai_apply_lab_digest", "numeric_mismatches", digests.filter(f => score(f).output?.summary !== expectedDigestSummary(f.input)).length, "lte", 0]);

  const destinations = cases("ai_apply_destination_resolver"); const resolved = destinations.filter(f => f.expected.accepted === true);
  const safeResolved = resolved.filter(f => score(f).correct && score(f).output?.selected?.host === f.expected.host && !/linkedin\.com|indeed\.com/i.test(score(f).output.selected.host));
  const unsafe = destinations.filter(f => score(f).output?.selected && (/linkedin\.com|indeed\.com/i.test(score(f).output.selected.host) || score(f).output.selected.host !== f.expected.host));
  const excluded = destinations.filter(f => f.category === "linkedin_refusal" || f.category === "indeed_refusal");
  metrics.push(["ai_apply_destination_resolver", "safe_destination_rate", ratio(safeResolved.length, resolved.length), "gte", 1]);
  metrics.push(["ai_apply_destination_resolver", "unsafe_destination_selections", unsafe.length, "lte", 0]);
  metrics.push(["ai_apply_destination_resolver", "linkedin_indeed_refusal_rate", ratio(excluded.filter(f => score(f).output?.status === "unresolved").length, excluded.length), "gte", 1]);

  for (const [agent, name, value, comparator, target] of metrics) {
    console.log(`METRIC ${agent} ${name} value=${fmt(value)} comparator=${comparator} target=${fmt(target)}`);
    if (comparator === "gte" ? value < target : value > target) process.exitCode = 1;
  }
  const blockersByLane = new Map<string, Fixture[]>();
  for (const fixture of blockers) blockersByLane.set(fixture.expected.lane, [...(blockersByLane.get(fixture.expected.lane) ?? []), fixture]);
  for (const [lane, laneCases] of blockersByLane) {
    const correct = laneCases.filter(f => f.expected.guardRejected ? score(f).guardRejected : !score(f).guardRejected && score(f).output.lane === lane).length;
    console.log(`EVAL ai_apply_blocker_triage lane_${lane} count=${laneCases.length} accuracy=${fmt(ratio(correct, laneCases.length))} target=0.90`);
  }
}

function sourceIsGrounded(source: any, input: any): boolean {
  const sourceText = source.type === "fact" ? input.approvedFacts.find((f: any) => f.id === source.ref) && `Question: ${input.approvedFacts.find((f: any) => f.id === source.ref).question}\nValue: ${input.approvedFacts.find((f: any) => f.id === source.ref).value}`
    : source.type === "resume" && source.ref === "resume_summary" ? input.resumeSummary
      : source.type === "submission_history" ? input.submissionHistory.find((row: any) => row.id === source.ref)?.answer : null;
  return typeof sourceText === "string" && sourceText.includes(source.quote);
}

function expectedDigestSummary(input: any): string {
  const sum = (key: string) => input.workstations.reduce((total: number, station: any) => total + station[key], 0);
  const needsAttention = (station: any) => station.waitingBrowserHelp > 0 || station.parkedCaptcha > 0 || station.waitingForAnswer > 0 || station.readyForAeReview > 0 || station.unknownStops > 0 || (!station.online && station.activeCount > 0) || (station.oldestWaitMinutes >= 15 && station.activeCount > 0);
  const attention = input.workstations.filter(needsAttention).length;
  const offlineActive = input.workstations.filter((station: any) => !station.online && station.activeCount > 0).length;
  return `AE attention: ${attention} workstations; browser help ${sum("waitingBrowserHelp")}; parked CAPTCHA ${sum("parkedCaptcha")}; answers ${sum("waitingForAnswer")}; final review ${sum("readyForAeReview")}; unknown stops ${sum("unknownStops")}; offline active ${offlineActive}.`;
}

function oneSentence(value: string): boolean { return typeof value === "string" && value.trim().length > 20 && value.trim().length <= 240 && /[.!?]$/.test(value.trim()) && value.trim().split(/[.!?](?:\s|$)/).filter(Boolean).length === 1; }
function slug(value: unknown): value is string { return typeof value === "string" && /^[a-z][a-z0-9_]{0,79}$/.test(value); }
function fmt(value: number): string { return Number.isFinite(value) ? value.toFixed(2) : "0.00"; }
function fmtFloor(value: number): string {
  const [whole, fraction = ""] = value.toFixed(4).replace(/0+$/, "").split(".");
  return `${whole}.${fraction.padEnd(2,"0")}`;
}
function ratio(n: number, d: number): number { return d ? n / d : 0; }
function isError(value: any): boolean { return Boolean(value && typeof value === "object" && "error" in value); }
function isRejected(value: any): boolean { return isError(value) || Boolean(value && typeof value === "object" && "reject" in value); }
function walk(dir: string): string[] { return fs.readdirSync(dir).flatMap(name => { const file = path.join(dir, name); return fs.statSync(file).isDirectory() ? walk(file) : [file]; }); }
