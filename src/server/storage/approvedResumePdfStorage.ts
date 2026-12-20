import { getCloudflareContext } from "@opennextjs/cloudflare";
import { sha256Hex } from "@/lib/sha256";
import path from "node:path";

export const TEMPORARY_RESUME_PDF_PROVIDER = "approved_pdf_staging";

type TemporaryPdfBucket = {
  put(key: string, bytes: Uint8Array, options: {
    sha256: string;
    onlyIf: Headers;
    httpMetadata: { contentType: string };
  }): Promise<{ size: number } | null>;
  get(key: string): Promise<{ size: number; arrayBuffer(): Promise<ArrayBuffer> } | null>;
  delete(key: string): Promise<void>;
  list(options: { prefix: string; limit: number; cursor?: string }): Promise<{
    objects: Array<{ key: string; uploaded: Date }>; truncated: boolean; cursor?: string;
  }>;
};

type LocalPdfConfig = { root: string; workspace: string };
type LocalPdfObject = { size: number; arrayBuffer(): Promise<ArrayBuffer> };
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const SAFE_KEY = new RegExp(`^approved-resumes/(?:${UUID}\\.pdf|${UUID}/${UUID}/[a-f0-9]{64}/${UUID}\\.pdf)$`, "i");
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "[::1]"]);
const MAX_PDF_BYTES = 50 * 1024 * 1024;

function stagingBucket() {
  // Explicit local-lab mode must never resolve or call the Cloudflare binding,
  // even when this process inherits a remote preview binding.
  if (process.env.TALENTOS_LOCAL_LAB_MODE === "true") return undefined;
  try {
    const { env } = getCloudflareContext();
    return (env as { RESUME_PDF_STAGING?: TemporaryPdfBucket }).RESUME_PDF_STAGING;
  } catch {
    return undefined;
  }
}

/** Return local filesystem configuration only when all four explicit lab gates pass. */
function localPdfConfig(): LocalPdfConfig | null {
  if (process.env.TALENTOS_LOCAL_LAB_MODE !== "true") return null;
  if (process.env.NODE_ENV === "production" || process.env.AI_PROVIDER !== "mock") {
    throw new Error("Local PDF staging requires non-production local-lab mode and AI_PROVIDER=mock.");
  }
  let base: URL;
  try { base = new URL(process.env.TALENTOS_LOCAL_LAB_BASE_URL ?? ""); }
  catch { throw new Error("Local PDF staging requires a loopback base URL."); }
  if (base.protocol !== "http:" || !LOOPBACK_HOSTS.has(base.hostname) || base.username || base.password ||
      base.pathname !== "/" || base.search || base.hash) {
    throw new Error("Local PDF staging base URL must be plain HTTP on literal loopback.");
  }
  const configuredRoot = process.env.TALENTOS_LOCAL_LAB_PDF_ROOT?.trim();
  if (!configuredRoot) throw new Error("Local PDF staging requires TALENTOS_LOCAL_LAB_PDF_ROOT.");
  const workspace = path.resolve(process.cwd());
  const root = path.resolve(configuredRoot);
  const relative = path.relative(workspace,root);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Local PDF staging root must be a child of the TalentOS workspace.");
  }
  return { root,workspace };
}

export function stagedResumePdfWritesEnabled() {
  // Local-lab mode explicitly selects bounded filesystem staging. The production
  // R2 switch controls only the remote bucket path and must not disable this one.
  if (process.env.TALENTOS_LOCAL_LAB_MODE === "true") return localPdfConfig() !== null;
  if (process.env.RESUME_PDF_STAGING_ENABLED === "false") return false;
  if (stagingBucket()) return true;
  return localPdfConfig() !== null;
}

export class StagedResumePdfMissingError extends Error {}

export async function readTemporaryResumePdf(key: string, expectedHash?: string) {
  const bucket = stagingBucket();
  if (bucket) {
    const object = await bucket.get(key);
    if (!object) throw new StagedResumePdfMissingError("The temporary résumé PDF was not found.");
    const bytes = new Uint8Array(await object.arrayBuffer());
    if (expectedHash && await sha256Hex(bytes) !== expectedHash) throw new Error("The temporary PDF checksum does not match approval.");
    return bytes;
  }
  const config = localPdfConfig();
  if (!config) throw new Error("Temporary résumé storage is unavailable.");
  assertSafeKey(key);
  if (!isHash(expectedHash)) throw new Error("Local PDF reads require the approved SHA-256 hash.");
  const fs = await import("node:fs/promises");
  const file = await safeLocalFile(config,key,false);
  let bytes: Uint8Array;
  try { bytes = new Uint8Array(await fs.readFile(file)); }
  catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") throw new StagedResumePdfMissingError("The temporary résumé PDF was not found.");
    throw cause;
  }
  await validatePdfBytes(bytes,expectedHash);
  return bytes;
}

export async function saveTemporaryResumePdf(key: string, bytes: Uint8Array, sha256: string) {
  const bucket = stagingBucket();
  if (bucket) {
    const record = await bucket.put(key, bytes, {
      sha256, onlyIf: new Headers({ "If-None-Match": "*" }), httpMetadata: { contentType: "application/pdf" },
    });
    if (record && record.size !== bytes.byteLength) {
      throw new Error("The temporary PDF write did not store every byte.");
    }
    // A successful PUT alone does not prove that a later download can use this object.
    const stored = await readTemporaryResumePdf(key, sha256);
    if (stored.byteLength !== bytes.byteLength) throw new Error("The temporary PDF has a different size.");
    return;
  }
  const config = localPdfConfig();
  if (!config) throw new Error("Temporary résumé storage is unavailable.");
  assertSafeKey(key);
  await validatePdfBytes(bytes,sha256);
  const fs = await import("node:fs/promises");
  const file = await safeLocalFile(config,key,true);
  try {
    const handle = await fs.open(file,"wx",0o600);
    try { await handle.writeFile(bytes); await handle.sync(); }
    finally { await handle.close(); }
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
    const previous = await readTemporaryResumePdf(key,sha256);
    if (previous.byteLength !== bytes.byteLength) throw new Error("The temporary PDF has a different size.");
    return;
  }
  const stored = await fs.readFile(await safeLocalFile(config,key,false));
  await validatePdfBytes(new Uint8Array(stored),sha256);
}

export async function removeTemporaryResumePdf(key: string) {
  const bucket = stagingBucket();
  if (bucket) { await bucket.delete(key); return; }
  const config = localPdfConfig();
  if (!config) throw new Error("Temporary résumé storage is unavailable.");
  assertSafeKey(key);
  const fs = await import("node:fs/promises");
  const file = await safeLocalFile(config,key,false);
  await fs.unlink(file).catch(cause => { if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause; });
}

export async function listTemporaryResumePdfs(cursor?: string) {
  const bucket = stagingBucket();
  if (bucket) return bucket.list({ prefix: "approved-resumes/", limit: 250, cursor });
  const config = localPdfConfig();
  if (!config) return undefined;
  const fs = await import("node:fs/promises");
  await ensureRoot(config);
  const objects: Array<{ key: string; uploaded: Date }> = [];
  const visit = async (relative: string): Promise<void> => {
    const folder = path.join(config.root,relative);
    for (const entry of await fs.readdir(folder,{withFileTypes:true})) {
      if (entry.isSymbolicLink()) throw new Error("Local PDF storage does not allow symlinks.");
      const next = path.join(relative,entry.name);
      const full = path.join(config.root,next);
      await assertContainedPath(config,full);
      if (entry.isDirectory()) await visit(next);
      else if (entry.isFile()) {
        const key = next.replaceAll(path.sep,"/");
        if (!SAFE_KEY.test(key)) throw new Error("Unexpected file in local PDF staging root.");
        const stat = await fs.stat(full);
        objects.push({ key,uploaded:stat.mtime });
      }
    }
  };
  const base = await fs.readdir(config.root,{withFileTypes:true});
  for (const entry of base) {
    if (entry.isSymbolicLink()) throw new Error("Local PDF storage does not allow symlinks.");
    if (entry.isDirectory() && entry.name === "approved-resumes") await visit(entry.name);
    else if (entry.isDirectory()) throw new Error("Unexpected directory in local PDF staging root.");
    else if (entry.isFile()) {
      const key = `approved-resumes/${entry.name}`;
      if (!SAFE_KEY.test(key)) throw new Error("Unexpected file in local PDF staging root.");
      objects.push({ key,uploaded:(await fs.stat(path.join(config.root,entry.name))).mtime });
    }
  }
  objects.sort((a,b) => a.key.localeCompare(b.key));
  const after = cursor ? decodeCursor(cursor) : null;
  const filtered = after ? objects.filter(item => item.key > after) : objects;
  const page = filtered.slice(0,250);
  const truncated = filtered.length > page.length;
  return { objects:page,truncated,cursor:truncated ? encodeCursor(page.at(-1)!.key) : undefined };
}

function assertSafeKey(key: string): void {
  if (typeof key !== "string" || key.length > 300 || !SAFE_KEY.test(key) || key.includes("\\")) {
    throw new Error("Invalid staged PDF object key.");
  }
}

function isHash(value: unknown): value is string { return typeof value === "string" && /^[a-f0-9]{64}$/i.test(value); }

async function validatePdfBytes(bytes: Uint8Array, expectedHash: string): Promise<void> {
  if (!isHash(expectedHash) || bytes.byteLength < 8 || bytes.byteLength > MAX_PDF_BYTES ||
      new TextDecoder().decode(bytes.slice(0,5)) !== "%PDF-") throw new Error("The local staged object is not a valid bounded PDF.");
  if (await sha256Hex(bytes) !== expectedHash.toLowerCase()) throw new Error("The temporary PDF checksum does not match approval.");
}

async function ensureRoot(config: LocalPdfConfig): Promise<void> {
  const fs = await import("node:fs/promises");
  await fs.mkdir(config.root,{recursive:true,mode:0o700});
  const workspaceReal = await fs.realpath(config.workspace);
  const rootReal = await fs.realpath(config.root);
  if (!isInside(workspaceReal,rootReal)) throw new Error("Local PDF root resolves outside the TalentOS workspace.");
}

async function safeLocalFile(config: LocalPdfConfig,key: string,createParents: boolean): Promise<string> {
  assertSafeKey(key);
  const fs = await import("node:fs/promises");
  await ensureRoot(config);
  const segments = key.split("/");
  let current = config.root;
  for (const segment of segments.slice(0,-1)) {
    current = path.join(current,segment);
    if (createParents) await fs.mkdir(current,{mode:0o700}).catch(cause => {
      if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
    });
    try {
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error("Local PDF key contains a non-directory or symlink path.");
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "ENOENT" && !createParents) return path.join(current,segments.at(-1)!);
      throw cause;
    }
    await assertContainedPath(config,current);
  }
  const file = path.join(current,segments.at(-1)!);
  await assertContainedPath(config,file);
  try {
    const stat = await fs.lstat(file);
    if (stat.isSymbolicLink() || !stat.isFile()) throw new Error("Local PDF object is not a regular file.");
    await assertContainedPath(config,file,true);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
  }
  return file;
}

async function assertContainedPath(config: LocalPdfConfig,target: string,requireExists = false): Promise<void> {
  const fs = await import("node:fs/promises");
  const workspaceReal = await fs.realpath(config.workspace);
  const rootReal = await fs.realpath(config.root);
  if (!isInside(workspaceReal,rootReal)) throw new Error("Local PDF root resolves outside the TalentOS workspace.");
  const resolvedTarget = requireExists ? await fs.realpath(target) : path.resolve(target);
  if (!isInside(rootReal,resolvedTarget)) throw new Error("Local PDF path resolves outside the configured staging root.");
}

function isInside(root: string,targetPath: string): boolean {
  const relative = path.relative(root,targetPath);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function encodeCursor(value: string): string { return Buffer.from(value,"utf8").toString("base64url"); }
function decodeCursor(value: string): string | null {
  try { const key = Buffer.from(value,"base64url").toString("utf8"); return SAFE_KEY.test(key) ? key : null; }
  catch { return null; }
}
