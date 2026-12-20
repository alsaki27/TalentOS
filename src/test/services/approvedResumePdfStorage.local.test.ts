import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const cloudflareMock = vi.hoisted(() => ({
  remoteEnabled: false,
  getContext: vi.fn(), put: vi.fn(), get: vi.fn(), remove: vi.fn(), list: vi.fn(),
}));
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    cloudflareMock.getContext();
    if (!cloudflareMock.remoteEnabled) throw new Error("No Cloudflare request context in local Node tests.");
    return { env: { RESUME_PDF_STAGING: { put: cloudflareMock.put, get: cloudflareMock.get,
      delete: cloudflareMock.remove, list: cloudflareMock.list } } };
  },
}));

import { listTemporaryResumePdfs, readTemporaryResumePdf, removeTemporaryResumePdf,
  saveTemporaryResumePdf, stagedResumePdfWritesEnabled } from "@/server/storage/approvedResumePdfStorage";

const workspace = path.resolve(process.cwd());
let storageRoot = "";
let outsideRoot = "";
let outsideWorkspaceRoot = "";
const pdf = new TextEncoder().encode("%PDF-1.7\nsynthetic resume fixture\n%%EOF\n");
const sha = () => createHash("sha256").update(pdf).digest("hex");
const simpleKey = () => `approved-resumes/${randomUUID()}.pdf`;

function setCompleteGates() {
  vi.stubEnv("TALENTOS_LOCAL_LAB_MODE","true");
  vi.stubEnv("AI_PROVIDER","mock");
  vi.stubEnv("TALENTOS_LOCAL_LAB_BASE_URL","http://127.0.0.1:3000");
  vi.stubEnv("TALENTOS_LOCAL_LAB_PDF_ROOT",storageRoot);
  vi.stubEnv("RESUME_PDF_STAGING_ENABLED","true");
}

async function ensureSafeTestDir(target: string) {
  const relative = path.relative(workspace,path.resolve(target));
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Refusing cleanup outside the test workspace.");
  await fs.rm(target,{recursive:true,force:true});
}

describe("local approved PDF staging gate", () => {
  beforeEach(async () => {
    cloudflareMock.remoteEnabled = false;
    vi.clearAllMocks();
    storageRoot = path.join(workspace,".local-lab-pdf-test",randomUUID());
    outsideRoot = path.join(workspace,".local-lab-pdf-test-outside",randomUUID());
    outsideWorkspaceRoot = path.resolve(workspace,"..","talentos-pdf-test-outside",randomUUID());
    await ensureSafeTestDir(storageRoot);
    vi.stubEnv("NODE_ENV","test");
    vi.stubEnv("TALENTOS_LOCAL_LAB_MODE","false");
    vi.stubEnv("AI_PROVIDER","mock");
    vi.stubEnv("TALENTOS_LOCAL_LAB_BASE_URL","http://127.0.0.1:3000");
    vi.stubEnv("TALENTOS_LOCAL_LAB_PDF_ROOT",storageRoot);
    vi.stubEnv("RESUME_PDF_STAGING_ENABLED","true");
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await ensureSafeTestDir(storageRoot);
    await ensureSafeTestDir(outsideRoot);
  });

  it("writes, lists, verifies and removes a synthetic PDF under the workspace root", async () => {
    setCompleteGates();
    expect(stagedResumePdfWritesEnabled()).toBe(true);
    const key = simpleKey();
    await saveTemporaryResumePdf(key,pdf,sha());
    expect(await readTemporaryResumePdf(key,sha())).toEqual(pdf);
    expect((await listTemporaryResumePdfs())?.objects.map(item => item.key)).toEqual([key]);
    await removeTemporaryResumePdf(key);
    await expect(readTemporaryResumePdf(key,sha())).rejects.toThrow(/not found/i);
  });

  it("rejects an acknowledged cloud write if the PDF cannot be read back unchanged", async () => {
    cloudflareMock.remoteEnabled = true;
    cloudflareMock.put.mockResolvedValue({ size: pdf.byteLength });
    const key = simpleKey();
    cloudflareMock.get.mockResolvedValueOnce(null);
    await expect(saveTemporaryResumePdf(key,pdf,sha())).rejects.toThrow(/not found/i);
    cloudflareMock.get.mockResolvedValueOnce({ arrayBuffer: async () => new Uint8Array(pdf.length).buffer });
    await expect(saveTemporaryResumePdf(key,pdf,sha())).rejects.toThrow(/checksum/i);
    cloudflareMock.get.mockResolvedValueOnce({ arrayBuffer: async () => pdf.buffer });
    await expect(saveTemporaryResumePdf(key,pdf,sha())).resolves.toBeUndefined();
  });

  it("never resolves or calls a mocked Cloudflare bucket in local-lab mode", async () => {
    cloudflareMock.remoteEnabled = true;
    setCompleteGates();
    await saveTemporaryResumePdf(simpleKey(),pdf,sha());
    expect(cloudflareMock.getContext).not.toHaveBeenCalled();
    expect(cloudflareMock.put).not.toHaveBeenCalled();
    expect(cloudflareMock.get).not.toHaveBeenCalled();
    expect(cloudflareMock.remove).not.toHaveBeenCalled();
    expect(cloudflareMock.list).not.toHaveBeenCalled();
  });

  it("uses bounded local storage when the production R2 switch is disabled", async () => {
    cloudflareMock.remoteEnabled = true;
    setCompleteGates();
    vi.stubEnv("RESUME_PDF_STAGING_ENABLED","false");
    expect(stagedResumePdfWritesEnabled()).toBe(true);
    const key = simpleKey();
    await saveTemporaryResumePdf(key,pdf,sha());
    expect(await readTemporaryResumePdf(key,sha())).toEqual(pdf);
    expect(cloudflareMock.getContext).not.toHaveBeenCalled();
    expect(cloudflareMock.put).not.toHaveBeenCalled();
    expect(cloudflareMock.get).not.toHaveBeenCalled();
  });

  it("rejects a stored file whose approved checksum differs", async () => {
    setCompleteGates();
    const key = simpleKey();
    await saveTemporaryResumePdf(key,pdf,sha());
    await expect(readTemporaryResumePdf(key,"0".repeat(64))).rejects.toThrow(/checksum/i);
  });

  it("rejects path traversal and symlink escapes", async () => {
    setCompleteGates();
    await expect(saveTemporaryResumePdf("approved-resumes/../../escape.pdf",pdf,sha())).rejects.toThrow(/key/i);
    await fs.mkdir(storageRoot,{recursive:true});
    await fs.mkdir(outsideRoot,{recursive:true});
    try {
      await fs.symlink(outsideRoot,path.join(storageRoot,"approved-resumes"),"junction");
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EPERM" || code === "EACCES" || code === "ENOTSUP") return;
      throw error;
    }
    await expect(saveTemporaryResumePdf(simpleKey(),pdf,sha())).rejects.toThrow(/symlink/i);
  });

  it("has no local fallback unless every gate is present and safe", () => {
    expect(stagedResumePdfWritesEnabled()).toBe(false);
    vi.stubEnv("TALENTOS_LOCAL_LAB_MODE","true");
    vi.stubEnv("AI_PROVIDER","glm");
    expect(() => stagedResumePdfWritesEnabled()).toThrow(/AI_PROVIDER/);
    vi.stubEnv("AI_PROVIDER","mock");
    vi.stubEnv("TALENTOS_LOCAL_LAB_BASE_URL","");
    expect(() => stagedResumePdfWritesEnabled()).toThrow(/loopback base URL/);
    vi.stubEnv("TALENTOS_LOCAL_LAB_BASE_URL","https://example.test");
    expect(() => stagedResumePdfWritesEnabled()).toThrow(/loopback/);
    vi.stubEnv("TALENTOS_LOCAL_LAB_BASE_URL","http://127.0.0.1:3000");
    vi.stubEnv("TALENTOS_LOCAL_LAB_PDF_ROOT",outsideWorkspaceRoot);
    expect(() => stagedResumePdfWritesEnabled()).toThrow(/child of the TalentOS workspace/);
  });
});
