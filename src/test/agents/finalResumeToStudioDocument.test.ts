import { describe, it, expect } from "vitest";
import { finalResumeToStudioDocument, type RenderableResumeContent } from "@/lib/ai/application-agents/finalResumeToStudioDocument";
import { mergeResumifyEditorIntoBaseResume } from "@/lib/falood/resumeDocumentAdapters";
import { studioDocumentToResumeData } from "@/lib/falood/studioDocumentToResumeData";
import { renderEvidenceReleasePdf } from "@/lib/ai/application-agents/resumeReleasePdf";
import { enforceExperienceIntegrity } from "@/lib/ai/application-agents/resumeIntegrity";
import { customSectionDateLabel } from "@/lib/falood/resumeSectionOptions";

const minimalFinal: RenderableResumeContent = {
  summary: "Tailored summary.",
  skills: [{ name: "Core", skills: ["AutoCAD"] } as any],
  experience: [
    { title: "Drafter", company: "Acme", location: "Erie, PA", startDate: "2020", endDate: "Present", bullets: ["Did the thing."] } as any,
  ],
  education: [{ degree: "B.S.", school: "State U", graduationDate: "2019" } as any],
  certifications: [],
  projects: [],
};

it.each(["Exact.Case@example.test", ""])("takes the email shown in the base editor (%j) through generation and reopening", (email) => {
  const base = {
    header: { fullName: "Test Candidate", email: "older@example.test" },
    personalInfo: { fullName: "Test Candidate", email },
  };
  expect(studioDocumentToResumeData(base).personalInfo.email).toBe(email);
  const generated = finalResumeToStudioDocument(minimalFinal, base);
  expect(generated.header.email).toBe(email);
  expect(studioDocumentToResumeData(generated).personalInfo.email).toBe(email);
});

it.each(["", undefined, null, "https://www.linkedin.com/in/saved-profile"])(
  "uses the saved Studio LinkedIn value (%j) through generation, PDF export and reopening",
  async (linkedin) => {
    const staleLink = "https://www.linkedin.com/in/old-profile";
    const base = {
      header: { fullName: "Test Candidate", linkedin: staleLink, phone: "Old phone" },
      personalInfo: { fullName: "Test Candidate", linkedin, phone: "Saved phone" },
    };
    const before = JSON.stringify(base);
    const expected = linkedin ?? "";
    const generated = finalResumeToStudioDocument(minimalFinal, base);
    expect(generated.header.linkedin ?? "").toBe(expected);
    expect(generated.header.phone).toBe("Saved phone");
    expect(studioDocumentToResumeData(generated).personalInfo.linkedin ?? "").toBe(expected);
    const pdf = new TextDecoder().decode((await renderEvidenceReleasePdf(generated, 2)).bytes);
    expect(pdf).not.toContain(staleLink);
    if (expected) expect(pdf).toContain(expected);
    expect(JSON.stringify(base)).toBe(before);
  },
);

it("preserves a saved LinkedIn link on older resumes that only have a header", () => {
  const base = { header: { fullName: "Test Candidate", linkedin: "https://www.linkedin.com/in/legacy-profile" } };
  const generated = finalResumeToStudioDocument(minimalFinal, base);
  expect(generated.header.linkedin).toBe(base.header.linkedin);
  expect(studioDocumentToResumeData(generated).personalInfo.linkedin).toBe(base.header.linkedin);
});

it("preserves each role's description style and each section's year through generation and reopening", async () => {
  const roles = [
    { title: "Designer", company: "Example", startDate: "2020", endDate: "2021", isCurrent: false, description: "Plain narrative", descriptionStyle: "normal", bullets: [] },
    { title: "Designer", company: "Example", startDate: "2022", isCurrent: true, description: "Bold narrative", descriptionStyle: "bold", bullets: [] },
    { title: "Analyst", company: "Example", startDate: "2023", isCurrent: true, description: "Italic narrative", descriptionStyle: "italic", bullets: [] },
  ];
  const base = {
    header: { fullName: "Test Candidate" },
    experience: roles,
    projects: [{ title: "Project fixture", description: "Built a prototype", dateMode: "year", year: "2017", endDate: "2018-04" }],
    certificationEntries: [{ id: "cert", title: "Certification fixture", description: "", dateMode: "year", year: "2019" }],
    customSections: [{ id: "extra", title: "Awards", content: "Award fixture", type: "paragraph", dateMode: "year", year: "2024" }],
  };
  const experience = enforceExperienceIntegrity([], roles);
  const final = finalResumeToStudioDocument({ ...minimalFinal, experience: [experience[2], experience[0], experience[1]] }, base);
  const editor = studioDocumentToResumeData(final);
  const reopened = studioDocumentToResumeData(JSON.parse(JSON.stringify(mergeResumifyEditorIntoBaseResume(final, editor))));
  expect(reopened.experience.map(({ current, description, descriptionStyle }) => ({ current, description, descriptionStyle }))).toEqual([
    { current: true, description: "Italic narrative", descriptionStyle: "italic" },
    { current: false, description: "Plain narrative", descriptionStyle: "normal" },
    { current: true, description: "Bold narrative", descriptionStyle: "bold" },
  ]);
  expect([...reopened.projects, ...reopened.certificationEntries!, ...reopened.customSections].map(customSectionDateLabel)).toEqual(["2017", "2019", "2024"]);
  expect(reopened.projects[0].endDate).toBe("2018-04");
  expect(customSectionDateLabel({ dateMode: "none", year: "2017" })).toBe("");
  expect(customSectionDateLabel({ dateMode: "year", year: "201" })).toBe("");
  const pdf = new TextDecoder("windows-1252").decode((await renderEvidenceReleasePdf(final, 2)).bytes);
  for (const text of ["Bold narrative", "Italic narrative", "Plain narrative", "2017", "2019", "2024"]) expect(pdf).toContain(text);
  expect(pdf.match(/Present/g)).toHaveLength(2);
});

it("carries saved base formatting and education through the generated Studio document", () => {
  const base = mergeResumifyEditorIntoBaseResume({ header: { fullName: "Test Candidate" } }, {
    personalInfo: { fullName: "Test Candidate", jobTitle: "Design Specialist" },
    template: "modern-minimal", pageFormat: "letter", fontSize: 11, titleSpacing: 0.25,
    experience: [{ id: "role", jobTitle: "Drafter", company: "Acme", current: false }],
    education: [{ id: "edu", degree: "B.S.", institution: "State U", graduationYear: "2019", gpa: "3.7/4.0" }],
    skills: { mode: "simple", simple: ["CAD"], categorized: [{ id: "unused", name: "Saved list", skills: ["Prior category"] }] },
    customSections: [{ id: "notes", title: "Notes", type: "paragraph", content: "First line\nSecond line", placement: "left", visible: true, order: 2 }],
  });
  const reopened = studioDocumentToResumeData(base);
  expect(reopened.personalInfo.jobTitle).toBe("Design Specialist");
  expect(reopened.experience[0].current).toBe(false);
  expect(reopened.skills).toMatchObject({ mode: "simple", simple: ["CAD"], categorized: [{ name: "Saved list" }] });
  const tailored = studioDocumentToResumeData(finalResumeToStudioDocument(minimalFinal, base));
  expect(tailored).toMatchObject({
    template: "modern-minimal", pageFormat: "letter", fontSize: 11, titleSpacing: 0.25,
    personalInfo: { jobTitle: "Design Specialist" },
    education: [{ gpa: "3.7/4.0" }],
    skills: { mode: "simple", simple: ["AutoCAD"] },
    customSections: [{ id: "notes", type: "paragraph", content: "First line\nSecond line", placement: "left", order: 2 }],
  });
});

describe("finalResumeToStudioDocument custom sections pass-through", () => {
  it.each([true, false])("respects saved certification visibility (%s) in the generated document and release PDF", async (visible) => {
    const base = {
      header: { fullName: "Test Candidate" },
      sections: [{ id: "certifications", title: "Certifications", visible, order: 1 }],
      certifications: ["LegacyCredential", { id: "cert-2", name: "StoredCredential", issuer: "Example", date: "2024" }],
      customSections: [
        { id: "award", title: "Awards", type: "paragraph", content: "SavedAward", visible: true },
        { id: "private", title: "Hidden", type: "bullets", content: "HiddenAward", visible: false },
      ],
    };
    const before = JSON.stringify(base);
    const final = finalResumeToStudioDocument({ ...minimalFinal, certifications: [] }, base);
    expect(final.certifications).toEqual([
      expect.objectContaining({ name: "LegacyCredential" }),
      { id: "cert-2", name: "StoredCredential", issuer: "Example", date: "2024" },
    ]);
    expect(studioDocumentToResumeData(final).customSections.map(s => s.content))
      .toEqual(studioDocumentToResumeData(base).customSections.filter(s => s.visible).map(s => s.content));
    const pdf = new TextDecoder().decode((await renderEvidenceReleasePdf(final, 2)).bytes);
    for (const text of ["LegacyCredential", "StoredCredential", "SavedAward"]) {
      expect(pdf.includes(text)).toBe(visible);
    }
    expect(pdf).not.toContain("HiddenAward");
    expect(JSON.stringify(base)).toBe(before);
  });

  it("carries Resumify-native shaped custom sections (content string) through unchanged", () => {
    const baseContent = {
      customSections: [
        { id: "cs1", title: "Languages", content: "English (native)\nSpanish (fluent)", type: "bullets", visible: true, order: 1 },
      ],
    };
    const doc = finalResumeToStudioDocument(minimalFinal, baseContent);
    expect(doc.customSections).toHaveLength(1);
    expect(doc.customSections![0].title).toBe("Languages");
    expect(doc.customSections![0].bullets.map((b) => b.text)).toEqual(["English (native)", "Spanish (fluent)"]);
  });

  it("carries canonical bullets-shaped custom sections through unchanged", () => {
    const baseContent = {
      customSections: [
        { id: "cs2", title: "Awards", bullets: [{ id: "b1", text: "Employee of the Year 2023" }] },
      ],
    };
    const doc = finalResumeToStudioDocument(minimalFinal, baseContent);
    expect(doc.customSections).toHaveLength(1);
    expect(doc.customSections![0].title).toBe("Awards");
    expect(doc.customSections![0].bullets.map((b) => b.text)).toEqual(["Employee of the Year 2023"]);
  });

  it("respects visible:false and drops hidden sections", () => {
    const baseContent = {
      customSections: [
        { id: "cs3", title: "Hidden", content: "should not appear", type: "paragraph", visible: false },
      ],
    };
    const doc = finalResumeToStudioDocument(minimalFinal, baseContent);
    expect(doc.customSections).toHaveLength(0);
  });

  it("drops empty/content-less sections instead of rendering a blank block", () => {
    const baseContent = { customSections: [{ id: "cs4", title: "Empty", content: "", bullets: [] }] };
    const doc = finalResumeToStudioDocument(minimalFinal, baseContent);
    expect(doc.customSections).toHaveLength(0);
  });

  it("handles a base resume with no customSections field at all", () => {
    const doc = finalResumeToStudioDocument(minimalFinal, {});
    expect(doc.customSections).toEqual([]);
  });

  it("a single 'paragraph' type section stays as one bullet, not split by newline", () => {
    const baseContent = {
      customSections: [{ id: "cs5", title: "Note", content: "Line one\nLine two", type: "paragraph", visible: true }],
    };
    const doc = finalResumeToStudioDocument(minimalFinal, baseContent);
    expect(doc.customSections![0].bullets).toHaveLength(1);
    expect(doc.customSections![0].bullets[0].text).toBe("Line one\nLine two");
  });
});
