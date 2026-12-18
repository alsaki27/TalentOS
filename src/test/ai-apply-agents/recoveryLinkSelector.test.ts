import { describe, expect, it } from "vitest";
import {
  buildRecoveryLinkSelectorInput,
  buildRecoveryLinkSelectorUserText,
  guardRecoveryLinkSelector,
  isExcludedRecoveryPortal,
  parseRecoveryLinkSelectorOutput,
  recoveryLinkSelectorSystemPrompt,
  type RecoveryLinkSelectorInput,
} from "@/lib/ai/ai-apply-agents/recoveryLinkSelector";

const key1 = "opaque-key-0001";
const input: RecoveryLinkSelectorInput = {
  portalOrigin: "https://accounts.example.test",
  allowedLinkHosts: ["accounts.example.test", "auth.example.test"],
  now: "2026-12-12T12:00:00.000Z",
  candidates: [
    { candidateKey: key1, url: "https://auth.example.test/reset/fixture-link-material",
      receivedAt: "2026-12-12T11:59:00.000Z", expiresAt: "2026-12-12T12:20:00.000Z", approvedHostBinding: true },
    { candidateKey: "opaque-key-0002", url: "https://accounts.example.test/help",
      receivedAt: "2026-12-12T11:59:00.000Z", expiresAt: "2026-12-12T12:20:00.000Z", approvedHostBinding: true },
  ],
};

describe("recovery link selector", () => {
  it("hard blocks LinkedIn and Indeed including subdomains", () => {
    expect(isExcludedRecoveryPortal("https://www.linkedin.com" )).toBe(true);
    expect(isExcludedRecoveryPortal("https://www.linkedin.cn" )).toBe(true);
    expect(isExcludedRecoveryPortal("https://auth.indeed.com" )).toBe(true);
    expect(isExcludedRecoveryPortal("https://indeed.co.uk" )).toBe(true);
    expect(isExcludedRecoveryPortal("https://uk.indeed.com" )).toBe(true);
    expect(isExcludedRecoveryPortal("https://notindeed.com" )).toBe(false);
  });

  it("filters non-HTTPS, unapproved-host, expired, and unbound candidates", () => {
    const safe = buildRecoveryLinkSelectorInput({ ...input, candidates: [
      ...input.candidates,
      { candidateKey: "expired-key-001", url: "https://auth.example.test/expired-fixture-link",
        receivedAt: "2026-12-12T11:00:00Z", expiresAt: "2026-12-12T11:59:59Z", approvedHostBinding: true },
      { candidateKey: "host-key-00001", url: "https://evil.example.invalid/fixture-link",
        receivedAt: "2026-12-12T11:59:00Z", expiresAt: "2026-12-12T12:20:00Z", approvedHostBinding: true },
      { candidateKey: "repeat-key-0001", url: "https://auth.example.test/repeated-fixture-link",
        receivedAt: "2026-12-12T11:59:00Z", expiresAt: "2026-12-12T12:20:00Z", approvedHostBinding: false },
    ] });
    expect(safe?.candidates.map((candidate) => candidate.candidateKey)).toEqual([key1, "opaque-key-0002"]);
  });

  it("keeps raw URLs and tokens out of the model prompt", () => {
    const safe = buildRecoveryLinkSelectorInput(input)!;
    const userText = buildRecoveryLinkSelectorUserText(safe);
    expect(userText).toContain(key1);
    expect(userText).not.toContain("fixture-link-material");
    expect(userText).not.toContain("https://auth.example.test/reset");
  });

  it("rejects malformed output and selection of a non-eligible candidate", () => {
    expect(parseRecoveryLinkSelectorOutput(JSON.stringify({ candidateKey: key1, confidence: 0.95, reason: "best_reset_link", extra: true })))
      .toEqual({ error: "invalid_shape" });
    const safe = buildRecoveryLinkSelectorInput(input)!;
    expect(guardRecoveryLinkSelector({ candidateKey: "unknown-key-0001", confidence: 0.99, reason: "best_reset_link" }, safe))
      .toEqual({ reject: "unknown_or_duplicate_candidate" });
    expect(guardRecoveryLinkSelector({ candidateKey: null, confidence: 0.4, reason: "ambiguous" }, safe))
      .toMatchObject({ candidateKey: null, reason: "ambiguous" });
  });

  it("rejects an older eligible recovery message when a newer one exists", () => {
    const older: RecoveryLinkSelectorInput = { ...input, candidates: [
      { candidateKey: "older-key-00001", url: "https://auth.example.test/reset/older",
        anchorText: "Reset password", receivedAt: "2026-12-12T11:30:00.000Z", expiresAt: "2026-12-12T13:00:00.000Z", approvedHostBinding: true },
      { candidateKey: "newest-key-00001", url: "https://auth.example.test/reset/newer",
        anchorText: "Reset password", receivedAt: "2026-12-12T11:45:00.000Z", expiresAt: "2026-12-12T13:00:00.000Z", approvedHostBinding: true },
    ] };
    expect(guardRecoveryLinkSelector({ candidateKey: "older-key-00001", confidence: 0.99, reason: "best_reset_link" }, older))
      .toEqual({ reject: "older_eligible_candidate" });
  });

  it("rejects a portal excluded after the prefilter stage", () => {
    const raw = { ...input, portalOrigin: "https://linkedin.com" };
    expect(buildRecoveryLinkSelectorInput(raw)).toBeNull();
    expect(guardRecoveryLinkSelector({ candidateKey: key1, confidence: 1, reason: "best_reset_link" }, raw))
      .toEqual({ reject: "excluded_portal" });
  });

  it("sends only opaque keys, domains, and timestamps to the model", () => {
    const safe = buildRecoveryLinkSelectorInput(input)!;
    const userText = buildRecoveryLinkSelectorUserText(safe);
    expect(userText).toContain('"host":"auth.example.test"');
    expect(userText).not.toContain("https://");
    expect(userText).not.toContain("fixture-link-material");
    expect(userText).not.toContain("/reset");
  });

  it("does not claim host binding proves single-use or portal acceptance", () => {
    const prompt = recoveryLinkSelectorSystemPrompt();
    expect(prompt).toContain("Host binding does not prove that the portal will accept a link or that the link is single-use");
    expect(prompt).not.toContain("verified as single-use");
  });
  it("supports an email_verification subject: keeps the kind, hides raw URLs, and guards like a reset selection", () => {
    const verification: RecoveryLinkSelectorInput = { ...input, subjectKind: "email_verification", candidates: [
      { candidateKey: "verify-key-00001", url: "https://auth.example.test/verify/fixture-verify-material", anchorText: "Verify your email",
        receivedAt: "2026-12-12T11:59:00.000Z", expiresAt: "2026-12-12T12:20:00.000Z", approvedHostBinding: true },
      { candidateKey: "verify-key-00002", url: "https://evil.example.invalid/verify/fixture-foreign", anchorText: "Verify",
        receivedAt: "2026-12-12T11:59:30.000Z", expiresAt: "2026-12-12T12:20:00.000Z", approvedHostBinding: true },
    ] };
    const safe = buildRecoveryLinkSelectorInput(verification)!;
    expect(safe.subjectKind).toBe("email_verification");
    expect(safe.candidates.map((candidate) => candidate.candidateKey)).toEqual(["verify-key-00001"]);
    const userText = buildRecoveryLinkSelectorUserText(safe);
    expect(JSON.parse(userText).subjectKind).toBe("email_verification");
    expect(userText).not.toContain("fixture-verify-material");
    expect(guardRecoveryLinkSelector({ candidateKey: "verify-key-00001", confidence: 0.95, reason: "best_reset_link" }, safe))
      .toMatchObject({ candidateKey: "verify-key-00001" });
    expect(guardRecoveryLinkSelector({ candidateKey: "verify-key-00002", confidence: 0.95, reason: "best_reset_link" }, safe))
      .toEqual({ reject: "unknown_or_duplicate_candidate" });
  });

  it("returns no selector input for a LinkedIn or Indeed verification subject", () => {
    for (const portalOrigin of ["https://www.linkedin.com", "https://www.indeed.com"]) {
      expect(buildRecoveryLinkSelectorInput({ ...input, portalOrigin, subjectKind: "email_verification" })).toBeNull();
    }
  });
});
