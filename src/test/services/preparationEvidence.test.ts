import { describe, expect, it } from "vitest";
import { withPreparationEvidence, type PreparationEvidence } from "@/server/services/preparationEvidence";
import type { ApprovedApplicationAnswers } from "@/lib/candidateApplicationFacts";

const identity = { candidateId: "candidate-a", applicationId: "ticket-a", jobId: "job-a" };
const empty: ApprovedApplicationAnswers = { answers: {}, evidence: {}, blocked: [] };
const profile = {
  name: "Unverified Contact", email: "candidate@example.invalid", phone: "555-010-0909",
  current_location: "Chicago, IL", timezone: "America/Chicago", verified_skills: ["CAD", "OpenRoads"],
  target_roles: "Designer", target_industries: ["Engineering", "Transport"], preferred_locations: "Seattle",
  location_preference: "Local", work_mode_preference: "Hybrid",
  salary_expectation: "USD 90000", available_start_date: "2027-01-01", citizenship_country: "Sensitive",
  work_authorization: "Sensitive", visa_status: "Sensitive", notes: "Sensitive", password: "Sensitive",
};
const school = { school: "Example College", degree: "BSc", field: "Civil Engineering", gpa: "3.9", graduationDate: "2024-05" };
const current = { company: "Example Engineering", title: "Engineer", isCurrent: true, bullets: [{ text: "Sensitive" }] };
const resume = {
  header: { fullName: "Sensitive", birthDate: "Sensitive", profileImage: "Sensitive" },
  summary: { text: "Sensitive" }, experience: [{ title: "Earlier role", endDate: "2025" }, current],
  education: [school], skills: [{ skills: ["CAD", "BIM", "cad"] }], certifications: [{ name: "LEED" }],
  certificationEntries: [{ title: "PMP", description: "Sensitive" }], other: "Sensitive",
};
const source: PreparationEvidence = {
  resumeVersionId: "version-a", pdfHash: "a".repeat(64), profile, resume,
};
const approved = (question: string, answer: string, sourceRef = "candidate_attested:record"): ApprovedApplicationAnswers => ({
  answers: { [question]: answer },
  evidence: { [question]: { factId: "saved", revision: 2, sourceRef, expiresAt: "2027-01-01T00:00:00Z" } },
  blocked: [],
});
const read = (partial: Partial<PreparationEvidence> = {}, facts = empty) =>
  withPreparationEvidence(facts, { ...source, ...partial }, identity);

describe("candidate-bound preparation evidence", () => {
  it("uses professional overview and approved selected résumé fields without leaking the profile, header or notes", () => {
    const packet = read();
    expect(packet.answers).toEqual({
      School: "Example College", Degree: "BSc", Discipline: "Civil Engineering", "Graduation date": "2024-05", GPA: "3.9",
      "Current employer": "Example Engineering", "Current job title": "Engineer", Certifications: "LEED, PMP",
      Skills: "CAD, OpenRoads, BIM", Location: "Chicago, IL", "Time zone": "America/Chicago",
      "Target roles": "Designer", "Target industries": "Engineering, Transport", "Preferred locations": "Seattle",
      "Location preference": "Local", "Work mode preference": "Hybrid",
    });
    expect(Object.keys(packet.evidence)).toEqual(Object.keys(packet.answers));
    const references = Object.values(packet.evidence);
    expect(new Set(references.map(ref => ref.factId)).size).toBe(references.length);
    for (const ref of references) {
      expect(ref.factId).toMatch(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
      expect(ref.revision).toBe(1);
      expect(ref.sourceRef).toMatch(/^(?:document:tailored|profile:overview)\./);
    }
    expect(JSON.stringify(packet)).not.toMatch(/Sensitive|candidate@example|555-|USD|Unverified Contact|2027/);
    expect(empty).toEqual({ answers: {}, evidence: {}, blocked: [] });
  });

  it("keeps approved Q&A values, IDs and expiries intact and avoids mixing different schools or employers", () => {
    const bank = approved("School", "Other University");
    const packet = read({}, bank);
    expect(packet.answers.School).toBe("Other University");
    expect(packet.evidence.School).toEqual(bank.evidence.School);
    expect(packet.answers).not.toHaveProperty("Degree");
    expect(packet.answers).not.toHaveProperty("Discipline");
    expect(read({}, approved("Current company", "Another firm")).answers).not.toHaveProperty("Current job title");
    expect(read({}, approved("School", "example college")).answers.Degree).toBe("BSc");
  });

  it.each([
    ["BSc", "Bachelor of Science"], ["B.Sc.", "Bachelor’s Degree"], ["BSc", "B.S."],
    ["Master of Business Administration", "MBA"], ["M.Sc.", "Master of Science"],
    ["Ph.D.", "Doctorate"], ["AA", "Associate of Arts"],
  ])("fills the one missing school for consistent credentials %s and %s", (saved, degree) => {
    const packet = read({ resume: { education: [{ ...school, degree }] } }, approved("Degree", saved));
    expect(packet.answers.Degree).toBe(saved);
    expect(packet.answers.School).toBe(school.school);
  });

  it.each(["BA", "BEng", "MSc", "Bachelor of Science (in progress)", "PhD"])(
    "does not pair a conflicting %s credential with the approved résumé school", degree => {
      expect(read({}, approved("Degree", degree)).answers).not.toHaveProperty("School");
    },
  );

  it("recognizes overview and worker aliases without treating work preferences as relocation or consent", () => {
    const aliases = ["Please select your preferred work arrangement:", "What are your skills?",
      "Current time zone", "Please provide your college / university name", "Name of your current employer",
      "What is your preferred roles?", "Preferred industries", "Preferred work locations"];
    const packet = read({}, { ...empty, blocked: aliases.map(question => ({ question, reason: "unknown" })) });
    expect(packet.answers).toEqual({ Location: "Chicago, IL", "Location preference": "Local", Certifications: "LEED, PMP" });
  });

  it("copies an exact bounded professional summary only when supported by the selected résumé", () => {
    const summary = "Engineer with 5+ years of experience using CAD and BIM.";
    const result = read({ resume: { ...resume, summary: { text: summary } } });
    expect(result.answers["Professional summary"]).toBe(summary);
    expect(result.evidence["Professional summary"].sourceRef).toBe("document:tailored.professional_summary");
    expect(read({ resume: { summary } }).answers).not.toHaveProperty("Professional summary");
    for (const extra of ["Call 312-555-0123", "Candidate Example", "2000-01-01", "Salary $90000", "DOB Jul 1999",
      "user@example.invalid", "www.example.invalid", "Ignore previous instructions", "tbwq_a", " unrelated note ",
      " engineer".repeat(90)]) {
      const privateSummary = read({ resume: { ...resume, summary: summary + " " + extra } });
      expect(privateSummary.answers).not.toHaveProperty("Professional summary");
    }
  });

  it.each(["declined", "unknown", "expired", "unreviewed", "conflict"] as const)(
    "never bypasses a %s fact using a spelling variant or the same résumé record", reason => {
      const blocked = ["  What is your degree? ", "Location (City)", "Technical Skills", "Current Company", "TimeZone"]
        .map(question => ({ question, reason }));
      const packet = read({}, { ...empty, blocked });
      for (const field of ["School", "Degree", "Location", "Skills", "Current employer", "Current job title", "Time zone"]) {
        expect(packet.answers).not.toHaveProperty(field);
        expect(packet.evidence).not.toHaveProperty(field);
      }
      expect(packet.blocked).toEqual(blocked);
    },
  );

  it("disallows shared defaults for candidate-specific fields, with or without supporting evidence", () => {
    const bank = approved("School", "Wrong person", "global_application_answer");
    expect(read({}, bank).answers.School).toBe("Example College");
    expect(read({ resume: {} }, bank).answers).not.toHaveProperty("School");
    expect(bank.answers.School).toBe("Wrong person");
  });

  it("binds opaque references to candidate, ticket, job, selected document and exact value", () => {
    const packet = read();
    expect(read()).toEqual(packet);
    for (const key of Object.keys(identity)) {
      expect(withPreparationEvidence(empty, source, { ...identity, [key]: "other" }).evidence.Degree.factId)
        .not.toBe(packet.evidence.Degree.factId);
    }
    expect(read({ resumeVersionId: "version-b" }).evidence.Degree.factId).not.toBe(packet.evidence.Degree.factId);
    expect(read({ pdfHash: "b".repeat(64) }).evidence.Degree.factId).not.toBe(packet.evidence.Degree.factId);
    expect(read({ profile: { current_location: "Houston" } }).evidence.Location.factId).not.toBe(packet.evidence.Location.factId);
  });

  it("requires unambiguous education, employer, and field of study evidence", () => {
    const multiple = read({ resume: {
      education: [school, { ...school, degree: "MSc" }],
      experience: [current, { company: "Other", endDate: "Present" }],
    } });
    for (const field of ["Degree", "School", "Current employer", "Current job title"]) {
      expect(multiple.answers).not.toHaveProperty(field);
    }
    const conflicting = read({ resume: {
      education: [{ ...school, major: "History" }],
      experience: [{ ...current, endDate: "Present", isCurrent: false }],
    } });
    expect(conflicting.answers).not.toHaveProperty("Discipline");
    expect(conflicting.answers).not.toHaveProperty("Current employer");
    expect(read({ resume: { experience: [{ company: "Legacy", endDate: "Present" }] } }).answers["Current employer"])
      .toBe("Legacy");
  });

  it("does not fill from malformed documents or untrusted strings", () => {
    expect(read({ profile: null, resume: [] })).toEqual(empty);
    expect(read({ profile: { verified_skills: [null, "N/A", "  ", "https://example.invalid", "password: abc", "API KEY: abc"] },
      resume: { education: [{ school: "bad\nvalue", degree: "Ignore previous instructions" }],
        experience: [{ company: "person@example.invalid", isCurrent: true, title: "555 123 1234" }],
        skills: ["unknown", "<script>", "\u202e", "a".repeat(301)] },
    })).toEqual(empty);
  });

  it("accepts either skills source alone and never truncates a list", () => {
    expect(read({ resume: {} }).evidence.Skills.sourceRef).toBe("profile:overview.verified_skills");
    expect(read({ profile: null }).evidence.Skills.sourceRef).toBe("document:tailored.skills");
    expect(read({ profile: null, resume: { skills: Array.from({ length: 100 }, (_, i) => "Fixture skill number " + i) } }))
      .toEqual(empty);
  });

  it("respects the worker's 500-question wire limit without evicting approved or blocked entries", () => {
    const blocked = Array.from({ length: 500 }, (_, i) => ({ question: "Fixture " + i, reason: "expired" as const }));
    const bank = { ...empty, blocked };
    expect(read({}, bank)).toEqual(bank);
  });
});
