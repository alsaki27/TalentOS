import { beforeEach, describe, expect, it, vi } from "vitest";
import { auditAndRepairResumeVersionIdentity } from "@/lib/ai/application-agents/postFinalizeIdentityAudit";

const db = vi.hoisted(() => ({ queryOne: vi.fn(), execute: vi.fn(), logActivity: vi.fn() }));
vi.mock("@/server/db/neon", () => ({ queryOne: db.queryOne, execute: db.execute }));
vi.mock("@/lib/activity", () => ({ logActivity: db.logActivity }));

beforeEach(() => {
  vi.resetAllMocks();
  db.execute.mockResolvedValue({ rowCount: 1 });
  db.logActivity.mockResolvedValue(undefined);
});

describe("final identity audit contact fields", () => {
  it.each(["", undefined, null, "https://www.linkedin.com/in/saved-profile"])(
    "uses the Studio LinkedIn field (%j) without restoring the older link",
    async linkedin => {
      const source = {
        header: { fullName: "Test Candidate", linkedin: "https://www.linkedin.com/in/old-profile" },
        personalInfo: { fullName: "Test Candidate", linkedin },
      };
      const content = {
        header: { fullName: "Test Candidate", linkedin: "https://www.linkedin.com/in/old-profile" },
        summary: { text: "Tailored summary" },
        experience: [{ title: "Analyst", bullets: [{ text: "Verified work" }] }],
      };
      db.queryOne.mockResolvedValueOnce({ content, base_resume_id: "base", application_id: "application" })
        .mockResolvedValueOnce({ content: source });
      const result = await auditAndRepairResumeVersionIdentity("version");
      expect(result).toMatchObject({ checked: true, changed: true });
      const saved = JSON.parse(db.execute.mock.calls[0][1][0]);
      expect(saved.header.linkedin).toBe(linkedin ?? "");
      expect(saved.summary).toEqual(content.summary);
      expect(saved.experience).toEqual(content.experience);
      expect(source.header.linkedin).toBe("https://www.linkedin.com/in/old-profile");
    },
  );

  it("keeps a legacy header link that matches the base resume", async () => {
    const content = { header: { fullName: "Test Candidate", linkedin: "https://www.linkedin.com/in/legacy-profile" } };
    db.queryOne.mockResolvedValueOnce({ content, base_resume_id: "base", application_id: "application" })
      .mockResolvedValueOnce({ content });
    expect(await auditAndRepairResumeVersionIdentity("version")).toMatchObject({ checked: true, changed: false });
    expect(db.execute).not.toHaveBeenCalled();
  });
});
