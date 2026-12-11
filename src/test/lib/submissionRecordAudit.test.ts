import { describe, expect, it } from "vitest";
import { summarizeSubmissionObservations, type AuditedSubmissionEvent } from "@/lib/submissionRecordAudit";

const base: AuditedSubmissionEvent = {
  id:"e1", candidateId:"c1", instanceId:"session1", question:"Are you able to work weekends?",
  answer:"Yes", pageUrl:"https://jobs.example.com/posting/1", fieldKey:"weekends", fieldType:"text",
  eventType:"input", recordedAt:"2026-01-01T00:00:00Z",
};
const event = (changes: Partial<AuditedSubmissionEvent>): AuditedSubmissionEvent => ({ ...base, ...changes });

describe("conservative recorder normalization", () => {
  it("keeps the last field entry per candidate, session, exact page, and field", () => {
    const audit = summarizeSubmissionObservations([
      base, event({ id:"e2", answer:"No", recordedAt:"2026-01-01T00:00:01Z" }),
      event({ id:"e3", instanceId:"session2", answer:"No", recordedAt:"2026-01-02T00:00:00Z" }),
    ]);
    expect(audit.latestFields).toBe(2);
    expect(audit.groups).toHaveLength(1);
    expect(audit.groups[0]).toMatchObject({ status:"review_single_site", proposedAnswer:"No", observations:2 });
    expect(audit.groups[0].sourceEventIds).toEqual(["e2","e3"]);
  });

  it("discards unchecked radio choices and parses only the selected choice", () => {
    const audit = summarizeSubmissionObservations([
      event({ id:"e1", fieldType:"radio", fieldKey:"choice-no", answer:'{"checked":false,"value":"No"}' }),
      event({ id:"e2", fieldType:"radio", fieldKey:"choice-yes", answer:'{"checked":true,"value":"Yes"}' }),
    ]);
    expect(audit.groups).toHaveLength(1);
    expect(audit.groups[0]).toMatchObject({ proposedAnswer:"Yes", valueKind:"option", observations:1 });
  });

  it("parses one selected dropdown and rejects unchecked boxes and opaque IDs", () => {
    const audit = summarizeSubmissionObservations([
      event({ id:"e1", fieldType:"select-one", answer:'[{"text":"Yes","value":"y"}]' }),
      event({ id:"e2", instanceId:"session2", fieldType:"checkbox", answer:'{"checked":true,"value":"Yes"}' }),
      event({ id:"e3", instanceId:"session3", fieldType:"select-multiple", answer:'[{"text":"No"}]' }),
      event({ id:"e4", instanceId:"session4", fieldType:"text", answer:"a52a6602086201d1d34be4a6395662f9" }),
    ]);
    expect(audit.groups[0]).toMatchObject({ proposedAnswer:"Yes", observations:1 });
  });

  it("holds contradictions, identity mismatches, saved facts, personal data, and narratives", () => {
    const conflict = summarizeSubmissionObservations([
      base, event({ id:"e2", instanceId:"session2", answer:"No" }),
    ]);
    expect(conflict.groups[0]).toMatchObject({ status:"conflict", proposedAnswer:null });
    const emailField = event({ id:"mail1", fieldKey:"email", fieldType:"email", answer:"wrong@example.com" });
    const identity = summarizeSubmissionObservations([base,emailField,
      event({ ...emailField, id:"mail2", instanceId:"session2" })],
    [{candidateId:"c1",emails:["right@example.com"]}]);
    expect(identity.groups[0]).toMatchObject({ status:"identity_hold", proposedAnswer:null });
    const saved = summarizeSubmissionObservations([base], [], new Map([["c1",new Set(["are you able to work weekends?"])]]));
    expect(saved.groups[0].status).toBe("already_saved");
    expect(summarizeSubmissionObservations([event({answer:"me@example.com"})]).groups[0].status).toBe("personal_data_hold");
    expect(summarizeSubmissionObservations([event({answer:"x".repeat(301)})]).groups[0].status).toBe("narrative_hold");
  });

  it("excludes account pages, restricted/job-specific questions, and candidate mixing", () => {
    const audit = summarizeSubmissionObservations([
      base,
      event({ id:"e2", candidateId:"c2" }),
      event({ id:"e3", instanceId:"session3", pageUrl:"https://www.google.com/search", answer:"No" }),
      event({ id:"e4", instanceId:"session4", question:"Do you need visa sponsorship?" }),
      event({ id:"e5", instanceId:"session5", question:"Why do you want to join our company?" }),
      event({ id:"e6", instanceId:"session6", question:"Are you providing a reference?" }),
    ]);
    expect(audit.groups).toHaveLength(2);
    expect(audit.skipped.non_application_page).toBe(1);
    expect(audit.skipped.restricted_question).toBe(2);
    expect(audit.skipped.job_specific_question).toBe(1);
  });

  it("requires a known job origin when a production allowlist is supplied", () => {
    const audit = summarizeSubmissionObservations([base], [], new Map(), new Set(["other.example.com"]));
    expect(audit.groups).toEqual([]);
    expect(audit.skipped.unverified_application_origin).toBe(1);
  });
});
