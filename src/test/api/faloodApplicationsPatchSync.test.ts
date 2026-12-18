import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET, PATCH } from "@/app/api/falood/applications/route";
import { formatPageFitSummary } from "@/lib/scoreScale";
import { studioDocumentToResumeData } from "@/lib/falood/studioDocumentToResumeData";

const mocks = vi.hoisted(() => ({
  queryOne: vi.fn(),
  execute: vi.fn(),
  getCurrentUserContext: vi.fn(),
  measureResumePageFitMetrics: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentUserContext: mocks.getCurrentUserContext }));
vi.mock("@/server/db/neon", () => ({ queryOne: mocks.queryOne, execute: mocks.execute }));
vi.mock("@/server/lib/waitUntil", () => ({ backgroundDispatch: (promise: Promise<unknown>) => promise }));
vi.mock("@/lib/falood/resumePageFitMeasurement", () => ({
  measureResumePageFitMetrics: mocks.measureResumePageFitMetrics,
}));

const VERSION = "11111111-1111-1111-1111-111111111111";
const SESSION = "22222222-2222-2222-2222-222222222222";
const RESUME = {
  personalInfo: { fullName: "Test Candidate" },
  summary: "Revised summary",
  skills: { mode: "simple", simple: [], categorized: [] },
  pageFormat: "letter",
  fontSize: 10,
  projects: [{
    id: "project", title: "Example project", description: "One\nTwo", descriptionType: "bullets",
    placement: "left", dateMode: "end", startDate: "2023-04", endDate: "2024-06", technologies: [],
  }],
  customSections: [{
    id: "custom", title: "Community work", content: "Volunteer example", type: "paragraph",
    visible: true, order: 1, dateMode: "range", startDate: "2024-05", endDate: "2025-02",
  }],
  certificationEntries: [{
    id: "cert", title: "Example credential", description: "", placement: "right",
    dateMode: "none", endDate: "2025-10",
  }],
};
const EXISTING = { header: { fullName: "Test Candidate" }, formatting: { fontSize: 12 } };

function expectSavedOptions(raw: string) {
  const reopened = studioDocumentToResumeData(JSON.parse(raw));
  expect(reopened.projects).toMatchObject(RESUME.projects);
  expect(reopened.customSections).toMatchObject(RESUME.customSections);
  expect(reopened.certificationEntries).toEqual(RESUME.certificationEntries);
}

function patch(body: unknown) {
  return PATCH(new NextRequest(`https://talentos.test/api/falood/applications?id=${SESSION}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  }));
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getCurrentUserContext.mockResolvedValue({ profile: { user_id: "staff-id" } });
  mocks.queryOne.mockResolvedValueOnce({ id: VERSION, content: EXISTING })
    .mockResolvedValueOnce({ id: SESSION, name: `application_resume_version:${VERSION}`, resumeVersionId: VERSION });
});

describe("email from the selected base resume", () => {
  const sourceEmail = "Saved.Email@example.test";
  const oldResume = { ...RESUME, personalInfo: { ...RESUME.personalInfo, email: "old@example.test" } };

  it("uses the linked base for both a saved draft and its version previews", async () => {
    mocks.queryOne.mockReset()
      .mockResolvedValueOnce({
        id: SESSION,
        name: `application_resume_version:${VERSION}`,
        resumeData: JSON.stringify(oldResume),
        versions: JSON.stringify([{ id: "older", resumeData: oldResume }]),
      })
      .mockResolvedValueOnce({ content: { header: { email: sourceEmail } } });

    const response = await GET(new NextRequest(`https://talentos.test/api/falood/applications?id=${SESSION}`));
    expect(response.status).toBe(200);
    const updated = { ...oldResume, personalInfo: { ...oldResume.personalInfo, email: sourceEmail } };
    expect((await response.json()).data).toMatchObject({
      sourceEmail,
      resumeData: updated,
      versions: [{ id: "older", resumeData: updated }],
    });
    expect(mocks.queryOne.mock.calls[1][0]).toContain("br.id = rv.base_resume_id");
    expect(mocks.queryOne.mock.calls[1][1]).toEqual([VERSION]);
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it.each([sourceEmail, ""])("saves the exact base value (%j) in Studio and the application version", async email => {
    mocks.queryOne.mockReset()
      .mockResolvedValueOnce({ id: VERSION, content: EXISTING, base_content: { personalInfo: { email } } })
      .mockResolvedValueOnce({ id: SESSION, resumeVersionId: VERSION });

    const response = await patch({ resumeData: oldResume, pageUtilizations: [0.9] });
    expect(response.status).toBe(200);
    const [, parameters] = mocks.queryOne.mock.calls[1];
    expect(JSON.parse(parameters[0])).toMatchObject({ personalInfo: { email }, summary: RESUME.summary });
    expect(JSON.parse(parameters.at(-6))).toMatchObject({ header: { email }, summary: { text: RESUME.summary } });
  });
});

describe("saving page fit from a linked Tailor Studio", () => {
  it.each([
    [[0.83], "1 page · 83% filled"],
    [[0.98, 0.31], "2 pages · last page 31% filled · overflow"],
    [[0.98, 0.97, 0.19], "3 pages · last page 19% filled · overflow"],
  ])("commits the preview measurements with the saved content (%j)", async (fills, label) => {
    const response = await patch({ resumeData: RESUME, pageUtilizations: fills });
    expect(response.status).toBe(200);
    expect((await response.json()).data.resumeVersionId).toBe(VERSION);
    const [sql, parameters] = mocks.queryOne.mock.calls[1];
    expect(sql).toContain("WITH saved AS (UPDATE falood_saved_applications");
    expect(sql).toContain("UPDATE application_resume_versions");
    expect(sql).toContain("FROM saved");
    expect(parameters.slice(-3)).toEqual(["staff-id", "human_falood_studio_save", VERSION]);
    expect(JSON.parse(parameters.at(-6))).toMatchObject({ summary: { text: RESUME.summary }, formatting: EXISTING.formatting });
    expectSavedOptions(parameters.at(-6));
    const metrics = JSON.parse(parameters.at(-5));
    expect(metrics).toMatchObject({ pageCount: fills.length, pageUtilizations: fills, overflow: fills.length > 1 });
    expect(formatPageFitSummary(metrics)).toBe(label);
    expect(mocks.measureResumePageFitMetrics).not.toHaveBeenCalled();
  });

  it("clears the old badge when Studio sends an invalid measurement", async () => {
    const response = await patch({ resumeData: RESUME, pageUtilizations: [2] });
    expect(response.status).toBe(200);
    expect(mocks.measureResumePageFitMetrics).not.toHaveBeenCalled();
    const [, parameters] = mocks.queryOne.mock.calls[1];
    expect(parameters.slice(-5, -3)).toEqual([null, null]);
  });

  it("uses the existing PDF measurement for a legacy client", async () => {
    const legacy = { pageCount: 2, contentUtilization: 0.79, overflow: true };
    mocks.measureResumePageFitMetrics.mockReturnValue(legacy);
    expect((await patch({ resumeData: RESUME })).status).toBe(200);
    const [, parameters] = mocks.queryOne.mock.calls[1];
    expect(parameters.slice(-5, -3)).toEqual([JSON.stringify(legacy), 79]);
  });

  it("does not acknowledge a failed linked write", async () => {
    mocks.queryOne.mockReset().mockResolvedValueOnce({ id: VERSION, content: EXISTING })
      .mockRejectedValueOnce(new Error("write failed"));
    const response = await patch({ resumeData: RESUME, pageUtilizations: [0.9] });
    expect(response.status).toBe(500);
    expect((await response.json()).success).toBe(false);
    expect(mocks.queryOne).toHaveBeenCalledTimes(2);
  });

  it("commits the linked base resume before acknowledging Save", async () => {
    mocks.queryOne.mockReset().mockResolvedValueOnce({ id: VERSION, content: EXISTING, source: "base_resume" })
      .mockResolvedValueOnce({ id: SESSION, name: `base_resume:${VERSION}` });
    expect((await patch({ resumeData: RESUME, pageUtilizations: [0.9] })).status).toBe(200);
    const [sql, parameters] = mocks.queryOne.mock.calls[1];
    expect(sql).toContain("UPDATE base_resumes");
    expect(sql).toContain("AND EXISTS (SELECT 1 FROM synced)");
    expect(JSON.parse(parameters.at(-2))).toMatchObject({ summary: { text: RESUME.summary }, studioSkills: RESUME.skills });
    expectSavedOptions(parameters.at(-2));
    expect(mocks.measureResumePageFitMetrics).not.toHaveBeenCalled();
  });

  it.each(["", "https://www.linkedin.com/in/saved-profile"])(
    "keeps the linked base's native and legacy LinkedIn fields in sync (%j)",
    async linkedin => {
      const source = {
        ...RESUME,
        header: { fullName: "Test Candidate", linkedin: "https://www.linkedin.com/in/old-profile", importedTag: "keep" },
      };
      const edited = { ...RESUME, personalInfo: { ...RESUME.personalInfo, linkedin } };
      mocks.queryOne.mockReset()
        .mockResolvedValueOnce({ id: VERSION, content: source, source: "base_resume" })
        .mockResolvedValueOnce({ id: SESSION, name: `base_resume:${VERSION}` });
      expect((await patch({ resumeData: edited })).status).toBe(200);
      const [, parameters] = mocks.queryOne.mock.calls[1];
      const saved = JSON.parse(parameters.at(-2));
      expect(saved.header).toMatchObject({ linkedin, importedTag: "keep" });
      expect(saved.personalInfo.linkedin).toBe(linkedin);
      expect(saved.projects).toEqual(RESUME.projects);
      expect(saved.customSections).toEqual(RESUME.customSections);
    },
  );

  it("returns a conflict if the linked base write cannot be applied", async () => {
    mocks.queryOne.mockReset().mockResolvedValueOnce({ id: VERSION, content: EXISTING, source: "base_resume" })
      .mockResolvedValueOnce(null);
    expect((await patch({ resumeData: RESUME })).status).toBe(409);
  });

  it("leaves page fit alone for chat-only requests", async () => {
    mocks.queryOne.mockReset().mockResolvedValueOnce({ id: SESSION, name: `application_resume_version:${VERSION}` });
    expect((await patch({ chatHistory: [] })).status).toBe(200);
    expect(mocks.queryOne).toHaveBeenCalledTimes(1);
    expect(mocks.queryOne.mock.calls[0][0]).not.toContain("page_fit_metrics");
  });
});
