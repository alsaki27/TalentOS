import { createRequire } from "node:module";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalContent } from "@/lib/ai/application-agents/resumeReleasePdf";
import { sha256Hex } from "@/lib/sha256";
import type { ApplicationResumeExportRow } from "@/server/repositories/applicationResumeExportsRepository";
import { readApprovedResumePdf } from "@/server/services/approvedResumePdfDownload";
import { canRecoverApprovedStudioPdf } from "@/server/services/approvedStudioPdfRecovery";
import { StagedResumePdfMissingError, TEMPORARY_RESUME_PDF_PROVIDER } from "@/server/storage/approvedResumePdfStorage";

const fixture = vi.hoisted(() => ({
  db: null as null | {
    query: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }>;
    exec: (sql: string) => Promise<unknown>;
    close: () => Promise<void>;
  },
  render: vi.fn(),
  openItem: vi.fn(),
  download: vi.fn(),
  readTemporary: vi.fn(),
}));

vi.mock("@/server/db/neon", () => ({
  queryOne: async (sql: string, values?: unknown[]) => (await fixture.db!.query(sql, values)).rows[0] ?? null,
}));
vi.mock("@/server/services/studioResumePdf", () => ({ getStudioApprovalPdf: fixture.render }));
vi.mock("@/lib/integrations/sharepoint", () => ({
  openSharePointItem: fixture.openItem,
  downloadFromSharePoint: fixture.download,
}));
vi.mock("@/server/storage/approvedResumePdfStorage", async importOriginal => ({
  ...await importOriginal<typeof import("@/server/storage/approvedResumePdfStorage")>(),
  readTemporaryResumePdf: fixture.readTemporary,
}));

const pdf = new TextEncoder().encode("%PDF-1.4\nsynthetic approved résumé");
const content = { personalInfo: { fullName: "Synthetic Candidate" } };
const stage = "ready_for_application";
const approvedAt = "2026-12-07T08:00:00.123Z";
const localPostgres = process.env.RESUME_PIPELINE_PGLITE_PATH;

describe.skipIf(!localPostgres)("approved Studio PDF recovery with local PostgreSQL", () => {
  let approved: ApplicationResumeExportRow;
  let hashes: { contentHash: string; pdfHash: string };

  beforeAll(async () => {
    const { PGlite } = createRequire(import.meta.url)(localPostgres!);
    fixture.db = new PGlite();
    await fixture.db!.exec(`
      CREATE TABLE applications (
        id uuid PRIMARY KEY, candidate_id uuid, job_id uuid, ai_workflow_id uuid,
        tailored_resume_version_id uuid, application_stage text, ae_stage text,
        review_status text, ae_reviewed_at timestamptz, source_type text
      );
      CREATE TABLE application_ai_workflows (id uuid PRIMARY KEY, application_id uuid, status text, config_snapshot jsonb);
      CREATE TABLE application_resume_versions (
        id uuid PRIMARY KEY, application_id uuid, candidate_id uuid, job_id uuid, workflow_id uuid, status text,
        content jsonb, formatting jsonb, generated_text text, release_receipt jsonb
      );
      CREATE TABLE application_resume_exports (
        id uuid PRIMARY KEY, application_id uuid, resume_version_id uuid, status text, export_type text,
        content_sha256 text, file_size_bytes bigint, storage_provider text, storage_url text, file_path text,
        storage_item_id text
      );`);
    hashes = { contentHash: await sha256Hex(canonicalContent(content)), pdfHash: await sha256Hex(pdf) };
  });

  afterAll(async () => { await fixture.db?.close(); });

  beforeEach(async () => {
    vi.resetAllMocks();
    fixture.render.mockResolvedValue({ bytes: pdf, ...hashes });
    fixture.openItem.mockRejectedValue(new Error("SharePoint temporarily unavailable"));
    fixture.download.mockRejectedValue(new Error("SharePoint temporarily unavailable"));
    const app = crypto.randomUUID(), candidate = crypto.randomUUID(), job = crypto.randomUUID();
    const version = crypto.randomUUID(), workflow = crypto.randomUUID(), id = crypto.randomUUID(), reviewer = crypto.randomUUID();
    const db = fixture.db!;
    await db.query("INSERT INTO applications VALUES ($1,$2,$3,$4,$5,$6,$6,'approved',$7,'target_job')",
      [app, candidate, job, workflow, version, stage, approvedAt]);
    await db.query("INSERT INTO application_ai_workflows VALUES ($1,$2,'completed','{\"pipelineVariant\":\"resume_evidence_v2\"}')",
      [workflow, app]);
    await db.query(`INSERT INTO application_resume_versions
      VALUES ($1,$2,$3,$4,$5,'approved',$6,'{"pageCount":1}','Synthetic candidate',NULL)`,
      [version, app, candidate, job, workflow, JSON.stringify(content)]);
    await db.query(`UPDATE application_resume_versions AS v SET release_receipt=jsonb_build_object(
      'revision',v.id::text || ':' || encode(sha256(convert_to(jsonb_build_array(v.content, v.formatting, v.generated_text)::text, 'UTF8')), 'hex'),
      'exportId',$2::text,'pdfHash',$3::text,'contentHash',$4::text,'approvedBy',$5::text,'approvedAt',$6::text
    ) WHERE v.id=$1`, [version, id, hashes.pdfHash, hashes.contentHash, reviewer, approvedAt]);
    await db.query(`INSERT INTO application_resume_exports
      VALUES ($1,$2,$3,'created','pdf',$4,$5,'sharepoint','https://fixture.invalid/resume.pdf',NULL,'archived-item')`,
      [id, app, version, hashes.pdfHash, pdf.byteLength]);
    approved = {
      id, application_id: app, resume_version_id: version, export_type: "pdf", file_name: "Synthetic Candidate - Test.pdf",
      file_path: null, storage_provider: "sharepoint", storage_url: "https://fixture.invalid/resume.pdf", storage_item_id: "archived-item",
      file_size_bytes: pdf.byteLength, content_sha256: hashes.pdfHash, status: "created", error: null, created_by: reviewer, created_at: approvedAt,
    };
  });

  it("falls back to exact approved bytes after bounded SharePoint failure and accepts pg bigint strings", async () => {
    const bigintRecord = { ...approved, file_size_bytes: String(pdf.byteLength) } as unknown as ApplicationResumeExportRow;
    expect(await canRecoverApprovedStudioPdf(bigintRecord)).toBe(true);
    expect(await readApprovedResumePdf(bigintRecord, { allowStudioRecovery: true })).toEqual(pdf);
    expect(fixture.openItem).toHaveBeenCalledWith("archived-item", { signal: expect.any(AbortSignal) });
    expect(fixture.render).toHaveBeenCalledOnce();
    expect(fixture.render).toHaveBeenCalledWith(approved.resume_version_id, content);
  });

  it("respects the caller's opt-in and reads authoritative archive bytes first when available", async () => {
    await expect(readApprovedResumePdf(approved)).rejects.toThrow("SharePoint temporarily unavailable");
    fixture.openItem.mockResolvedValueOnce({ arrayBuffer: async () => pdf.buffer });
    expect(await readApprovedResumePdf(approved, { allowStudioRecovery: true })).toEqual(pdf);
    expect(fixture.render).not.toHaveBeenCalled();
  });

  it("uses the approval receipt when no storage pointer remains", async () => {
    await fixture.db!.query("UPDATE application_resume_exports SET storage_provider=NULL,storage_url=NULL,storage_item_id=NULL WHERE id=$1", [approved.id]);
    const missingArchive = { ...approved, storage_provider: null, storage_url: null, storage_item_id: null };
    expect(await readApprovedResumePdf(missingArchive, { allowStudioRecovery: true })).toEqual(pdf);
    expect(fixture.openItem).not.toHaveBeenCalled();
  });

  it("preserves the temporary-to-archive race for the same pinned export", async () => {
    fixture.readTemporary.mockRejectedValueOnce(new StagedResumePdfMissingError());
    fixture.openItem.mockResolvedValueOnce({ arrayBuffer: async () => pdf.buffer });
    const temporary = { ...approved, storage_provider: TEMPORARY_RESUME_PDF_PROVIDER, file_path: "approved-fixture" };
    expect(await readApprovedResumePdf(temporary)).toEqual(pdf);
    expect(fixture.openItem).toHaveBeenCalledOnce();
    expect(fixture.render).not.toHaveBeenCalled();
  });

  it.each([
    ["different selected résumé", "UPDATE applications SET tailored_resume_version_id=gen_random_uuid() WHERE id=$1", "application_id"],
    ["different candidate", "UPDATE applications SET candidate_id=gen_random_uuid() WHERE id=$1", "application_id"],
    ["different job", "UPDATE applications SET job_id=gen_random_uuid() WHERE id=$1", "application_id"],
    ["review is pending", "UPDATE applications SET review_status='pending' WHERE id=$1", "application_id"],
    ["application left an eligible stage", "UPDATE applications SET application_stage='ready_for_review' WHERE id=$1", "application_id"],
    ["no current review evidence", "UPDATE applications SET review_status='not_required',ae_reviewed_at=NULL WHERE id=$1", "application_id"],
    ["workflow was reopened", "UPDATE application_ai_workflows SET status='running' WHERE application_id=$1", "application_id"],
    ["legacy workflow", "UPDATE application_ai_workflows SET config_snapshot='{}' WHERE application_id=$1", "application_id"],
    ["different export receipt", "UPDATE application_resume_versions SET release_receipt=jsonb_set(release_receipt,'{exportId}',to_jsonb(gen_random_uuid())) WHERE id=$1", "resume_version_id"],
    ["saved résumé changed", "UPDATE application_resume_versions SET generated_text='Revised resume' WHERE id=$1", "resume_version_id"],
  ] as const)("refuses to render after %s", async (_description, sql, recordId) => {
    await fixture.db!.query(sql, [approved[recordId]]);
    expect(await canRecoverApprovedStudioPdf(approved)).toBe(false);
    await expect(readApprovedResumePdf(approved, { allowStudioRecovery: true })).rejects.toThrow("SharePoint temporarily unavailable");
    expect(fixture.render).not.toHaveBeenCalled();
  });

  it("rejects changed PDF bytes even when the renderer reports the approved hash", async () => {
    const changed = new Uint8Array(pdf);
    changed[changed.byteLength - 1] ^= 1;
    fixture.render.mockResolvedValueOnce({ bytes: changed, ...hashes });
    await expect(readApprovedResumePdf(approved, { allowStudioRecovery: true })).rejects.toThrow("could not reproduce the exact approved résumé PDF");
  });

  it("rejects a revision change during the Studio render", async () => {
    fixture.render.mockImplementationOnce(async () => {
      await fixture.db!.query("UPDATE application_resume_versions SET formatting='{\"pageCount\":2}' WHERE id=$1", [approved.resume_version_id]);
      return { bytes: pdf, ...hashes };
    });
    await expect(readApprovedResumePdf(approved, { allowStudioRecovery: true })).rejects.toThrow("changed during recovery");
  });
});
