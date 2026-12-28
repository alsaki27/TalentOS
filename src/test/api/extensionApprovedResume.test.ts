import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const { auth, queryOne, findExport, allowed, read, recover } = vi.hoisted(() => ({
  auth: vi.fn(), queryOne: vi.fn(), findExport: vi.fn(), allowed: vi.fn(), read: vi.fn(), recover: vi.fn(),
}));
vi.mock("@/lib/extensionAuth", () => ({
  authenticateExtension: auth,
  EXTENSION_SCOPES: { resumeRead: "extension:resume:read" },
  extensionError: (code: string, message: string, status: number) => NextResponse.json({ error: { code, message } }, { status }),
}));
vi.mock("@/server/db/neon", () => ({ queryOne }));
vi.mock("@/server/repositories/applicationsRepository", () => ({ APPROVED_RESUME_PDF_JOIN: "" }));
vi.mock("@/server/repositories/applicationResumeExportsRepository", () => ({ findExportById: findExport }));
vi.mock("@/server/services/resumeEvidenceReleaseService", () => ({ evidenceResumeExportIsAllowed: allowed }));
vi.mock("@/server/services/approvedResumePdfDownload", () => ({ readApprovedResumePdf: read }));
vi.mock("@/server/services/approvedStudioPdfRecovery", () => ({ canRecoverApprovedStudioPdf: recover }));

import { GET } from "@/app/api/extension/v1/approved-resume/route";

const APP = "11111111-1111-4111-8111-111111111111";
const call = (id = APP) => GET(new NextRequest(`https://talent.test/api/extension/v1/approved-resume?applicationId=${id}`));

describe("approved résumé download for API clients", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    auth.mockResolvedValue({ key: { id: "k", candidate_id: null } });
    queryOne.mockResolvedValue({ export_id: "x1", candidate_id: "c1" });
    findExport.mockResolvedValue({ id: "x1", resume_version_id: "v1", file_name: "Ada \"Résumé\".pdf" });
    recover.mockResolvedValue(false);
    allowed.mockResolvedValue(true);
    read.mockResolvedValue(new TextEncoder().encode("%PDF-1.7"));
  });

  it("returns the approved PDF bytes as a download", async () => {
    const response = await call();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toBe(`attachment; filename="Ada _Resume_.pdf"; filename*=UTF-8''Ada%20%22R%C3%A9sum%C3%A9%22.pdf`);
    expect(await response.text()).toBe("%PDF-1.7");
  });

  it("names the download after the candidate and company", async () => {
    queryOne.mockResolvedValueOnce({ export_id: "x1", candidate_id: "c1" }).mockResolvedValueOnce({ candidate: "ADA LOVELACE", company: "Acme" });
    const response = await call();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="Ada Lovelace - Acme.pdf"');
    expect(await response.text()).toBe("%PDF-1.7");
  });

  it("refuses a bad key before reading anything", async () => {
    auth.mockResolvedValue(NextResponse.json({}, { status: 401 }));
    expect((await call()).status).toBe(401);
    expect(queryOne).not.toHaveBeenCalled();
  });

  it("refuses bad ids, unknown tickets, other candidates and unapproved résumés", async () => {
    expect((await call("nope")).status).toBe(400);
    queryOne.mockResolvedValueOnce(null);
    expect((await call()).status).toBe(404);
    auth.mockResolvedValueOnce({ key: { id: "k", candidate_id: "someone-else" } });
    expect((await call()).status).toBe(403);
    queryOne.mockResolvedValueOnce({ export_id: null, candidate_id: "c1" });
    expect((await call()).status).toBe(404);
    allowed.mockResolvedValueOnce(false);
    expect((await call()).status).toBe(409);
    expect(read).not.toHaveBeenCalled();
  });

  it("does not leak storage errors", async () => {
    read.mockRejectedValue(new Error("SharePoint https://secret-url failed"));
    const response = await call();
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain("secret-url");
  });
});
