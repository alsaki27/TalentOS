import { expect, it, vi } from "vitest";
import { exportResumeAsMarkdown } from "@/server/services/resumeExportService";
import { CERTIFICATION_SECTION_ID } from "@/components/falood/resumify/types/resume";

const mocks = vi.hoisted(() => ({
  findResumeVersionById: vi.fn(),
  execute: vi.fn(),
}));
vi.mock("@/server/repositories/applicationResumeVersionsRepository", () => ({ findResumeVersionById: mocks.findResumeVersionById }));
vi.mock("@/server/repositories/applicationResumeExportsRepository", () => ({
  createExport: vi.fn().mockResolvedValue({ id: "export" }),
  markExportFailed: vi.fn(),
}));
vi.mock("@/server/repositories/applicationsRepository", () => ({ findApplicationById: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ execute: mocks.execute, query: vi.fn() }));

it("exports saved dates and entries from a generated resume, respecting hidden fields", async () => {
  const content = {
    header: { fullName: "Example Person" },
    skills: [{ name: "Tooling", skills: ["Documentation"] }],
    experience: [],
    education: [],
    projects: [{
      title: "Sample project", dateMode: "end", startDate: "2020-03", endDate: "2024-05",
      description: "Project detail\nSecond detail", descriptionType: "bullets", bullets: [{ text: "Project detail\nSecond detail" }],
    }],
    customSections: [{
      id: "other", title: "Other experience", content: "Program volunteer", type: "paragraph",
      dateMode: "range", startDate: "2025-05", endDate: "2025-06",
    }],
    certificationEntries: [
      { id: "a", title: "Program certificate", description: "Exam passed", descriptionType: "bullets", dateMode: "none", endDate: "2026-02" },
      { id: "b", title: "Technical certificate", description: "", dateMode: "end", endDate: "2025-10" },
    ],
  };
  mocks.findResumeVersionById.mockResolvedValue({ content });
  const result = await exportResumeAsMarkdown("app-12345", "version", { includeProjects: true });
  const output = new TextDecoder().decode(result.buffer);
  expect(output).toContain("### Sample project\n*May 2024*\n- Project detail\n- Second detail");
  expect(output.split("Project detail")).toHaveLength(2);
  expect(output).toContain("## Other experience\n*May 2025 – Jun 2025*\nProgram volunteer");
  expect(output).toContain("### Program certificate\n- Exam passed");
  expect(output).toContain("### Technical certificate\n*Oct 2025*");
  expect(output).not.toMatch(/Mar 2020|Feb 2026/);
  expect(mocks.execute).toHaveBeenCalledWith(expect.stringContaining("file_size_bytes"), [result.buffer.length, "export"]);

  mocks.findResumeVersionById.mockResolvedValue({ content: {
    ...content, sections: [{ id: CERTIFICATION_SECTION_ID, title: "Certifications", visible: false, order: 6 }],
  } });
  const hidden = await exportResumeAsMarkdown("app-12345", "version");
  expect(new TextDecoder().decode(hidden.buffer)).not.toMatch(/Program certificate|Technical certificate|Oct 2025/);
});
