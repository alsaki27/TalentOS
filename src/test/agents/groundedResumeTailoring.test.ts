import { describe, expect, it, vi } from "vitest";
import { prepareEvidenceStage, sendEvidenceTask } from "@/lib/ai/application-agents/evidencePipeline";
import { EVIDENCE_TAILORING_VERSION, readTailoringPosting } from "@/lib/ai/application-agents/resumeTailoring";
import { EVIDENCE_RESUME_STAGES } from "@/lib/ai/application-agents/workflowStages";
import { resumeDocumentText } from "@/lib/ai/application-agents/finalResumeScoring";
import type { AgentContext } from "@/lib/ai/application-agents/types";
import { studioDocumentToResumeData } from "@/lib/falood/studioDocumentToResumeData";

const detailed = [
  "Required qualifications:",
  "Use AutoCAD for engineering drawings.",
  "Review drainage plans against survey data.",
  "Geographic information systems for mapping utilities.",
  "Preferred skills: Revit.",
  "Benefits: free gym membership.",
].join("\n");
const short = "AutoCAD drawings.";
const originalBullet = "Drafted 12 grading drawings using AutoCAD.";
const tailoredBullet = "Using AutoCAD, drafted 12 grading drawings.";

function context(description: string, title = "CAD Technician"): AgentContext {
  return {
    applicationId: "app", candidateId: "person", evidenceTailoringVersion: EVIDENCE_TAILORING_VERSION,
    verifiedSkills: ["AutoCAD", "Revit"], sourceOfTruth: { confirmedSkills: ["GIS"], notesContext: "Internal QA note" },
    previousOutputs: {},
    evidence: [
      { id: "corroborated", title: "Drawings", description: originalBullet, relatedSkills: ["AutoCAD"], confidenceScore: 0.8, source: "manual" },
      { id: "unverified", title: "Unverified manager", description: "Led 40 engineers at an unrelated company", relatedSkills: ["Management"], confidenceScore: 1, source: "manual" },
    ],
    job: { id: "job", title, company: "Prospective employer", location: null, description, rawDescription: null,
      employmentType: null, seniorityLevel: null, salaryRange: null },
    baseResume: {
      id: "base", title: "Resume", skills: [], experience: [], education: [], certifications: [],
      content: {
        header: { fullName: "Example Candidate", email: "private@example.test" },
        template: "classic",
        summary: { text: "Engineering technician supporting utility projects." },
        skills: [{ name: "Technical", skills: ["AutoCAD", "GIS"] }],
        experience: [
          { title: "CAD Technician", company: "Original employer", startDate: "Jan 2020", endDate: "Jun 2024",
            description: "Maintained document registers. Reviewed drainage plans against survey data.",
            descriptionStyle: "italic",
            bullets: [{ text: originalBullet }, { text: "Mapped utilities using GIS." }, { text: "Filed drawing records." }] },
          { title: "Assistant", company: "Second employer", startDate: "Jul 2024", isCurrent: true,
            bullets: [{ text: "Logged weekly timesheets." }] },
        ],
        education: [{ degree: "Diploma", school: "Example College", graduationDate: "2019" }],
        certifications: [{ name: "Safety Fundamentals", issuer: "Issuer" }],
      },
    },
  };
}

describe("grounded tailoring through all five resume stages", () => {
  it.each([{ text: detailed, limited: false }, { text: short, limited: true }])(
    "generates verified summary and experience edits when limitedJobDetails=$limited", async ({ text, limited }) => {
      const ctx = context(text);
      const base = JSON.stringify(ctx.baseResume.content);
      const results: Record<string, any> = {};
      const forgeSend = vi.fn();
      const reviewCalls: string[] = [];

      for (const id of EVIDENCE_RESUME_STAGES) {
        const stage = await prepareEvidenceStage(id, ctx, 6000);
        const task = stage.providerTask ?? stage.task;
        let answer: unknown;
        if (task) {
          const payload = JSON.parse(task.body);
          expect(task.body).not.toMatch(/private@example|Internal QA note|Led 40 engineers|free gym/);
          if (id === "application_resume_forge") {
            expect(payload.requirements.length).toBeGreaterThan(0);
            expect(payload.edits.find((entry: any) => entry.id === "edit-b0.0")).toMatchObject({
              before: originalBullet, text: tailoredBullet, sources: ["b0.0", "evidence:corroborated"],
            });
            expect(task.body.length).toBeLessThan(6000);
            forgeSend.mockResolvedValue({
              stopReason: "end_turn",
              content: [{ type: "text", text: JSON.stringify({
                prioritize: ["b0.0"], editIds: ["summary-b0.0", "edit-b0.0", "forged-edit"],
                summary: "Led 40 engineers",
              }) }],
            });
            answer = await sendEvidenceTask(task, { send: forgeSend }, { max_output_tokens: 500 });
          } else if (id === "application_hiring_panel") {
            expect(payload.edits).toEqual(expect.arrayContaining([expect.objectContaining({
              id: "edit-b0.0", text: tailoredBullet, before: originalBullet,
            })]));
            expect(payload.limitedJobDetails).toBe(limited);
            answer = { atsScore: 7, recruiterScore: 8, roleFitScore: 7, risk: "clear", issues: [] };
          } else if (id === "application_opportunity_reviewer") {
            expect(payload.edits?.every((edit: any) => edit.target !== "summary" && edit.target !== "b0.0")).toBe(true);
            answer = { prioritize: [], editIds: limited ? [] : ["edit-p0", "edit-b0.1"] };
          } else {
            answer = { prioritize: [] };
          }
          if (id !== "application_resume_forge") {
            reviewCalls.push(id);
            const body = JSON.stringify(answer);
            answer = await sendEvidenceTask(task, { send: async () => ({
              stopReason: "end_turn", content: [{ type: "text", text: body }],
            }) }, {});
          }
        }
        const result: any = await stage.finish(answer);
        results[id] = result;
        const output = id === "application_resume_forge" ? result.draft : result;
        ctx.previousOutputs[id] = { data: output } as AgentContext["previousOutputs"][string];
      }

      expect(Object.keys(results)).toEqual(EVIDENCE_RESUME_STAGES);
      expect(forgeSend).toHaveBeenCalledTimes(1);
      expect(reviewCalls).toEqual(limited ? ["application_hiring_panel"]
        : ["application_hiring_panel", "application_opportunity_reviewer"]);
      expect(results.application_hiring_panel.atsScore).toBe(7);
      expect(results.application_final_polish.experience[0].bullets[0]).toBe(tailoredBullet);
      const release = results.application_release_editor;
      expect(release.tailoring).toMatchObject({ limitedJobDetails: limited, summaryUpdated: true });
      expect(release.tailoring.experienceEdits).toBe(limited ? 1 : 3);
      expect(release.studioDocument.summary.text).toContain(tailoredBullet);
      expect(release.studioDocument.experience[0]).toMatchObject({
        title: "CAD Technician", company: "Original employer", startDate: "Jan 2020", endDate: "Jun 2024",
      });
      expect(release.studioDocument.experience[0].bullets[0].text).toBe(tailoredBullet);
      expect(release.studioDocument.experience[1]).toMatchObject({ company: "Second employer", isCurrent: true });
      expect(release.studioDocument.certifications[0].name).toBe("Safety Fundamentals");
      expect(release.studioDocument.template).toBe("classic");
      expect(release.documentValidation.textOrderVerified).toBe(true);
      const opened = studioDocumentToResumeData(release.studioDocument);
      expect(opened.experience[0].descriptionStyle).toBe("italic");
      if (!limited) {
        expect(opened.experience[0].description).toBe("Reviewed drainage plans against survey data. Maintained document registers.");
        expect(opened.experience[0].bulletPoints.join(" ")).toMatch(/geographic information systems/i);
        expect(resumeDocumentText(release.studioDocument, true)).toContain(opened.experience[0].description);
      }
      expect(JSON.stringify(ctx.baseResume.content)).toBe(base);
      expect(JSON.stringify(release.studioDocument)).not.toMatch(/Led 40|Prospective employer|forged-edit/);
    }
  );

  it("uses fuller posting details from stored source fields and excludes staff notes", () => {
    const job = { ...context(short).job, description_text: short, raw_description: detailed, notes: "Staff-only comment" };
    const posting = readTailoringPosting(job);
    expect(posting.limited).toBe(false);
    expect(posting.lines).toContainEqual({ text: "Use AutoCAD for engineering drawings.", strength: "required" });
    expect(posting.lines.some(line => /free gym|Staff-only/.test(line.text))).toBe(false);
  });

  it("keeps absent summaries absent and uses the title when the posting has no details", async () => {
    const ctx = context("", "AutoCAD Technician");
    delete (ctx.baseResume.content as { summary?: unknown }).summary;
    const forge = await prepareEvidenceStage("application_resume_forge", ctx, 6000);
    expect(JSON.parse(forge.providerTask!.body).edits).toEqual([expect.objectContaining({ id: "edit-b0.0" })]);
    const result: any = await forge.finish({ prioritize: [], editIds: ["summary-b0.0", "edit-b0.0"] });
    expect(result.draft).toMatchObject({ summary: null, experience: [expect.objectContaining({ bullets: expect.arrayContaining([tailoredBullet]) }), expect.anything()] });
  });

  it("skips the Forge call if neither job details nor the title support a useful edit", async () => {
    const ctx = context("Commercial insurance underwriting and casualty claims.", "Underwriter");
    const forge = await prepareEvidenceStage("application_resume_forge", ctx, 6000);
    expect(forge.task).toBeNull();
    const result: any = await forge.finish();
    expect(result.draft.tailoringEdits).toEqual([]);
    expect(result.draft.experience[0].bullets[0]).toBe(originalBullet);
  });

  it("can highlight a verified skill in the summary without assigning it to a role", async () => {
    const ctx = context("Required: Revit.", "Building Technician");
    const forge = await prepareEvidenceStage("application_resume_forge", ctx, 6000);
    expect(JSON.parse(forge.providerTask!.body).edits).toEqual([
      expect.objectContaining({ id: "summary-skills", sources: ["base-summary", expect.stringMatching(/^s\d+$/)] }),
    ]);
    const result: any = await forge.finish({ prioritize: [], editIds: ["summary-skills"] });
    expect(result.draft.summary).toBe("Engineering technician supporting utility projects. Skills include Revit.");
    expect(JSON.stringify(result.draft.experience)).not.toContain("Revit");
  });

  it("leaves an ambiguous instrument and CAD currency attached to their original facts", async () => {
    const ctx = context("Computer-aided design and AutoCAD drawings. CAD budget tracking.");
    const base = ctx.baseResume.content as any;
    const ambiguous = "Drafted drawings for a team using AutoCAD.";
    const currency = "Tracked a 1000 CAD computer-aided design budget.";
    base.experience[0].bullets = [{ text: ambiguous }, { text: currency }];
    const stage = await prepareEvidenceStage("application_resume_forge", ctx, 6000);
    const result: any = await stage.finish({ prioritize: [], editIds: ["edit-b0.0", "edit-b0.1"] });
    expect(result.draft.experience[0].bullets).toEqual([ambiguous, currency]);
  });

  it.each([
    {
      posting: "AutoCAD drawings and utility layouts.",
      before: "Produced over 150 detailed engineering drawings using AutoCAD, including plan sets and utility layouts, while maintaining drafting standards.",
      after: "Using AutoCAD, produced over 150 detailed engineering drawings, including plan sets and utility layouts, while maintaining drafting standards.",
    },
    {
      posting: "Must develop REST APIs using NestJS and Node.js.",
      before: "Developed and maintained 10+ RESTful API endpoints and backend services using NestJS and Node.js, supporting core application functionality.",
      after: "Using NestJS and Node.js, developed and maintained 10+ RESTful API endpoints and backend services, supporting core application functionality.",
    },
  ])("preserves the complete quantified claim when emphasizing the tools", async ({ posting, before, after }) => {
    const ctx = context(posting, "");
    (ctx.baseResume.content as any).experience[0].bullets[0] = { text: before };
    const stage = await prepareEvidenceStage("application_resume_forge", ctx, 6000);
    const result: any = await stage.finish({ prioritize: [], editIds: ["edit-b0.0"] });
    expect(result.draft.experience[0].bullets[0]).toBe(after);
  });

  it("restores a flagged claim in Polish and prevents Opportunity and Release from reapplying it", async () => {
    const ctx = context(short);
    const forge = await prepareEvidenceStage("application_resume_forge", ctx, 6000);
    const draft: any = await forge.finish({ prioritize: [], editIds: ["edit-b0.0"] });
    ctx.previousOutputs.application_resume_forge = { data: draft.draft } as any;
    const panel = await prepareEvidenceStage("application_hiring_panel", ctx, 6000);
    ctx.previousOutputs.application_hiring_panel = { data: await panel.finish({
      atsScore: 7, recruiterScore: 7, roleFitScore: 7, risk: "unknown",
      issues: [{ evidenceId: "edit-b0.0", detail: "Verify the drawing attribution.", material: true }],
    }) } as any;
    const polish = await prepareEvidenceStage("application_final_polish", ctx, 6000);
    ctx.previousOutputs.application_final_polish = { data: await polish.finish() } as any;
    const opportunity = await prepareEvidenceStage("application_opportunity_reviewer", ctx, 6000);
    expect(opportunity.task?.body).not.toContain("edit-b0.0");
    ctx.previousOutputs.application_opportunity_reviewer = { data: { selected: [], tailoringEditIds: ["edit-b0.0"] } } as any;
    const release = await prepareEvidenceStage("application_release_editor", ctx, 6000);
    const result: any = await release.finish();
    expect(result.studioDocument.experience[0].bullets[0].text).toBe(originalBullet);
    expect(result.unresolvedWarnings).toContain("Verify the drawing attribution.");
    expect(result.exportReady).toBe(false);
  });

  it("recovers an offered Opportunity edit from the wrong array and ignores unknown IDs", async () => {
    const ctx = context(short);
    const base = ctx.baseResume.content as { summary?: unknown };
    delete base.summary;
    const reviewer = await prepareEvidenceStage("application_opportunity_reviewer", ctx, 6000);
    expect(reviewer.task).not.toBeNull();
    await expect(reviewer.finish({ prioritize: ["edit-b0.0", "not-offered"] })).resolves.toEqual({
      selected: [], skillCategories: [], tailoringEditIds: ["edit-b0.0"],
    });
    await expect(reviewer.finish()).resolves.toMatchObject({ tailoringEditIds: ["edit-b0.0"] });
    await expect(reviewer.finish({ editIds: ["not-offered"] })).resolves.toMatchObject({ tailoringEditIds: [] });
  });
});
