import { describe, expect, it } from "vitest";
import {
  buildLabDigestUserText,
  guardLabDigest,
  isValidLabDigestInput,
  parseLabDigestOutput,
  type LabDigestInput,
  type LabDigestOutput,
} from "@/lib/ai/ai-apply-agents/labDigest";

const input: LabDigestInput = {
  snapshotAt: "2026-12-12T12:00:00.000Z",
  workstations: [
    { workstationId: "lab-01", online: true, activeCount: 3, capacity: 3, waitingBrowserHelp: 1, waitingForAnswer: 0, readyForAeReview: 0, parkedCaptcha: 1, unknownStops: 0, oldestWaitMinutes: 4 },
    { workstationId: "lab-02", online: true, activeCount: 2, capacity: 3, waitingBrowserHelp: 0, waitingForAnswer: 1, readyForAeReview: 1, parkedCaptcha: 0, unknownStops: 0, oldestWaitMinutes: 16 },
    { workstationId: "lab-03", online: false, activeCount: 1, capacity: 3, waitingBrowserHelp: 0, waitingForAnswer: 0, readyForAeReview: 0, parkedCaptcha: 0, unknownStops: 0, oldestWaitMinutes: 2 },
  ],
};

const output = (summary: string, priorityOrder: string[]): LabDigestOutput => ({ summary, priorityOrder });

describe("lab digest", () => {
  it("accepts only a strict, bounded JSON response", () => {
    expect(parseLabDigestOutput(JSON.stringify(output("Two workstations need AE attention.", ["lab-01", "lab-02", "lab-03"]))))
      .toEqual(output("Two workstations need AE attention.", ["lab-01", "lab-02", "lab-03"]));
    expect(parseLabDigestOutput('{"summary":"ok","priorityOrder":[],"candidate":"Ada"}')).toEqual({ error: "invalid_shape" });
    expect(parseLabDigestOutput(JSON.stringify(output("ok", ["unknown station"]))) ).toEqual({ error: "invalid_shape" });
  });

  it("requires every deterministically flagged workstation and excludes quiet stations", () => {
    expect(guardLabDigest(output("Three stations need a staff check.", ["lab-01", "lab-02", "lab-03"]), input))
      .toMatchObject({ priorityOrder: ["lab-01", "lab-02", "lab-03"] });
    expect(guardLabDigest(output("One station needs a staff check.", ["lab-01"]), input))
      .toEqual({ reject: "attention_inventory_mismatch" });
  });

  it("treats parked CAPTCHA tabs as AE attention and reports the aggregate parked count", () => {
    const parkedOnly: LabDigestInput = { ...input, workstations: [
      { workstationId: "lab-parked", online: true, activeCount: 2, capacity: 3, waitingBrowserHelp: 0,
        waitingForAnswer: 0, readyForAeReview: 0, parkedCaptcha: 1, unknownStops: 0, oldestWaitMinutes: 3 },
    ] };
    expect(guardLabDigest(output("summary", ["lab-parked"]), parkedOnly)).toMatchObject({
      priorityOrder: ["lab-parked"], summary: expect.stringContaining("parked CAPTCHA 1"),
    });
  });

  it("rejects PII and URLs in model-generated summary prose", () => {
    expect(guardLabDigest(output("Contact a@b.invalid for help.", ["lab-01", "lab-02", "lab-03"]), input))
      .toEqual({ reject: "invalid_or_sensitive_digest" });
    expect(guardLabDigest(output("Open https://example.invalid", ["lab-01", "lab-02", "lab-03"]), input))
      .toEqual({ reject: "invalid_or_sensitive_digest" });
  });

  it("serializes only validated aggregate counts and workstation IDs", () => {
    const serialized = buildLabDigestUserText(input);
    expect(serialized).toContain('"workstationId":"lab-01"');
    expect(serialized).not.toMatch(/candidate|application|email|resume|answerText/i);
  });

  it("rejects candidate-like identifiers and inconsistent counts before model invocation", () => {
    expect(isValidLabDigestInput({ ...input, workstations: [{ ...input.workstations[0], workstationId: "Jane Smith" }] })).toBe(false);
    expect(isValidLabDigestInput({ ...input, workstations: [{ ...input.workstations[0], activeCount: 4 }] })).toBe(false);
    expect(() => buildLabDigestUserText({ ...input, workstations: [] })).not.toThrow();
  });
});
