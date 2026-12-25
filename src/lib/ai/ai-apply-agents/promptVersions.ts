// Which agents have more than one prompt version. Names only: production code
// must not import the prompt catalogue, which loads every agent.
//
// `replayPassed` is set by the pull request that runs the replay of that version
// against the golden cases with a real model. Until then it cannot be promoted.
export interface PromptLine {
  /** The version the code uses when the settings row names none. */
  code: string;
  others: { version: string; replayPassed: boolean }[];
}

export const PROMPT_LINES: Record<string, PromptLine> = {
  // v6, three runs on 2026-12-25: 120 of 150 rewordings against 85 for v4, no other category lower.
  ai_apply_answer_matcher: { code: "answer-matcher-v4", others: [{ version: "answer-matcher-v6", replayPassed: true }] },
};

export const knownVersion = (id: string, version: string | null | undefined): version is string =>
  !!version && !!PROMPT_LINES[id] && (PROMPT_LINES[id].code === version || PROMPT_LINES[id].others.some(o => o.version === version));
