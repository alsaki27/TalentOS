import { createRequire } from "node:module";
import { ticketResumeEvidence } from "@/server/services/ticketResumeEvidence";
import { recoverableStudioPdfSql } from "@/server/services/approvedStudioPdfRecovery";
import { readFile } from "node:fs/promises";
import { beforeAll, beforeEach, afterAll, vi, describe, it, expect } from "vitest";
import { sha256Hex } from "@/lib/sha256";
import { canonicalContent, renderEvidenceReleasePdf } from "@/lib/ai/application-agents/resumeReleasePdf";
import { approvedPdfDiagnosticMessages, recoverMissingApprovedPdf } from "@/server/services/recoverMissingApprovedPdf";
import { resetAiApplyActivity,routeAiApplyTicket } from "@/server/services/aiApplyRoutingService";

const fixture = vi.hoisted(() => ({
  db: null as null | {
    query: (sql: string, params?: unknown[]) => Promise<{rows: unknown[]}>;
    exec: (sql: string) => Promise<unknown>;
    close: () => Promise<void>;
  },
  render: vi.fn(), save: vi.fn(), remove: vi.fn(), read: vi.fn(),
}));
vi.mock("@/server/db/neon", () => ({
  queryOne: async (sql: string, params: unknown[]) => (await fixture.db!.query(sql, params)).rows[0] ?? null,
  sql: () => ({
    query: (text:string,values:unknown[]) => ({text,values}),
    transaction: async (statements:{text:string;values:unknown[]}[]) => {
      const result = [];
      await fixture.db!.exec("BEGIN");
      try {
        for (const s of statements) result.push((await fixture.db!.query(s.text,s.values)).rows);
        await fixture.db!.exec("COMMIT");
        return result;
      } catch (error) {await fixture.db!.exec("ROLLBACK");throw error;}
    },
  }),
}));
vi.mock("@/server/services/automationControls", () => ({
  isAutomationEffectiveCached: () => true,
  refreshAutomationSnapshot: async () => undefined,
  isAiApplyPaused: async () => false,
}));
vi.mock("@/server/services/aiApplyStaffNotifications", () => ({ deliverAiApplyStaffNotices: async () => undefined }));
vi.mock("@/server/services/aiApplyAgents/answerHandoff", () => ({ answerChecksEnabled: async () => false }));
vi.mock("@/server/services/aiApplyAgents/ticketEvents", () => ({
  isTicketEventRecordingAvailable: async () => false,
}));
vi.mock("@/server/services/studioResumePdf", () => ({ getStudioApprovalPdf: fixture.render }));
vi.mock("@/server/storage/approvedResumePdfStorage", () => ({
  saveTemporaryResumePdf: fixture.save, readTemporaryResumePdf: fixture.read,
  removeTemporaryResumePdf: fixture.remove, TEMPORARY_RESUME_PDF_PROVIDER: "approved_pdf_staging",
  stagedResumePdfWritesEnabled: () => true,
}));

const bytes = new TextEncoder().encode("%PDF-1.7\nSynthetic reviewed document");
const content = { header: { fullName: "Test Candidate" }, summary: { text: "Synthetic profile" } };
const local = process.env.RESUME_PIPELINE_PGLITE_PATH;
const app = crypto.randomUUID(), actor = crypto.randomUUID(), version = crypto.randomUUID(), workflow = crypto.randomUUID();
const candidate = crypto.randomUUID(), job = crypto.randomUUID(), originalExport = crypto.randomUUID();
const route = {
  decision: "WITH decision AS (SELECT $1::uuid AS id, $3::text AS reason, true AS ats)",
  params: [app, actor, "approved_pdf_unavailable"],
};

describe.skipIf(!local)("missing approved export recovery in isolated PostgreSQL", () => {
  const sql = (s: string, p?: unknown[]) => fixture.db!.query(s, p).then(r => r.rows);
  const recover = async () => await recoverMissingApprovedPdf(route) === "recovered";
  const existingExport = () => sql(`INSERT INTO application_resume_exports(
    id,application_id,resume_version_id,export_type,status,content_sha256,file_size_bytes,file_name)
    SELECT (release_receipt->>'exportId')::uuid,application_id,id,'pdf','created',release_receipt->>'pdfHash',$1,
      'App_100_J100_Synthetic.pdf' FROM application_resume_versions`,[bytes.byteLength]);
  async function legacyTiming() {
    await sql(`INSERT INTO application_resume_edit_events
      SELECT gen_random_uuid(),id,application_id,candidate_id,job_id,workflow_id,
        content,formatting,generated_text,updated_at FROM application_resume_versions`);
    await sql(`UPDATE application_resume_versions SET release_receipt=release_receipt-'revision'-'approvedAt',
      updated_at='2026-12-02T00:00:03Z'`);
  }
  async function readyReview(label?: string) {
    await sql(`UPDATE application_resume_versions SET formatting='{"lineHeight":1.00}'`);
    await sql(`UPDATE application_resume_versions v SET release_receipt=release_receipt||jsonb_build_object('revision',
      coalesce($1::text,v.id::text||':'||encode(sha256(convert_to(
        jsonb_build_array(v.content,v.formatting,v.generated_text)::text,'UTF8')),'hex')))`,[label??null]);
    await sql(`INSERT INTO application_stage_history SELECT gen_random_uuid(),id,'queue','ready_for_application',
      ae_reviewed_by_user_id,ae_reviewed_at FROM applications`);
    await sql(`INSERT INTO application_resume_ready_snapshots
      SELECT gen_random_uuid(),h.id,h.application_id,v.candidate_id,v.job_id,v.id,v.workflow_id,
        h.changed_by_user_id,v.content,v.formatting,v.generated_text,'captured',h.changed_at
      FROM application_stage_history h JOIN application_resume_versions v ON v.application_id=h.application_id`);
    // A JSON round trip removes numeric scale without changing any JSON value.
    await sql(`UPDATE application_resume_versions SET formatting='{"lineHeight":1}'`);
  }
  const snapshot = () => sql("SELECT * FROM application_resume_versions");
  async function p29Review(laterApproval=true, hasExport=false) {
    const digest=await sha256Hex('{"header": {"fullName": "Test Candidate"}, "summary": {"text": "Synthetic profile"}}');
    if (!hasExport) await existingExport();
    await readyReview(version+":"+digest);
    await sql("UPDATE application_resume_exports SET created_by=$1",[actor]);
    await sql(`UPDATE application_resume_versions SET release_receipt=release_receipt || $1::jsonb`,
      [JSON.stringify({contentHash:digest,command:"P29",automaticRefresh:false,
        metrics:{pageCount:1,pageFormat:"a4",identityVerified:true,horizontalOverflow:false}})]);
    if (laterApproval) await sql(`UPDATE applications SET review_status='approved',
      reviewed_by_user_id=gen_random_uuid(),reviewed_at=ae_reviewed_at + interval '6 hours'`);
  }
  async function studioReprint(hasExport=false) {
    await p29Review(true,hasExport);
    await sql("UPDATE candidates SET name='  TEST    CANDIDATE '");
    await sql("UPDATE application_resume_exports SET storage_provider='local',file_path='local-original.pdf'");
    const printed=new TextEncoder().encode("%PDF-1.7\nSeparate Studio print of unchanged approved content");
    const pdf={bytes:printed,pdfHash:await sha256Hex(printed),contentHash:await sha256Hex(canonicalContent(content)),
      metrics:{identityVerified:true,horizontalOverflow:false,pageCount:1,pageFormat:"a4"}};
    fixture.render.mockResolvedValue(pdf);
    fixture.read.mockResolvedValue(printed);
    return pdf;
  }
  const reprint = () => recoverMissingApprovedPdf({...route,reprint:true});
  const exported = () => sql("SELECT * FROM application_resume_exports");
  beforeAll(async () => {
    const { PGlite } = createRequire(import.meta.url)(local!);
    fixture.db = new PGlite();
    await fixture.db!.exec(`
      CREATE TABLE applications (id uuid PRIMARY KEY, candidate_id uuid, job_id uuid, ai_workflow_id uuid,
        tailored_resume_version_id uuid, application_stage text, ae_stage text, review_status text,
        ae_reviewed_by_user_id uuid, ae_reviewed_at timestamptz, applied_at timestamptz, ae_applied_at timestamptz,
        reviewed_by_user_id uuid, reviewed_at timestamptz);
      CREATE TABLE profiles(user_id uuid PRIMARY KEY, is_active boolean);
      CREATE TABLE candidates(id uuid PRIMARY KEY,name text);
      CREATE TABLE jobs(id uuid PRIMARY KEY,company text,title text);
      CREATE TABLE target_jobs(id uuid PRIMARY KEY,candidate_id uuid,job_id uuid);
      CREATE TABLE application_ai_workflows (id uuid PRIMARY KEY, application_id uuid, status text, config_snapshot jsonb);
      CREATE TABLE application_ai_artifacts(id uuid PRIMARY KEY, workflow_id uuid,automation_id text,data jsonb);
      CREATE TABLE application_ai_stage_runs(workflow_id uuid,output_artifact_id uuid,automation_id text,
        status text,attempt_number int,sequence_number int);
      CREATE TABLE application_resume_versions (id uuid PRIMARY KEY, application_id uuid, candidate_id uuid,
        job_id uuid, target_job_id uuid, workflow_id uuid, status text, content jsonb, formatting jsonb,
        generated_text text, release_receipt jsonb, updated_at timestamptz, pdf_refresh_state text);
      CREATE TABLE application_resume_edit_events (id uuid PRIMARY KEY,resume_version_id uuid,application_id uuid,
        candidate_id uuid,job_id uuid,workflow_id uuid,after_content jsonb,after_formatting jsonb,
        after_generated_text text,created_at timestamptz);
      CREATE TABLE application_stage_history (id uuid PRIMARY KEY,application_id uuid,source text,to_stage text,
        changed_by_user_id uuid,changed_at timestamptz);
      CREATE TABLE application_resume_ready_snapshots (id uuid PRIMARY KEY,stage_history_id uuid UNIQUE,
        application_id uuid,candidate_id uuid,job_id uuid,resume_version_id uuid,workflow_id uuid,reviewer_user_id uuid,
        resume_content jsonb,resume_formatting jsonb,generated_text text,capture_status text,captured_at timestamptz);
      CREATE TABLE application_resume_exports (id uuid PRIMARY KEY,application_id uuid,resume_version_id uuid,
        export_type text,file_name text,file_path text,storage_provider text,file_size_bytes int,status text,
        content_sha256 text,created_by uuid,candidate_name_snapshot text,company_name_snapshot text,
        job_title_snapshot text,pdf_archive_state text,updated_at timestamptz,storage_url text);
      CREATE TABLE application_resume_pdf_archive_jobs (export_id uuid PRIMARY KEY, temporary_key text, state text);
    `);
  });
  afterAll(async () => {await fixture.db?.close();});
  beforeEach(async () => {
    vi.resetAllMocks();
    const pdfHash = await sha256Hex(bytes), contentHash = await sha256Hex(canonicalContent(content));
    fixture.render.mockResolvedValue({ bytes, pdfHash, contentHash, metrics: {identityVerified:true, horizontalOverflow:false,pageCount:1} });
    fixture.read.mockResolvedValue(bytes);
    await fixture.db!.exec(`TRUNCATE applications, profiles, candidates, jobs, target_jobs, application_ai_workflows,
      application_resume_versions, application_resume_exports, application_resume_pdf_archive_jobs,
      application_ai_artifacts,application_ai_stage_runs,application_resume_edit_events,
      application_stage_history,application_resume_ready_snapshots CASCADE`);
    await sql("INSERT INTO profiles VALUES ($1,true)", [actor]);
    await sql("INSERT INTO candidates VALUES ($1,'Test Candidate')", [candidate]);
    await sql("INSERT INTO jobs VALUES ($1,'Synthetic Employer','Test')", [job]);
    await sql("INSERT INTO target_jobs VALUES ($1,$2,$1)", [job, candidate]);
    await sql(`INSERT INTO applications VALUES ($1,$2,$3,$4,$5,'ready_for_application',NULL,
      'not_required',$6,'2026-12-02',NULL,NULL)`, [app,candidate,job,workflow,version,actor]);
    await sql(`INSERT INTO application_ai_workflows VALUES ($1,$2,'completed','{"pipelineVariant":"resume_evidence_v2"}')`,
      [workflow,app]);
    await sql(`INSERT INTO application_resume_versions VALUES ($1,$2,$3,$4,$4,$5,'approved',$6,NULL,NULL,NULL,'2026-12-01',NULL)`,
      [version,app,candidate,job,workflow,JSON.stringify(content)]);
    await sql(`UPDATE application_resume_versions v SET release_receipt=jsonb_build_object(
      'revision',v.id::text || ':' || encode(sha256(convert_to(jsonb_build_array(v.content,v.formatting,v.generated_text)::text,'UTF8')),'hex'),
      'exportId',$1::text,'approvedBy',$2::text,'approvedAt','2026-12-02T00:00:00.000Z','pdfHash',$3::text,'contentHash',$4::text)`,
      [originalExport,actor,pdfHash,contentHash]);
  });
  it("explains a local ticket export without disclosing its name, path, document, reviewer or digest",async () => {
    await existingExport();
    await readyReview("command-29");
    await sql("UPDATE application_resume_exports SET storage_provider='local',file_path='X:/private/owner.pdf'");
    const detail = await ticketResumeEvidence(app, actor);
    expect(detail).toContain("matches the Ready snapshot");
    expect(detail).toContain("content checksum matches");
    expect(detail).toContain("local storage");
    expect(detail).toContain("external to Studio");
    for (const raw of [app,actor,version,"command-29","owner.pdf","Synthetic",await sha256Hex(bytes)]) {
      expect(detail).not.toContain(raw);
    }
    expect(await ticketResumeEvidence(app,crypto.randomUUID())).toBe("");
  });
  it("reports changed snapshot, no cross-ticket export and no diagnostic after application",async () => {
    await existingExport();
    await readyReview();
    await sql("UPDATE application_resume_versions SET generated_text='changed'");
    await sql("UPDATE application_resume_exports SET application_id=gen_random_uuid()");
    const detail = await ticketResumeEvidence(app,actor);
    expect(detail).toContain("differs from the Ready snapshot");
    expect(detail).toContain("original export is missing");
    await sql("UPDATE applications SET applied_at=now()");
    expect(await ticketResumeEvidence(app,actor)).toBe("");
  });
  it("restores only the receipt-pinned bytes and export ID, once and without changing approval", async () => {
    const before = await snapshot();
    expect(await recover()).toBe(true);
    expect(await recover()).toBe(false);
    expect(await exported()).toMatchObject([{id:originalExport, application_id:app, resume_version_id:version,
      content_sha256:await sha256Hex(bytes),file_size_bytes:bytes.byteLength,status:"created",storage_provider:"approved_pdf_staging"}]);
    expect(await sql("SELECT * FROM application_resume_pdf_archive_jobs")).toMatchObject([{export_id:originalExport,state:"pending"}]);
    expect(await snapshot()).toEqual(before);
    expect(fixture.render).toHaveBeenCalledOnce();
  });
  it.each([
    "UPDATE application_resume_versions SET status='draft'",
    "UPDATE application_resume_versions SET status='rejected'",
    "UPDATE application_resume_versions SET release_receipt=NULL",
    "UPDATE application_resume_versions SET job_id=gen_random_uuid()",
    "UPDATE application_resume_versions SET candidate_id=gen_random_uuid()",
    "UPDATE application_resume_versions SET formatting='{}'",
    "UPDATE application_resume_versions SET pdf_refresh_state='blocked'",
    "UPDATE application_ai_workflows SET status='running'",
    "UPDATE application_ai_workflows SET application_id=gen_random_uuid()",
    "UPDATE target_jobs SET job_id=gen_random_uuid()",
    "UPDATE applications SET review_status='changes_requested'",
    "UPDATE applications SET ae_reviewed_at=NULL",
    "UPDATE applications SET applied_at=now()",
    "INSERT INTO application_resume_exports(id,application_id,resume_version_id,export_type,status) SELECT gen_random_uuid(),application_id,id,'pdf','deleted' FROM application_resume_versions",
  ])("refuses a missing or stale prerequisite before rendering (%s)", async statement => {
    await sql(statement);
    expect(await recover()).toBe(false);
    expect(fixture.render).not.toHaveBeenCalled();
    expect(fixture.save).not.toHaveBeenCalled();
  });
  it("rejects changed bytes and changed content hashes", async () => {
    const rendered = await fixture.render();
    fixture.render.mockResolvedValueOnce({...rendered, bytes:new TextEncoder().encode("%PDF-changed")});
    expect(await recover()).toBe(false);
    fixture.render.mockResolvedValueOnce({...rendered, contentHash:"9".repeat(64)});
    expect(await recover()).toBe(false);
    expect(fixture.save).not.toHaveBeenCalled();
  });
  it("rejects a changed review while staging and discards the unused temporary file", async () => {
    fixture.save.mockImplementationOnce(() => sql("UPDATE applications SET ae_reviewed_at=now()"));
    expect(await recover()).toBe(false);
    expect(fixture.remove).toHaveBeenCalledOnce();
    expect(await exported()).toEqual([]);
  });
  it("restricts repair to a current PDF blocker on an ATS handoff", async () => {
    expect(await recoverMissingApprovedPdf({...route,params:[app,actor,"staff_handoff_changed"]})).toBe("missing_proof");
    expect(await recoverMissingApprovedPdf({...route,decision:route.decision.replace("true","false")})).toBe("missing_proof");
    expect(fixture.render).not.toHaveBeenCalled();
  });
  it.each([
    "UPDATE application_resume_exports SET file_size_bytes=NULL",
    "UPDATE application_resume_exports SET content_sha256=NULL",
    "UPDATE application_resume_versions SET release_receipt=release_receipt-'revision'",
    "UPDATE application_resume_versions SET release_receipt=release_receipt-'approvedAt'-'approvedBy'",
    "UPDATE application_resume_versions SET release_receipt=release_receipt-'contentHash'",
  ])("relinks identical bytes to the original export with independent proof (%s)", async statement => {
    await existingExport();
    await sql(statement);
    const before = await snapshot();
    expect(await recoverMissingApprovedPdf(route)).toBe("recovered");
    expect(await snapshot()).toEqual(before);
    expect(await exported()).toMatchObject([{id:originalExport,file_name:"App_100_J100_Synthetic.pdf",
      storage_provider:"approved_pdf_staging",file_size_bytes:bytes.byteLength,content_sha256:await sha256Hex(bytes)}]);
    expect(await recover()).toBe(false);
  });
  it.each([
    "UPDATE application_resume_exports SET file_size_bytes=1337",
    "UPDATE application_resume_exports SET content_sha256=repeat('9',64)",
    "UPDATE application_resume_exports SET storage_provider='sharepoint',storage_url='https://example.test/existing.pdf'",
    "UPDATE application_resume_exports SET status='deleted'",
    "UPDATE application_resume_exports SET application_id=gen_random_uuid()",
    "UPDATE application_resume_exports SET resume_version_id=gen_random_uuid()",
    "UPDATE application_resume_versions SET release_receipt=release_receipt-'revision'-'contentHash'",
    "UPDATE application_resume_versions SET release_receipt=release_receipt-'revision',updated_at=now()",
    "UPDATE application_resume_versions SET generated_text='changed'",
    "UPDATE application_resume_versions SET release_receipt=release_receipt-'revision',content='{}'",
    "UPDATE application_resume_versions SET release_receipt=release_receipt-'approvedBy'",
    "UPDATE application_resume_versions SET release_receipt=jsonb_set(release_receipt,'{approvedBy}','\"invalid\"')",
    "UPDATE application_resume_versions SET release_receipt=jsonb_set(release_receipt,'{approvedAt}','\"invalid\"')",
  ])("leaves a mismatched or stale existing export unchanged (%s)", async statement => {
    await existingExport();
    await sql(statement);
    if (statement.includes("-'approvedBy'")) await sql("UPDATE applications SET ae_reviewed_by_user_id=NULL");
    const before = await exported();
    expect(await recover()).toBe(false);
    expect(await exported()).toEqual(before);
    expect(fixture.save).not.toHaveBeenCalled();
  });
  it("does not expose a staged PDF when its storage readback failed verification", async () => {
    fixture.read.mockRejectedValueOnce(new Error("synthetic storage failure"));
    expect(await recoverMissingApprovedPdf(route)).toBe("storage_unavailable");
    expect(await exported()).toEqual([]);
    fixture.read.mockResolvedValueOnce(new TextEncoder().encode("%PDF-failed"));
    expect(await recoverMissingApprovedPdf(route)).toBe("storage_unavailable");
    expect(fixture.remove).toHaveBeenCalledOnce();
    expect(await exported()).toEqual([]);
  });
  it.each([
    ["UPDATE application_resume_versions SET release_receipt=NULL","receipt_missing"],
    ["UPDATE application_resume_versions SET release_receipt=jsonb_set(release_receipt,'{pdfHash}','\"invalid\"')","receipt_invalid"],
    ["UPDATE application_resume_versions SET candidate_id=gen_random_uuid()","version_mismatch"],
    ["UPDATE application_resume_versions SET formatting='{}'","ready_capture_missing"],
    ["UPDATE application_resume_versions SET pdf_refresh_state='pending'","refresh_incomplete"],
    ["UPDATE application_resume_exports SET id=gen_random_uuid()","export_missing"],
    ["UPDATE application_resume_exports SET status='deleted'","export_mismatch"],
    ["UPDATE application_resume_exports SET storage_provider='r2',file_path='synthetic.pdf'","archive_conflict"],
    ["UPDATE application_resume_versions SET release_receipt=release_receipt-'contentHash'-'revision'","artifact_missing"],
    ["UPDATE application_resume_versions SET release_receipt=release_receipt-'approvedAt',updated_at=now()","review_unverified"],
  ] as const)("reports only a sanitized failure category for a guarded read (%s)",async (statement,code) => {
    await existingExport();
    await sql(statement);
    expect(await recoverMissingApprovedPdf(route)).toBe(code);
    expect(approvedPdfDiagnosticMessages[code]).toBeTruthy();
    expect(await recoverMissingApprovedPdf({...route,params:[app,crypto.randomUUID(),"approved_pdf_unavailable"]})).toBe("missing_proof");
    expect(await recoverMissingApprovedPdf({...route,params:[app,actor,"staff_handoff_changed"]})).toBe("missing_proof");
    expect(fixture.render).not.toHaveBeenCalled();
    expect(fixture.save).not.toHaveBeenCalled();
  });
  it.each([
    "UPDATE applications SET ae_reviewed_by_user_id=gen_random_uuid()",
    "UPDATE application_resume_edit_events SET after_content='{}'",
    "UPDATE application_resume_edit_events SET after_formatting='{}'",
    "UPDATE application_resume_edit_events SET after_generated_text='different'",
    "UPDATE application_resume_edit_events SET workflow_id=gen_random_uuid()",
    "UPDATE application_resume_edit_events SET candidate_id=gen_random_uuid()",
    "UPDATE application_resume_edit_events SET job_id=gen_random_uuid()",
    "DELETE FROM application_resume_edit_events",
    "UPDATE application_resume_versions SET release_receipt=release_receipt-'contentHash'",
    "UPDATE application_resume_versions SET release_receipt=release_receipt||'{\"approvedAt\":null}'::jsonb",
    "UPDATE application_resume_exports SET file_size_bytes=NULL",
    "UPDATE application_resume_exports SET content_sha256=NULL",
    "INSERT INTO application_resume_edit_events SELECT gen_random_uuid(),resume_version_id,application_id,candidate_id,job_id,workflow_id,after_content,after_formatting,after_generated_text,now() FROM application_resume_edit_events",
  ])("rejects a historical release without exact review, audit, content and byte evidence (%s)",async statement => {
    await existingExport();
    await legacyTiming();
    await sql(statement);
    expect(await recover()).toBe(false);
    expect(fixture.render).not.toHaveBeenCalled();
    expect(fixture.save).not.toHaveBeenCalled();
  });
  it("requires identical content and PDF bytes on the historical approval path", async () => {
    await existingExport();
    await legacyTiming();
    const original = await fixture.render();
    fixture.render.mockResolvedValueOnce({...original,bytes:new Uint8Array(bytes).fill(0,7)});
    expect(await recoverMissingApprovedPdf(route)).toBe("pdf_changed");
    await sql("UPDATE application_resume_versions SET release_receipt=jsonb_set(release_receipt,'{contentHash}',to_jsonb(repeat('a',64)))");
    expect(await recoverMissingApprovedPdf(route)).toBe("content_changed");
    expect(fixture.save).not.toHaveBeenCalled();
  });
  it("keeps the release-pinned path available without an edit audit migration", async () => {
    await existingExport();
    const before = await snapshot();
    await legacyTiming();
    await sql("ALTER TABLE application_resume_edit_events RENAME TO missing_edit_events");
    try {
      expect(await recoverMissingApprovedPdf(route)).toBe("review_unverified");
      expect(fixture.save).not.toHaveBeenCalled();
      await sql("UPDATE application_resume_versions SET release_receipt=$1",[JSON.stringify((before[0] as {release_receipt:unknown}).release_receipt)]);
      expect(await recoverMissingApprovedPdf(route)).toBe("recovered");
    } finally {
      await sql("ALTER TABLE missing_edit_events RENAME TO application_resume_edit_events");
    }
  });
  it.each([true,false])("verifies P29's exact selected version and honors a separate approved ticket review (%s)",async later=>{
    await p29Review(later);
    const before=await snapshot(), ticket=await sql("SELECT * FROM applications");
    expect(await ticketResumeEvidence(app,actor)).toContain("P29 version and content checksum match");
    expect(await recoverMissingApprovedPdf(route)).toBe("recovered");
    expect(await snapshot()).toEqual(before);
    expect(await sql("SELECT * FROM applications")).toEqual(ticket);
    expect(await exported()).toMatchObject([{id:originalExport,resume_version_id:version,application_id:app,
      storage_provider:"approved_pdf_staging",content_sha256:await sha256Hex(bytes),file_size_bytes:bytes.byteLength}]);
  });
  it.each([
    ["UPDATE application_resume_exports SET created_by=gen_random_uuid()","p29_evidence"],
    ["UPDATE applications SET ae_reviewed_by_user_id=gen_random_uuid()","p29_evidence"],
    ["UPDATE applications SET ae_reviewed_at=ae_reviewed_at+interval '1 hour'","p29_evidence"],
    ["UPDATE applications SET reviewed_at=ae_reviewed_at-interval '1 day'","p29_evidence"],
    ["UPDATE applications SET reviewed_by_user_id=NULL","p29_evidence"],
    ["UPDATE application_resume_versions SET release_receipt=release_receipt-'metrics'","p29_evidence"],
    ["UPDATE application_resume_versions SET release_receipt=release_receipt-'command'","approval_actor_mismatch"],
    ["UPDATE application_resume_versions SET release_receipt=jsonb_set(release_receipt,'{approvedBy}',to_jsonb(gen_random_uuid()))","approval_actor_mismatch"],
    ["UPDATE application_resume_versions SET release_receipt=release_receipt||jsonb_build_object('revision',id::text||':'||repeat('b',64))","p29_evidence"],
    ["UPDATE application_resume_versions SET release_receipt=release_receipt||jsonb_build_object('revision',id::text||':'||repeat('b',64),'contentHash',repeat('b',64))","content_changed"],
    ["UPDATE application_resume_versions SET formatting='{}'","ready_values_changed"],
    ["UPDATE application_resume_versions SET generated_text='changed'","ready_values_changed"],
    ["UPDATE application_resume_ready_snapshots SET resume_version_id=gen_random_uuid()","ready_version_mismatch"],
    ["UPDATE application_resume_exports SET file_size_bytes=file_size_bytes+1","p29_original_needed"],
  ] as const)("rejects unverifiable P29 evidence (%s)",async(statement,code)=>{
    await p29Review();
    await sql(statement);
    expect(await recoverMissingApprovedPdf(route)).toBe(code);
    expect(fixture.save).not.toHaveBeenCalled();
  });
  it("requires the original P29 bytes even with verified contents, claimed PDF hash and size",async()=>{
    await p29Review();
    fixture.render.mockResolvedValueOnce({bytes:bytes.map((v,i)=>i===10?v+1:v),pdfHash:await sha256Hex(bytes),
      contentHash:await sha256Hex(canonicalContent(content)),metrics:{identityVerified:true,horizontalOverflow:false,pageCount:1}});
    expect(await recoverMissingApprovedPdf(route)).toBe("p29_original_needed");
    expect(fixture.save).not.toHaveBeenCalled();
  });
  it("uses the ordinary export if the explicit Studio print reproduced the original P29 bytes", async()=>{
    await p29Review();
    const before=await snapshot();
    fixture.render.mockResolvedValueOnce({bytes,contentHash:await sha256Hex(canonicalContent(content)),pdfHash:await sha256Hex(bytes),
      metrics:{identityVerified:true,horizontalOverflow:false,pageCount:1,pageFormat:"a4"}});
    expect(await reprint()).toBe("recovered");
    expect(await snapshot()).toEqual(before);
    expect(await exported()).toMatchObject([{id:originalExport,storage_provider:"approved_pdf_staging"}]);
    expect(await sql("SELECT export_id FROM application_resume_pdf_archive_jobs")).toEqual([{export_id:originalExport}]);
  });
  it("only reprints on explicit request and preserves the original P29 approval, export, ticket and snapshot",async()=>{
    const pdf=await studioReprint();
    const [original]=await exported(), [prior]=await snapshot() as {release_receipt:Record<string,unknown>}[];
    const ready=await sql("SELECT * FROM application_resume_ready_snapshots"), ticket=await sql("SELECT * FROM applications");
    const operator=crypto.randomUUID();
    await sql("INSERT INTO profiles VALUES ($1,true)",[operator]);
    expect(await recoverMissingApprovedPdf(route)).toBe("p29_original_needed");
    expect(fixture.save).not.toHaveBeenCalled();
    expect(await recoverMissingApprovedPdf({...route,params:[app,operator,"approved_pdf_unavailable"],reprint:true})).toBe("recovered");
    expect(fixture.render).toHaveBeenLastCalledWith(version,content);
    expect(await exported()).toContainEqual(original);
    const [stored]=await sql(`SELECT x.* FROM application_resume_exports x
      JOIN application_resume_versions v ON v.id=x.resume_version_id WHERE ${recoverableStudioPdfSql()}`) as {id:string;file_path:string}[];
    expect(stored.id).not.toBe(originalExport);
    expect(stored).toMatchObject({application_id:app,resume_version_id:version,content_sha256:pdf.pdfHash,
      file_size_bytes:pdf.bytes.length,created_by:operator,storage_provider:"approved_pdf_staging",pdf_archive_state:"pending"});
    expect(await sql("SELECT * FROM application_resume_pdf_archive_jobs")).toEqual([
      {export_id:stored.id,temporary_key:stored.file_path,state:"pending"}]);
    expect(await snapshot()).toEqual([{...prior,release_receipt:{
      originalReceipt:prior.release_receipt,command:"StudioP29Reprint",automaticRefresh:false,
      approvedBy:actor,approvedAt:prior.release_receipt.approvedAt,reprintedBy:operator,reprintedAt:expect.any(String),
      revision:expect.stringMatching(new RegExp("^"+version+":[a-f0-9]{64}$")),contentHash:pdf.contentHash,
      exportId:stored.id,pdfHash:pdf.pdfHash,byteLength:pdf.bytes.length,metrics:pdf.metrics}}]);
    expect(await sql("SELECT * FROM application_resume_ready_snapshots")).toEqual(ready);
    expect(await sql("SELECT * FROM applications")).toEqual(ticket);
    expect(await reprint()).toBe("archive_conflict");
    expect(fixture.save).toHaveBeenCalledOnce();
  });
  it("does not overwrite the existing export if its metadata changes during storage",async () => {
    await existingExport();
    fixture.save.mockImplementationOnce(() => sql("UPDATE application_resume_exports SET status='deleted'"));
    expect(await recoverMissingApprovedPdf(route)).toBe("ticket_changed");
    expect(await exported()).toMatchObject([{id:originalExport,status:"deleted",file_path:null}]);
    expect(fixture.remove).toHaveBeenCalledOnce();
  });
  it("rejects a separate print of an ordinary release, a non-PDF blocker or an inactive operator", async()=>{
    expect(await reprint()).toBe("reprint_not_eligible");
    await studioReprint();
    expect(await recoverMissingApprovedPdf({...route,params:[app,actor,"other"],reprint:true})).toBe("missing_proof");
    await sql("UPDATE profiles SET is_active=false");
    expect(await reprint()).toBe("missing_proof");
    expect(fixture.render).not.toHaveBeenCalled();
    expect(fixture.save).not.toHaveBeenCalled();
  });
  it.each([
    ["UPDATE candidates SET name='Test Candidate Jr'","reprint_identity"],
    ["UPDATE candidates SET name='  '","reprint_identity"],
    ["UPDATE application_resume_versions SET formatting='{}'","ready_values_changed"],
    ["UPDATE application_resume_ready_snapshots SET generated_text='different'","ready_values_changed"],
    ["UPDATE application_resume_exports SET storage_provider='r2'","archive_conflict"],
    ["UPDATE application_resume_exports SET created_by=gen_random_uuid()","p29_evidence"],
    ["UPDATE application_resume_versions SET release_receipt=release_receipt-'contentHash'","release_hash_missing"],
    ["UPDATE application_resume_versions SET release_receipt=release_receipt||jsonb_build_object('contentHash',repeat('a',64),'revision',id::text||':'||repeat('a',64))","content_changed"],
    ["UPDATE application_resume_exports SET content_sha256=repeat('b',64)","export_mismatch"],
  ] as const)("blocks an unverified P29 reprint before rendering (%s)",async(statement,reason)=>{
    await studioReprint();
    await sql(statement);
    const before=await snapshot(), original=await exported();
    expect(await reprint()).toBe(reason);
    expect(fixture.render).not.toHaveBeenCalled();
    expect(fixture.save).not.toHaveBeenCalled();
    expect(await snapshot()).toEqual(before);
    expect(await exported()).toEqual(original);
  });
  it("requires a verifiable one-page Studio reprint, canonical hash, intact bytes and identical storage readback",async()=>{
    const pdf=await studioReprint();
    const before=await snapshot(), original=await exported();
    for (const patch of [{identityVerified:false},{pageCount:2},{pageFormat:"letter"},{pageFormat:undefined},{horizontalOverflow:true}]) {
      fixture.render.mockResolvedValueOnce({...pdf,metrics:{...pdf.metrics,...patch}});
      expect(await reprint()).toBe("reprint_layout");
    }
    for (const patch of [{contentHash:"0".repeat(64)},{pdfHash:"0".repeat(64)},{bytes:new Uint8Array(2_000_000)},
      {bytes:new TextEncoder().encode("not a PDF")},{bytes:pdf.bytes.map((v,i)=>i===10?v+1:v)}]) {
      fixture.render.mockResolvedValueOnce({...pdf,...patch});
      expect(await reprint()).toBe("reprint_failed");
    }
    expect(fixture.save).not.toHaveBeenCalled();
    fixture.read.mockResolvedValueOnce(pdf.bytes.map((v,i)=>i===10?v+1:v));
    expect(await reprint()).toBe("storage_unavailable");
    expect(fixture.remove).toHaveBeenCalledOnce();
    expect(await snapshot()).toEqual(before);
    expect(await exported()).toEqual(original);
  });
  it.each([
    "UPDATE application_resume_exports SET file_path='another.pdf'",
    "UPDATE application_resume_exports SET file_size_bytes=file_size_bytes+1",
    "UPDATE application_resume_versions SET release_receipt=release_receipt||'{\"edited\":true}'::jsonb",
    "UPDATE application_resume_versions SET formatting='{}'",
    "UPDATE application_resume_ready_snapshots SET generated_text='different'",
    "UPDATE applications SET ae_reviewed_by_user_id=gen_random_uuid()",
    "UPDATE profiles SET is_active=false",
    "UPDATE candidates SET name='Different'",
    "INSERT INTO application_resume_pdf_archive_jobs SELECT id,'original-key','pending' FROM application_resume_exports",
  ])("rechecks the original release during reprint and discards a stale staged file (%s)",async statement=>{
    await studioReprint();
    fixture.save.mockImplementationOnce(()=>sql(statement));
    expect(await reprint()).toBe("ticket_changed");
    expect(await exported()).toHaveLength(1);
    expect(await snapshot()).toMatchObject([{release_receipt:{command:"P29",exportId:originalExport}}]);
    expect(fixture.remove).toHaveBeenCalledOnce();
  });
  it("rolls back both receipt and export if archive scheduling fails",async()=>{
    await studioReprint();
    const before=await snapshot(), original=await exported();
    await sql("ALTER TABLE application_resume_pdf_archive_jobs ADD CONSTRAINT reject_reprint CHECK (false)");
    try {
      await expect(reprint()).rejects.toThrow(/reject_reprint/);
      expect(await snapshot()).toEqual(before);
      expect(await exported()).toEqual(original);
    } finally {
      await sql("ALTER TABLE application_resume_pdf_archive_jobs DROP CONSTRAINT reject_reprint");
    }
  });
  it.each([undefined,"external-review-v1"])("restores only the reviewed ticket PDF with an immutable capture (%s)",async label => {
    await existingExport();
    await readyReview(label);
    const before = await snapshot();
    expect(await recoverMissingApprovedPdf(route)).toBe("recovered");
    expect(await snapshot()).toEqual(before);
    expect(await exported()).toMatchObject([{id:originalExport,resume_version_id:version,application_id:app,
      storage_provider:"approved_pdf_staging",content_sha256:await sha256Hex(bytes),file_size_bytes:bytes.byteLength}]);
    expect(fixture.save).toHaveBeenCalledOnce();
  });
  it.each([
    ["UPDATE application_resume_ready_snapshots SET capture_status='missing_resume_content'","ready_capture_missing"],
    ["UPDATE application_resume_ready_snapshots SET application_id=gen_random_uuid()","ready_version_mismatch"],
    ["UPDATE application_resume_ready_snapshots SET candidate_id=gen_random_uuid()","ready_version_mismatch"],
    ["UPDATE application_resume_ready_snapshots SET workflow_id=gen_random_uuid()","ready_version_mismatch"],
    ["UPDATE application_resume_ready_snapshots SET job_id=gen_random_uuid()","ready_version_mismatch"],
    ["UPDATE application_resume_ready_snapshots SET resume_version_id=gen_random_uuid()","ready_version_mismatch"],
    ["UPDATE application_resume_ready_snapshots SET reviewer_user_id=gen_random_uuid()","approval_actor_mismatch"],
    ["UPDATE application_resume_ready_snapshots SET reviewer_user_id=NULL","approval_actor_missing"],
    ["UPDATE application_resume_versions SET release_receipt=release_receipt-'approvedAt'","approval_time_missing"],
    ["UPDATE application_resume_versions SET release_receipt=release_receipt-'approvedBy'","approval_actor_missing"],
    ["UPDATE application_resume_versions SET release_receipt=release_receipt||'{\"approvedBy\":\"invalid\"}'","approval_actor_invalid"],
    ["UPDATE application_resume_versions SET release_receipt=release_receipt||'{\"approvedAt\":\"2026-18-49T00:00:00Z\"}'","approval_time_missing"],
    ["UPDATE application_resume_versions SET release_receipt=release_receipt-'contentHash'","release_hash_missing"],
    ["UPDATE application_resume_exports SET content_sha256=NULL","export_hash_missing"],
    ["UPDATE application_resume_exports SET file_size_bytes=NULL","export_size_missing"],
    ["UPDATE application_resume_versions SET content='{}'","ready_values_changed"],
    ["UPDATE application_resume_versions SET formatting='{}'","ready_values_changed"],
    ["UPDATE application_resume_versions SET generated_text='changed'","ready_values_changed"],
    ["UPDATE application_stage_history SET changed_by_user_id=gen_random_uuid()","approval_actor_mismatch"],
    ["UPDATE applications SET ae_reviewed_by_user_id=gen_random_uuid()","approval_actor_mismatch"],
    ["INSERT INTO application_stage_history SELECT gen_random_uuid(),application_id,source,to_stage,changed_by_user_id,now() FROM application_stage_history","ready_capture_missing"],
    ["INSERT INTO application_resume_edit_events SELECT gen_random_uuid(),id,application_id,candidate_id,job_id,workflow_id,content,formatting,generated_text,now() FROM application_resume_versions","ready_audit_changed"],
  ] as const)("rejects an incomplete or conflicting ready snapshot (%s)",async(statement,code) => {
    await existingExport();
    await readyReview("external-review-v1");
    await sql(statement);
    expect(await recoverMissingApprovedPdf(route)).toBe(code);
    expect(fixture.render).not.toHaveBeenCalled();
    expect(fixture.save).not.toHaveBeenCalled();
  });
  it.each([
    [version+":"+"b".repeat(64),"revision_mismatch"],
    [crypto.randomUUID()+":"+"b".repeat(64),"revision_wrong_version"],
    ["external:"+"b".repeat(64),"revision_nonstandard"],
    ["invalid label with spaces","revision_nonstandard"],
  ] as const)("rejects conflicting or malformed revision %s", async(label,code) => {
    await existingExport();
    await readyReview(label);
    expect(await recoverMissingApprovedPdf(route)).toBe(code);
    expect(fixture.render).not.toHaveBeenCalled();
    expect(fixture.save).not.toHaveBeenCalled();
  });
  it("locks the exact review again after staging",async () => {
    await existingExport();
    await readyReview();
    fixture.save.mockImplementationOnce(()=>sql("UPDATE application_resume_ready_snapshots SET id=gen_random_uuid()"));
    expect(await recoverMissingApprovedPdf(route)).toBe("ticket_changed");
    expect(fixture.remove).toHaveBeenCalledOnce();
    expect(await exported()).toMatchObject([{file_path:null}]);
  });
  it("keeps the ready path blocked when only the PDF hash, size or released content changed",async () => {
    await existingExport();
    await readyReview("external-review-v1");
    const original=await fixture.render();
    fixture.render.mockResolvedValueOnce({...original,bytes:new Uint8Array(bytes).fill(1,7)});
    expect(await recoverMissingApprovedPdf(route)).toBe("pdf_changed");
    await sql("UPDATE application_resume_exports SET file_size_bytes=888");
    expect(await recoverMissingApprovedPdf(route)).toBe("pdf_changed");
    await sql("UPDATE application_resume_versions SET release_receipt=jsonb_set(release_receipt,'{contentHash}',to_jsonb(repeat('b',64)))");
    expect(await recoverMissingApprovedPdf(route)).toBe("content_changed");
    expect(fixture.save).not.toHaveBeenCalled();
  });
  it("requires readable history before referencing the optional ready table",async () => {
    await existingExport();
    await readyReview("external-review-v1");
    await sql("ALTER TABLE application_resume_ready_snapshots RENAME TO missing_ready");
    try {
      expect(await recoverMissingApprovedPdf(route)).toBe("ready_history_unavailable");
      expect(fixture.render).not.toHaveBeenCalled();
    } finally {
      await sql("ALTER TABLE missing_ready RENAME TO application_resume_ready_snapshots");
    }
  });
  it("restores a historical approved export using the exact matched evidence PDF and unchanged release record", async () => {
    const studioDocument = {header:{fullName:"Test Candidate"},summary:"Synthetic profile.",experience:[],education:[],skills:[]};
    const pdf = await renderEvidenceReleasePdf(studioDocument,2);
    expect(pdf.passed).toBe(true);
    const artifact = {studioDocument, exportReady:true, documentValidation:{
      pdfHash:pdf.pdfHash, contentHash:pdf.contentHash, byteLength:pdf.bytes.byteLength,
      exportReady:true, textOrderVerified:pdf.textOrderVerified,
    }};
    const outputId = crypto.randomUUID();
    await sql("INSERT INTO application_ai_artifacts VALUES($1,$2,'application_release_editor',$3)",
      [outputId,workflow,JSON.stringify(artifact)]);
    await sql("INSERT INTO application_ai_stage_runs VALUES($1,$2,'application_release_editor','success',1,5)",[workflow,outputId]);
    await sql(`UPDATE application_resume_versions SET content=$1,release_receipt=$2`,
      [JSON.stringify(studioDocument),JSON.stringify({exportId:originalExport,pdfHash:pdf.pdfHash})]);
    await existingExport();
    await sql("UPDATE application_resume_exports SET file_size_bytes=$1",[pdf.bytes.byteLength]);
    const before = await snapshot();
    fixture.read.mockResolvedValueOnce(pdf.bytes);
    expect(await recoverMissingApprovedPdf(route)).toBe("recovered");
    expect(fixture.render).not.toHaveBeenCalled();
    expect(fixture.save).toHaveBeenCalledWith(expect.any(String),pdf.bytes,pdf.pdfHash);
    expect(await snapshot()).toEqual(before);
  });
  describe("real queue routing and reset SQL", () => {
    const origin = "https://job-boards.greenhouse.io";
    const event = crypto.randomUUID(), worker = crypto.randomUUID(), createdAt = "2026-12-03T00:00:00.000Z";
    beforeAll(async () => {
      vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true");
      vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
      vi.stubEnv("AI_APPLY_ROLLOUT","all");
      vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED","false");
      vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED","true");
      vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES",JSON.stringify([{origin,portal:"greenhouse"}]));
      await fixture.db!.exec(`
        ALTER TABLE candidates ADD COLUMN status text DEFAULT 'active',ADD COLUMN pipeline_stage text DEFAULT 'applying';
        ALTER TABLE jobs ADD COLUMN is_active boolean DEFAULT true, ADD COLUMN apply_url text DEFAULT '${origin}/test/jobs/123',
          ADD COLUMN source_url text, ADD COLUMN source text;
        ALTER TABLE applications ADD COLUMN status text DEFAULT 'ready_for_application',ADD COLUMN source_type text;
        ALTER TABLE application_resume_exports ADD COLUMN created_at timestamptz DEFAULT now();
      `);
      for (const migration of ["145_browser_worker_queue","152_ai_apply_queue_routing","153_browser_worker_submission_attempts",
        "154_browser_worker_working_hours","155_browser_worker_employer_receipts","165_ae_live_browser_handoff",
        "167_ats_preparation_worker_origins","170_parked_browser_handoffs"]) {
        await fixture.db!.exec(await readFile("sql/neon_fixes/"+migration+".sql","utf8"));
      }
      await sql(`INSERT INTO browser_worker_queue_workers(id,label,registered_by,credential_hash,advertised_candidate_ids,ats_preparation_origins)
        VALUES($1,'Synthetic worker',$2,repeat('a',64),ARRAY[$3]::uuid[],ARRAY[$4]::text[])`,[worker,actor,candidate,origin]);
    });
    afterAll(() => {vi.unstubAllEnvs();});
    beforeEach(async () => {
      await existingExport();
      await sql("UPDATE application_resume_versions SET release_receipt=release_receipt-'revision'");
    });
    async function block() {
      await sql(`INSERT INTO browser_worker_queue_handoffs(application_id,requested_by,reason,created_at)
        VALUES ($1,$2,'approved_pdf_unavailable',$3)`,[app,actor,createdAt]);
      await sql(`INSERT INTO browser_worker_queue_routing_events(id,application_id,requested_by,reason,created_at,idempotency_key)
        VALUES ($1,$2,$3,'approved_pdf_unavailable',$4,'original')`,[event,app,actor,createdAt]);
    }
    it("pins only the new Studio export when staff explicitly reprint one P29 handoff",async()=>{
      const pdf=await studioReprint(true);
      const result=await routeAiApplyTicket(app,actor,"print",worker,false,false,undefined,undefined,"ae",undefined,
        {manualSelection:true,reprint:true});
      expect(result).toMatchObject({status:"queued",reason:null});
      expect(await sql(`SELECT q.export_id,q.resume_version_id,q.content_sha256,q.byte_length
        FROM browser_worker_queue_jobs q JOIN application_resume_versions v ON v.id=q.resume_version_id
        WHERE q.export_id::text=v.release_receipt->>'exportId' AND q.export_id<>$1`,[originalExport])).toEqual([
          {export_id:expect.any(String),resume_version_id:version,content_sha256:pdf.pdfHash,byte_length:pdf.bytes.length}]);
      expect(await exported()).toHaveLength(2);
    });
    it.each([false,true])("repairs then pins the original PDF for a single handoff (manual=%s)",async manualSelection => {
      const result = await routeAiApplyTicket(app,actor,"handoff",worker,false,false,undefined,undefined,"ae",undefined,{manualSelection});
      expect(result).toMatchObject({status:"queued",reason:null});
      expect(await sql("SELECT export_id,content_sha256,byte_length FROM browser_worker_queue_jobs")).toEqual([
        {export_id:originalExport,content_sha256:await sha256Hex(bytes),byte_length:bytes.byteLength}]);
    });
    it("queues a legacy reviewed PDF on the normal route when only the receipt postdates the review",async () => {
      await legacyTiming();
      const before = await snapshot();
      const result = await routeAiApplyTicket(app,actor,"legacy",worker);
      expect(result).toMatchObject({status:"queued",reason:null});
      expect(await sql("SELECT resume_version_id,export_id,content_sha256,byte_length FROM browser_worker_queue_jobs")).toEqual([
        {resume_version_id:version,export_id:originalExport,content_sha256:await sha256Hex(bytes),byte_length:bytes.byteLength}]);
      expect(await snapshot()).toEqual(before);
      expect(fixture.save).toHaveBeenCalledOnce();
    });
    it("requeues the same ticket and version after the reviewed JSON lost only numeric scale",async () => {
      await readyReview();
      const before=await snapshot();
      const result=await routeAiApplyTicket(app,actor,"ready",worker);
      expect(result).toMatchObject({status:"queued",reason:null});
      expect(await sql(`SELECT v.release_receipt->>'revision'=v.id::text||':'||encode(sha256(convert_to(
        jsonb_build_array(v.content,v.formatting,v.generated_text)::text,'UTF8')),'hex') AS exact_pin
        FROM application_resume_versions v`)).toEqual([{exact_pin:true}]);
      expect(await sql("SELECT resume_version_id,export_id,content_sha256,byte_length FROM browser_worker_queue_jobs")).toEqual([
        {resume_version_id:version,export_id:originalExport,content_sha256:await sha256Hex(bytes),byte_length:bytes.byteLength}]);
      expect(await snapshot()).toEqual(before);
    });
    it("rechecks the exact previous handoff on Reset before returning it to the worker pool",async () => {
      await block();
      await expect(resetAiApplyActivity(app,actor,{runId:crypto.randomUUID(),createdAt})).rejects.toThrow(/changed/);
      expect(fixture.save).not.toHaveBeenCalled();
      expect(await resetAiApplyActivity(app,actor,{runId:event,createdAt})).toMatchObject({status:"queued",reason:null});
      expect(await sql("SELECT reason FROM browser_worker_queue_handoffs")).toEqual([{reason:"staff_reset_waiting_worker"}]);
      expect(fixture.save).toHaveBeenCalledOnce();
    });
    it("recovers on an explicit prerequisite retry",async () => {
      await block();
      const result=await routeAiApplyTicket(app,actor,"retry",null,false,false,{runId:event,reason:"approved_pdf_unavailable"});
      expect(result).toMatchObject({status:"queued",reason:null});
      expect(fixture.save).toHaveBeenCalledOnce();
    });
    it("requires the original worker, current snapshot and an actual restore before requeuing the same export",async () => {
      const first = await routeAiApplyTicket(app,actor,"initial",worker);
      expect(first.requestId).toBeTruthy();
      await sql(`UPDATE browser_worker_queue_jobs SET status='failed',completed_at=now(),result_hash=repeat('b',64),
        result='{"status":"failed","reason":"approved_pdf_unavailable"}' WHERE id=$1`,[first.requestId]);
      const retry = (pc=worker) => routeAiApplyTicket(app,actor,"retry",pc,false,false,{
        runId:first.requestId!, reason:"approved_pdf_unavailable",
      });
      fixture.save.mockClear();
      expect(await retry()).toMatchObject({reason:"staff_handoff_changed"});
      await sql("DELETE FROM application_resume_pdf_archive_jobs");
      await sql("UPDATE application_resume_exports SET storage_provider=NULL,file_path=NULL");
      expect(await retry(crypto.randomUUID())).toMatchObject({reason:"staff_handoff_changed"});
      await sql("UPDATE jobs SET title='Changed job'");
      expect(await retry()).toMatchObject({reason:"staff_handoff_changed"});
      await sql("UPDATE jobs SET title='Test'");
      expect(fixture.save).not.toHaveBeenCalled();
      expect(await retry()).toMatchObject({status:"queued",reason:null});
      expect(fixture.save).toHaveBeenCalledOnce();
      expect(await sql("SELECT export_id,worker_id FROM browser_worker_queue_jobs WHERE status='queued'"))
        .toEqual([{export_id:originalExport,worker_id:worker}]);
    });
    it("explains mismatched bytes on Reset and leaves the queue empty",async () => {
      await block();
      await sql("UPDATE application_resume_exports SET file_size_bytes=600");
      expect(await resetAiApplyActivity(app,actor,{runId:event,createdAt})).toMatchObject({
        status:"routing_blocked",reason:"approved_pdf_unavailable",error:expect.stringContaining("differs from the approved file")});
      expect(await sql("SELECT id FROM browser_worker_queue_jobs")).toEqual([]);
      expect(fixture.save).not.toHaveBeenCalled();
    });
  });
});
