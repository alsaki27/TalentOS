import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/applications/[id]/resume-exports/[exportId]/download/route";

const mocks = vi.hoisted(() => ({
  requireCurrentUser: vi.fn(), hasRole: vi.fn(), findExportById: vi.fn(),
  canRecover: vi.fn(), legacyAllows: vi.fn(), readApproved: vi.fn(),
  findVersion: vi.fn(), downloadSharePoint: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  APPLICATION_WORKER_ROLES: ["admin", "application_engineer"],
  requireCurrentUser: mocks.requireCurrentUser,
  hasRole: mocks.hasRole,
}));
vi.mock("@/server/repositories/applicationResumeExportsRepository", () => ({ findExportById: mocks.findExportById }));
vi.mock("@/server/repositories/applicationResumeVersionsRepository", () => ({ findResumeVersionById: mocks.findVersion }));
vi.mock("@/lib/integrations/sharepoint", () => ({ downloadFromSharePoint: mocks.downloadSharePoint }));
vi.mock("@/server/services/resumeExportService", () => ({
  exportResumeAsDocx: vi.fn(), exportResumeAsPdf: vi.fn(), exportResumeAsMarkdown: vi.fn(),
}));
vi.mock("@/server/services/resumeEvidenceReleaseService", () => ({ evidenceResumeExportIsAllowed: mocks.legacyAllows }));
vi.mock("@/server/services/approvedResumePdfDownload", () => ({ readApprovedResumePdf: mocks.readApproved }));
vi.mock("@/server/services/approvedStudioPdfRecovery", () => ({ canRecoverApprovedStudioPdf: mocks.canRecover }));

const params = { id: "00000000-0000-4000-8000-000000000001", exportId: "00000000-0000-4000-8000-000000000002" };
const pdf = new TextEncoder().encode("%PDF-1.4\nfixture PDF\n%%EOF");
const exportRecord = {
  id: params.exportId, application_id: params.id, resume_version_id: "00000000-0000-4000-8000-000000000003",
  export_type: "pdf", status: "created", storage_provider: null, storage_url: null,
};
const request = () => new NextRequest("https://talentos.test/approved-pdf-fixture");

describe("staff approved Studio PDF download", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireCurrentUser.mockResolvedValue({ context: { profile: { role: "application_engineer" } }, response: null });
    mocks.hasRole.mockReturnValue(true);
    mocks.findExportById.mockResolvedValue(exportRecord);
    mocks.legacyAllows.mockResolvedValue(false);
  });

  it("serves the exact approved Studio PDF without a primary archive reference", async () => {
    mocks.canRecover.mockResolvedValue(true);
    mocks.readApproved.mockResolvedValue(pdf);
    const req = request();
    const response = await GET(req, { params });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Content-Type")).toBe("application/pdf");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(pdf);
    expect(mocks.readApproved).toHaveBeenCalledWith(exportRecord, { allowStudioRecovery: true, signal: req.signal });
    expect(mocks.findVersion).not.toHaveBeenCalled();
  });

  it("does not recover without the staff role or exact current approval", async () => {
    mocks.hasRole.mockReturnValueOnce(false);
    expect((await GET(request(), { params })).status).toBe(409);
    expect(mocks.canRecover).not.toHaveBeenCalled();
    mocks.canRecover.mockResolvedValue(false);
    expect((await GET(request(), { params })).status).toBe(409);
    expect(mocks.readApproved).not.toHaveBeenCalled();
    expect(mocks.findVersion).not.toHaveBeenCalled();
  });

  it("reports unavailable if the approved Studio bytes cannot be recovered", async () => {
    mocks.canRecover.mockResolvedValue(true);
    mocks.readApproved.mockRejectedValue(new Error("fixture checksum mismatch"));
    const response = await GET(request(), { params });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "The approved PDF could not be retrieved. Please retry the download." });
    expect(mocks.findVersion).not.toHaveBeenCalled();
  });

  it("keeps authorized legacy SharePoint downloads on the existing archive path", async () => {
    const archive = { ...exportRecord, storage_provider: "sharepoint",
      storage_url: "https://sharepoint.example.test/fixture.pdf", file_name: "fixture.pdf" };
    mocks.hasRole.mockReturnValue(false);
    mocks.findExportById.mockResolvedValue(archive);
    mocks.legacyAllows.mockResolvedValue(true);
    mocks.downloadSharePoint.mockResolvedValue({ buffer: Buffer.from(pdf) });
    const response = await GET(request(), { params });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="fixture.pdf"');
    expect(mocks.downloadSharePoint).toHaveBeenCalledWith(archive.storage_url);
    expect(mocks.readApproved).not.toHaveBeenCalled();
    expect(mocks.canRecover).not.toHaveBeenCalled();
  });
});
