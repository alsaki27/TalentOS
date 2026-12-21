import { describe, expect, it } from "vitest";
import { aiApplyTicketAnswerNotice } from "@/lib/aiApplyTicketAnswerNotice";

describe("AI Apply ticket answer notices", () => {
  it("reports global reuse only when the server confirms it", () => {
    expect(aiApplyTicketAnswerNotice({ globalApplied: true }, true)).toMatch(/saved for reuse across candidates/i);
  });

  it("does not claim global reuse when migration 169 is unavailable", () => {
    const notice = aiApplyTicketAnswerNotice({ globalUnavailable: true }, true);
    expect(notice).toMatch(/saved for this candidate/i);
    expect(notice).toMatch(/not shared/i);
  });

  it("keeps candidate-scoped save when a different organization answer exists", () => {
    const notice = aiApplyTicketAnswerNotice({ globalConflict: true }, true);
    expect(notice).toMatch(/not shared globally/i);
    expect(notice).toMatch(/admin must resolve/i);
  });

  it("does not imply global reuse when the response omits the outcome", () => {
    expect(aiApplyTicketAnswerNotice({}, true)).toMatch(/not confirmed/i);
  });

  it("learns ordinary answers for the candidate by default", () => {
    expect(aiApplyTicketAnswerNotice({}, false)).toMatch(/future tickets reuse it automatically/i);
  });

  it.each([true, false])("distinguishes answer reuse from restarting a ticket (shared = %s)", shared => {
    expect(aiApplyTicketAnswerNotice({ globalApplied: shared }, shared)).toMatch(/only this ticket can resume/i);
    expect(aiApplyTicketAnswerNotice({ globalApplied: shared }, shared)).toContain("priority without a reset");
  });
});
