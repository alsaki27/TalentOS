import { describe, expect, it } from "vitest";
import { configuredOpenAiReasoningEffort } from "@/lib/ai/openAiReasoning";

describe("OpenAI reasoning effort", () => {
  it("passes the chosen effort to both Astra models", () => {
    expect(configuredOpenAiReasoningEffort("gpt-6-astra", "high")).toBe("high");
    expect(configuredOpenAiReasoningEffort("gpt-6.3-astra", "high")).toBe("high");
  });
});
