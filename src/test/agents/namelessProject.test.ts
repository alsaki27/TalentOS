import { Packer } from "docx";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { prepareEvidenceStage } from "@/lib/ai/application-agents/evidencePipeline";
import { finalResumeToStudioDocument } from "@/lib/ai/application-agents/finalResumeToStudioDocument";
import type { AgentContext } from "@/lib/ai/application-agents/types";
import { buildResumeDocxDocument } from "@/lib/falood/docxExport";
import { resumifyResumeDataToExportDocument } from "@/lib/falood/resumeDocumentAdapters";
import { projectHeading } from "@/lib/falood/resumeSectionOptions";
import { renderResumePdfDoc } from "@/lib/falood/skarionPdfDocument";
import { studioDocumentToResumeData } from "@/lib/falood/studioDocumentToResumeData";

const description = "Designed a rooftop solar array and sized its inverter.";

async function tailoredProjects(projects: unknown[]) {
  const content = {
    header: { fullName: "Example Candidate" }, summary: { text: "Engineering technician." }, projects,
    skills: [{ name: "Technical", skills: ["AutoCAD"] }],
    experience: [{ title: "CAD Technician", company: "Example", startDate: "2020", endDate: "2024", bullets: [{ text: "Drafted plans in AutoCAD." }] }],
  };
  const ctx = {
    applicationId: "app", candidateId: "person", verifiedSkills: [], sourceOfTruth: {}, previousOutputs: {}, evidence: [],
    job: { id: "job", title: "Underwriter", company: "Employer", location: null, description: "Commercial insurance underwriting and casualty claims.",
      rawDescription: null, employmentType: null, seniorityLevel: null, salaryRange: null },
    baseResume: { id: "base", title: "Resume", skills: [], experience: [], education: [], certifications: [], content },
  } as unknown as AgentContext;
  const stage = await prepareEvidenceStage("application_resume_forge", ctx, 6000);
  const result = await stage.finish(stage.task ? { prioritize: [], editIds: [] } : undefined) as any;
  return { content, projects: result.draft.projects };
}

describe("a base resume project without a name", () => {
  it.each([
    [{ name: "", description, technologies: ["PVsyst"] }, { name: "", description, technologies: ["PVsyst"] }],
    [{ name: "", title: "Solar array", description }, { name: "Solar array", description, technologies: [] }],
    [{ title: " ", bullets: [{ text: description }, "Checked shading."] }, { name: "", description: `${description}\nChecked shading.`, technologies: [] }],
  ])("keeps what it says through tailoring", async (project, expected) => {
    expect((await tailoredProjects([project])).projects).toEqual([expected]);
  });

  it("still drops a project with nothing in it", async () => {
    expect((await tailoredProjects([{ name: "", title: " ", description: "", technologies: [], bullets: [] }])).projects).toEqual([]);
  });

  it("prints the description in the PDF and Word files without an empty heading", async () => {
    const { content, projects } = await tailoredProjects([{ name: "", description }]);
    const final = finalResumeToStudioDocument({ summary: "Engineering technician.", skills: [], experience: [], education: [], certifications: [], projects }, content);
    const document = resumifyResumeDataToExportDocument(studioDocumentToResumeData(final));
    const pdf = renderResumePdfDoc(document).output();
    expect(pdf).toContain("Designed a rooftop solar array");
    const zip = await JSZip.loadAsync(await Packer.toBuffer(buildResumeDocxDocument(document)));
    const xml = await zip.file("word/document.xml")!.async("string");
    const lines = [...xml.matchAll(/<w:p>.*?<\/w:p>/gs)].map(([paragraph]) =>
      [...paragraph.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(match => match[1]).join("").toLowerCase());
    expect(lines[lines.indexOf("projects") + 1]).toBe(description.toLowerCase());
  });

  it("uses the tools as the heading when only the name is blank", () => {
    expect(projectHeading({ name: "Solar", technologies: ["PVsyst"] })).toBe("Solar (PVsyst)");
    expect(projectHeading({ name: " ", technologies: ["PVsyst"] })).toBe("PVsyst");
    expect(projectHeading({ name: "", technologies: [] })).toBe("");
  });
});
