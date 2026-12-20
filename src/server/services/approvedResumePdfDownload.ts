import { openSharePointItem, downloadFromSharePoint } from "@/lib/integrations/sharepoint";
import { sha256Hex } from "@/lib/sha256";
import { findExportById, type ApplicationResumeExportRow } from "@/server/repositories/applicationResumeExportsRepository";
import {
  readTemporaryResumePdf, StagedResumePdfMissingError, TEMPORARY_RESUME_PDF_PROVIDER,
} from "@/server/storage/approvedResumePdfStorage";
import { getApprovedStudioPdfSnapshot, recoverApprovedStudioPdf } from "./approvedStudioPdfRecovery";

const sharePointRecoveryBudgetMs = 4_000;

// Approval retries must prove storage is readable without regenerating the PDF.
export async function verifyStoredResumePdf(record: ApplicationResumeExportRow) {
  const bytes = await readApprovedResumePdf(record);
  if (bytes.byteLength !== Number(record.file_size_bytes) ||
      new TextDecoder().decode(bytes.subarray(0,5)) !== "%PDF-") {
    throw new Error("The stored PDF does not match its approved size or format.");
  }
}

export async function readApprovedResumePdf(record: ApplicationResumeExportRow, options: {
  allowStudioRecovery?: boolean;
  signal?: AbortSignal;
} = {}): Promise<Uint8Array> {
  const hash = record.content_sha256;
  if (record.export_type !== "pdf" || record.status !== "created" || !hash) {
    throw new Error("The approved résumé PDF is unavailable.");
  }
  const { allowStudioRecovery, signal } = options;
  signal?.throwIfAborted();
  let storageError: unknown;
  if (record.storage_provider === TEMPORARY_RESUME_PDF_PROVIDER && record.file_path) {
    try {
      const bytes = await readTemporaryResumePdf(record.file_path, hash);
      signal?.throwIfAborted();
      return bytes;
    } catch (error) {
      signal?.throwIfAborted();
      storageError = error;
      if (error instanceof StagedResumePdfMissingError) {
        const current = await findExportById(record.id);
        if (current?.storage_provider === "sharepoint" && current.content_sha256 === hash &&
          current.application_id === record.application_id && current.resume_version_id === record.resume_version_id) record = current;
      }
      if (record.storage_provider !== "sharepoint" && !allowStudioRecovery) throw error;
    }
  }

  const snapshot = allowStudioRecovery ? await getApprovedStudioPdfSnapshot(record).catch(() => null) : null;
  signal?.throwIfAborted();
  if (record.storage_provider === "sharepoint" && record.storage_url) {
    const bounded = snapshot ? AbortSignal.timeout(sharePointRecoveryBudgetMs) : undefined;
    const downloadSignal = signal && bounded ? AbortSignal.any([signal, bounded]) : signal ?? bounded;
    try {
      const bytes = record.storage_item_id
        ? new Uint8Array(await (await openSharePointItem(record.storage_item_id, { signal: downloadSignal })).arrayBuffer())
        : new Uint8Array((await downloadFromSharePoint(record.storage_url, { signal: downloadSignal })).buffer);
      signal?.throwIfAborted();
      if (await sha256Hex(bytes) !== hash) throw new Error("The archived PDF checksum does not match approval.");
      return bytes;
    } catch (error) {
      signal?.throwIfAborted();
      storageError = error;
    }
  }
  if (snapshot) return recoverApprovedStudioPdf(record, snapshot, signal);
  throw storageError ?? new Error("The approved résumé PDF is unavailable.");
}
