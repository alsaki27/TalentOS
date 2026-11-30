import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { INITIAL_RESUME_DATA, normalizeImportedResumeData } from "@/components/falood/resumify/utils/importedResumeData";
import { TEMPLATE_CONFIGS, type ResumeData } from "@/components/falood/resumify/types/resume";
import { ResumeTemplateSwitch } from "@/components/falood/resumify/components/preview/ResumeTemplateSwitch";
import { studioDocumentToResumeData } from "@/lib/falood/studioDocumentToResumeData";
import { mergeResumifyEditorIntoBaseResume, resumifyResumeDataToExportDocument } from "@/lib/falood/resumeDocumentAdapters";
import { finalResumeToStudioDocument } from "@/lib/ai/application-agents/finalResumeToStudioDocument";
import { customSectionDateLabel, projectDescriptionBullets } from "@/lib/falood/resumeSectionOptions";
import { renderResumePdfDoc } from "@/lib/falood/skarionPdfDocument";
import { buildResumeDocxDocument } from "@/lib/falood/docxExport";
import { Packer } from "docx";
import JSZip from "jszip";
import { CERTIFICATION_SECTION_ID } from "@/components/falood/resumify/types/resume";
import A4Preview from "@/components/resume/A4Preview";

function fixture(): ResumeData {
  return { ...structuredClone(INITIAL_RESUME_DATA),
    projects: [{ id: "project", title: "Reliable project", description: "- Delivered faster\n• Improved quality", technologies: ["TypeScript"], descriptionType: "bullets", placement: "left", liveUrl: "https://example.com", githubUrl: "https://github.com/example/project" }],
    customSections: [{ id: "credential", title: "Certification", type: "paragraph", content: "Verified credential", placement: "left", visible: true, order: 1, dateMode: "range", startDate: "2024-03", endDate: "2025-09" }],
    skills: { mode: "categorized", simple: [], categorized: Array.from({ length: 9 }, (_, index) => ({ id: `group-${index}`, name: `Category ${index + 1}`, skills: [`Skill ${index + 1}`] })) },
    sections: [{ id: "projects", title: "Projects", visible: true, order: 1 }, { id: "skills", title: "Skills", visible: true, order: 2 }, { id: "custom", title: "Custom sections", visible: true, order: 3 }],
  };
}
const html = (data: ResumeData) => renderToStaticMarkup(createElement(ResumeTemplateSwitch, { data }));

describe.each(TEMPLATE_CONFIGS)("New section options: $name", (template) => {
  it("places custom dates below the heading, follows the project date mode and shows the full certification list", () => {
    const data = { ...fixture(), template: template.id };
    data.projects[0] = { ...data.projects[0], dateMode: "end", startDate: "2020-02", endDate: "2021-05" };
    data.projects.push({ ...data.projects[0], id: "second-project", title: "Second Project", placement: "right", dateMode: "range", startDate: "2022-04", endDate: "2023-02" });
    data.certificationEntries = Array.from({ length: 12 }, (_, index) => ({
      id: String(index), title: `Credential #${index + 1};`, description: index === 0 ? "Verified one\nVerified two" : "",
      descriptionType: "bullets", placement: index % 2 ? "right" : "left",
      dateMode: index === 0 ? "end" : "none", endDate: index === 0 ? "2026-07" : "2026-11",
    }));
    const output = html(data);
    expect(output.indexOf("Mar 2024")).toBeGreaterThan(output.indexOf("Verified credential"));
    expect(output).toContain("May 2021");
    expect(output).toContain("Apr 2022 – Feb 2023");
    expect(output).not.toContain("Feb 2020");
    expect(output).toContain("Jul 2026");
    expect(output).not.toContain("Nov 2026");
    for (const entry of data.certificationEntries) expect(output.split(entry.title)).toHaveLength(2);
    expect(output).toContain("<li>Verified one</li>");
    expect(output).toContain("<li>Verified two</li>");
    if (["tech-sidebar", "modern-minimal", "creative-modern"].includes(template.id)) {
      expect(output).toMatch(/data-certification-column="left"[\s\S]*?Credential #1;[\s\S]*?data-certification-column="right"[\s\S]*?Credential #2;/);
    }
    data.projects[0].dateMode = "none";
    data.sections.push({ id: CERTIFICATION_SECTION_ID, title: "Certifications", visible: false, order: 7 });
    const hidden = html(data);
    expect(hidden).not.toContain("May 2021");
    expect(hidden).not.toContain("Credential #1;");
    expect(hidden).toContain("Apr 2022 – Feb 2023");
  });
  it("renders bullets, visible dates and all skill categories without duplicating projects", () => {
    const data = { ...fixture(), template: template.id };
    const before = JSON.stringify(data);
    const output = html(data);
    expect(output).toContain("<li>Delivered faster</li>");
    expect(output).toContain("<li>Improved quality</li>");
    expect(output).toContain("Mar 2024 – Sep 2025");
    expect(output.split("Reliable project")).toHaveLength(2);
    if (template.id !== "bjet-professional") expect(output).toMatch(/href="https:\/\/example\.com\/?"/);
    for (let index = 1; index <= 9; index++) {
      expect(output.toLowerCase()).toContain(`skill ${index}`);
      if (template.id !== "elegant-timeline") expect(output.toLowerCase()).toContain(`category ${index}`);
    }
    if (["tech-sidebar", "modern-minimal", "creative-modern"].includes(template.id)) expect(output).toContain('data-project-column="left"');
    expect(JSON.stringify(data)).toBe(before);
  });
  it("hides saved dates by default and supports end-month only", () => {
    const data = { ...fixture(), template: template.id };
    data.customSections[0].dateMode = undefined;
    expect(html(data)).not.toContain("Mar 2024");
    expect(html(data)).not.toContain("Sep 2025");
    data.customSections[0].dateMode = "end";
    expect(html(data)).toContain("Sep 2025");
    expect(html(data)).not.toContain("Mar 2024");
  });
});

it("round-trips optional presentation through native/canonical base and tailored documents", () => {
  const data = fixture();
  const snapshot = JSON.stringify(data);
  const base = mergeResumifyEditorIntoBaseResume({}, data);
  const canonical = resumifyResumeDataToExportDocument(data);
  const tailored = finalResumeToStudioDocument({ summary: null, experience: [], education: [], skills: [], certifications: [], projects: [{ name: "Reliable project", description: "New achievement\nAnother achievement", technologies: ["TypeScript"] }] }, base);
  for (const document of [base, canonical, tailored]) {
    const reopened = studioDocumentToResumeData(document);
    expect(reopened.customSections[0]).toMatchObject(data.customSections[0]);
    expect(reopened.projects[0]).toMatchObject({ descriptionType: "bullets", placement: "left", liveUrl: "https://example.com", githubUrl: "https://github.com/example/project" });
    expect(reopened.skills.categorized).toHaveLength(9);
  }
  expect(JSON.stringify(data)).toBe(snapshot);
});

it("matches AI project presentation by unique name rather than output order", () => {
  const base = fixture();
  base.projects.push({ id: "second", title: "Second project", description: "Paragraph", technologies: [], placement: "right", descriptionType: "paragraph" });
  const result = studioDocumentToResumeData(finalResumeToStudioDocument({ summary: null, experience: [], education: [], skills: [], certifications: [], projects: [
    { name: "Second project", description: "Second", technologies: [] }, { name: "Reliable project", description: "First", technologies: [] },
  ] }, base));
  expect(result.projects.map((project) => [project.placement, project.descriptionType])).toEqual([["right", "paragraph"], ["left", "bullets"]]);
});

it("exports opted-in dates and project bullets into PDF and DOCX", async () => {
  const data = fixture();
  data.certificationEntries = [
    { id: "cert", title: "Test graduate credential", description: "Document verification\nFinal assessment", descriptionType: "bullets",
      dateMode: "end", endDate: "2026-05" },
    { id: "hidden-date", title: "Another credential", description: "", dateMode: "none", endDate: "2026-11" },
  ];
  const canonical = resumifyResumeDataToExportDocument(data);
  const pdf = renderResumePdfDoc(canonical).output();
  expect(pdf).toContain("Delivered faster");
  expect(pdf).toContain("Sep 2025");
  const archive = await JSZip.loadAsync(await Packer.toBuffer(buildResumeDocxDocument(canonical)));
  const xml = await archive.file("word/document.xml")!.async("string");
  expect(xml).toContain("Delivered faster");
  expect(xml).toContain("Mar 2024 – Sep 2025");
  for (const output of [pdf, xml]) {
    expect(output).toContain("Test graduate credential");
    expect(output).toContain("Final assessment");
    expect(output).toContain("May 2026");
    expect(output).not.toContain("Nov 2026");
  }
});

it("reopens the saved certification list and renders it in the application version preview", () => {
  const base = fixture();
  base.certificationEntries = [
    { id: "cert", title: "Cloud Lab", description: "Lab assessment", descriptionType: "paragraph", dateMode: "end", endDate: "2025-10" },
  ];
  const saved = mergeResumifyEditorIntoBaseResume({}, base);
  // Simulate a provider that returns no credential list and drops the project.
  const final = finalResumeToStudioDocument({ summary: null, experience: [], education: [], skills: [], projects: [], certifications: [] }, saved);
  expect(studioDocumentToResumeData(final).certificationEntries).toEqual(base.certificationEntries);
  const preview = renderToStaticMarkup(createElement(A4Preview, { content: final }));
  expect(preview).toContain("Cloud Lab");
  expect(preview).toContain("Lab assessment");
  expect(preview).toContain("Oct 2025");
  expect(preview).toContain("Reliable project");
  expect(preview).toContain("Mar 2024 – Sep 2025");
  const removed = mergeResumifyEditorIntoBaseResume(saved, { ...base, certificationEntries: [] });
  expect(studioDocumentToResumeData(removed).certificationEntries).toEqual([]);
});

it("validates month ranges and preserves meaningful hyphens", () => {
  expect(customSectionDateLabel({ dateMode: "range", startDate: "2025-09", endDate: "2024-03" })).toBe("");
  expect(customSectionDateLabel({ dateMode: "end", endDate: "2025-13" })).toBe("");
  expect(projectDescriptionBullets("- Better\n• Faster\n-20% latency\n\n* Reliable")).toEqual(["Better", "Faster", "-20% latency", "Reliable"]);
});

it("reopens JSON without crashing on malformed certification entries", () => {
  const valid = { id: "credential", title: "Studio Certification", description: "", dateMode: "end", endDate: "2026-03" };
  const imported = normalizeImportedResumeData(JSON.parse(JSON.stringify({
    ...fixture(), certificationEntries: [null, { title: 123 }, valid],
  })));
  expect(imported.certificationEntries).toEqual([valid]);
  expect(html(imported)).toContain("Studio Certification");
  expect(html(imported)).toContain("Mar 2026");
});
