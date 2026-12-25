// Each agent's prompt by version, with the rest of what one model call needs.
// The replay uses it to run a new prompt next to the live one on the golden
// cases. To try a change, add it under `versions` with a new name; `live` moves
// only when it has passed.
import { ANSWER_DRAFTER_PROMPT_VERSION, answerDrafterResponseSchema, answerDrafterSystemPrompt, buildAnswerDrafterUserText } from "./answerDrafter";
import { ANSWER_MATCHER_SYSTEM, ANSWER_MATCHER_SYSTEM_V5, answerMatcherResponseSchema, buildAnswerMatcherUserText } from "./answerMatcher";
import { BLOCKER_TRIAGE_RESPONSE_SCHEMA, buildBlockerTriageSystemPrompt, buildBlockerTriageUserText } from "./blockerTriage";
import { DESTINATION_RESOLVER_SYSTEM, destinationResolverInputForModel, destinationResolverResponseSchema, resolveDestinationSnapshot } from "./destinationResolver";
import { buildFactReplySystemPrompt, buildFactReplyUserText, FACT_REPLY_RESPONSE_SCHEMA } from "./factReplyParser";
import { buildFactRequestSystemPrompt, buildFactRequestUserText, FACT_REQUEST_RESPONSE_SCHEMA } from "./factRequestWriter";
import { buildFormNavigatorSystemPrompt, buildFormNavigatorUserText, FORM_NAVIGATOR_RESPONSE_SCHEMA } from "./formNavigator";
import { buildLabDigestSystemPrompt, buildLabDigestUserText, LAB_DIGEST_RESPONSE_SCHEMA } from "./labDigest";
import { buildPostingScreenerSystemPrompt, buildPostingScreenerUserText, postingScreenerResponseSchema } from "./postingScreener";
import { RECEIPT_MATCHER_SYSTEM, receiptMatcherResponseSchema } from "./receiptMatcher";
import { RECOVERY_COORDINATOR_SYSTEM, recoverySchema } from "./recoveryCoordinator";
import { buildRecoveryLinkSelectorUserText, recoveryLinkSelectorResponseSchema, recoveryLinkSelectorSystemPrompt } from "./recoveryLinkSelector";
import { buildReviewCheckerSystemPrompt, buildReviewCheckerUserText, REVIEW_CHECKER_RESPONSE_SCHEMA } from "./reviewChecker";
import { buildGapFinderUserText, GAP_FINDER_SYSTEM, gapFinderSchema } from "./gapFinder";
import { ANSWER_AUDITOR_SYSTEM, answerAuditorSchema, buildAnswerAuditorUserText } from "./answerAuditor";
import { buildQuestionNormaliserUserText, QUESTION_NORMALISER_SYSTEM, questionNormaliserSchema } from "./questionNormaliser";
import { STUCK_REMEDIES, STUCK_REMEDIES_V1, STUCK_STEP_PROMPTS, type StuckRemedy, stuckStepSchema } from "./stuckStep";

export interface CatalogEntry {
  /** The version the service records today. */
  live: string;
  versions: Record<string, string>;
  schema: Record<string, unknown>;
  /** Only for a version whose answers have another shape. */
  schemas?: Record<string, Record<string, unknown>>;
  maxTokens: number;
  /** False for a golden case that a version cannot answer, such as a choice added after it. */
  covers?: (version: string, input: any) => boolean;
  /** Null when code settles the case and no model is asked. */
  userText(input: any): string | null;
}

const entry = (live: string, system: string, schema: unknown, maxTokens: number, userText: (input: any) => string | null = JSON.stringify): CatalogEntry =>
  ({ live, versions: { [live]: system }, schema: schema as Record<string, unknown>, maxTokens, userText });

export const PROMPT_CATALOG: Record<string, CatalogEntry> = {
  ai_apply_posting_screener: entry("screener-v2", buildPostingScreenerSystemPrompt(), postingScreenerResponseSchema, 1200, buildPostingScreenerUserText),
  ai_apply_answer_matcher: {
    live: "answer-matcher-v4", versions: { "answer-matcher-v4": ANSWER_MATCHER_SYSTEM, "answer-matcher-v5": ANSWER_MATCHER_SYSTEM_V5 },
    schema: answerMatcherResponseSchema as unknown as Record<string, unknown>, maxTokens: 4800, userText: buildAnswerMatcherUserText,
  },
  ai_apply_answer_drafter: entry(ANSWER_DRAFTER_PROMPT_VERSION, answerDrafterSystemPrompt, answerDrafterResponseSchema, 1400, buildAnswerDrafterUserText),
  ai_apply_fact_request_writer: entry("fact-request-v1", buildFactRequestSystemPrompt(), FACT_REQUEST_RESPONSE_SCHEMA, 1000, buildFactRequestUserText),
  ai_apply_fact_reply_parser: entry("fact-reply-v1", buildFactReplySystemPrompt(), FACT_REPLY_RESPONSE_SCHEMA, 1200, buildFactReplyUserText),
  ai_apply_blocker_triage: entry("blocker-triage-v2", buildBlockerTriageSystemPrompt(), BLOCKER_TRIAGE_RESPONSE_SCHEMA, 1200, buildBlockerTriageUserText),
  ai_apply_form_navigator: entry("form-navigator-v1", buildFormNavigatorSystemPrompt(), FORM_NAVIGATOR_RESPONSE_SCHEMA, 1400, buildFormNavigatorUserText),
  ai_apply_review_checker: entry("review-checker-v4", buildReviewCheckerSystemPrompt(), REVIEW_CHECKER_RESPONSE_SCHEMA, 6400, buildReviewCheckerUserText),
  ai_apply_receipt_matcher: entry("receipt-matcher-v1", RECEIPT_MATCHER_SYSTEM, receiptMatcherResponseSchema, 1200),
  ai_apply_lab_digest: entry("lab-digest-v1", buildLabDigestSystemPrompt(), LAB_DIGEST_RESPONSE_SCHEMA, 600, buildLabDigestUserText),
  account_recovery_link_selector: entry("recovery-link-v1", recoveryLinkSelectorSystemPrompt(), recoveryLinkSelectorResponseSchema, 800, buildRecoveryLinkSelectorUserText),
  ai_apply_destination_resolver: entry("destination-resolver-v1", DESTINATION_RESOLVER_SYSTEM, destinationResolverResponseSchema, 300, input => {
    const resolution = resolveDestinationSnapshot(input);
    return resolution.status === "ambiguous" ? JSON.stringify(destinationResolverInputForModel(resolution)) : null;
  }),
  ai_apply_gap_finder: entry("gap-finder-v1", GAP_FINDER_SYSTEM, gapFinderSchema, 300, buildGapFinderUserText),
  ai_apply_answer_auditor: entry("answer-auditor-v1", ANSWER_AUDITOR_SYSTEM, answerAuditorSchema, 2500, buildAnswerAuditorUserText),
  ai_apply_question_normaliser: entry("question-normaliser-v1", QUESTION_NORMALISER_SYSTEM, questionNormaliserSchema, 1500, buildQuestionNormaliserUserText),
  ai_apply_recovery_coordinator: entry("recovery-coordinator-v1", RECOVERY_COORDINATOR_SYSTEM, recoverySchema, 300),
  ai_apply_freefall: {
    ...STUCK_STEP_PROMPTS, schema: stuckStepSchema(STUCK_REMEDIES_V1), maxTokens: 300, userText: input => JSON.stringify(input),
    schemas: { "freefall-stuck-step-v2": stuckStepSchema(STUCK_REMEDIES) },
    covers: (version, input) => version !== "freefall-stuck-step-v1" ||
      input.choices.every((choice: StuckRemedy) => (STUCK_REMEDIES_V1 as readonly string[]).includes(choice)),
  },
};
