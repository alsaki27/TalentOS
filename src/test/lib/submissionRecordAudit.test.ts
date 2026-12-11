import { describe, expect, it } from "vitest";
import { summarizeSubmissionObservations, type AuditedSubmissionEvent } from "@/lib/submissionRecordAudit";

const base: AuditedSubmissionEvent = {
  id: "e1", candidateId: "c1", instanceId: "session1", question: "Email address", answer: "old@example.com",
  pageUrl: "https://jobs.example.com/posting/1", fieldKey: "email", fieldType: "email",
  eventType: "input", recordedAt: "2026-01-01T00:00:00Z",
};

describe("submission event audit", () => {
  it("keeps the last field entry in a session and surfaces cross-session contradictions", () => {
    const groups = summarizeSubmissionObservations([
      base,
      { ...base, id: "e2", answer: "current@example.com", eventType: "change", recordedAt: "2026-01-01T00:00:01Z" },
      { ...base, id: "e3", instanceId: "session2", question: "E-mail", answer: "other@example.com", recordedAt: "2026-01-02T00:00:00Z" },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].questionKey).toBe("email address");
    expect(groups[0].conflict).toBe(true);
    expect(groups[0].answers.map(answer => answer.value)).toEqual(["other@example.com", "current@example.com"]);
    expect(groups[0].answers.flatMap(answer => answer.eventIds)).not.toContain("e1");
  });

  it("isolates candidates and portal origins and flags references", () => {
    const groups = summarizeSubmissionObservations([
      { ...base, question: "May we contact your supervisor?", fieldKey: "reference", answer: "Yes" },
      { ...base, id: "e2", candidateId: "c2" },
      { ...base, id: "e3", pageUrl: "https://other.example.com/job" },
    ]);
    expect(groups).toHaveLength(3);
    expect(groups.find(group => group.requiresReference)?.question).toContain("supervisor");
  });

  it("discards sensitive and oversized observations", () => {
    const groups = summarizeSubmissionObservations([
      { ...base, question: "Password", fieldKey: "password" },
      { ...base, id: "e2", question: "Verification code" },
      { ...base, id: "e3", answer: "x".repeat(1501) },
      { ...base, id: "e4", fieldType: "file" },
    ]);
    expect(groups).toEqual([]);
  });
});
