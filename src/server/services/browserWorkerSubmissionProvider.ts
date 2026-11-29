import { createHmac, createPublicKey, verify } from "node:crypto";
import { APPLICATION_FACT_PROFILE_FIELDS } from "@/lib/candidateApplicationFacts";

// The response from /facts and the single-use grant must describe the same
// candidate records. Include the effective expiry state to catch time-only changes.
export const SUBMISSION_FACTS_DIGEST_SQL = `encode(sha256(convert_to(jsonb_build_array(
  jsonb_build_array(${Object.keys(APPLICATION_FACT_PROFILE_FIELDS).map(key => "to_jsonb(c)->'" + key + "'").join(",")}),
  (SELECT coalesce(jsonb_agg(jsonb_build_array(to_jsonb(f), f.expires_at <= now()) ORDER BY f.id, f.revision), '[]'::jsonb)
   FROM candidate_application_facts f WHERE f.candidate_id = c.id)
)::text, 'UTF8')), 'hex')`;

export function submissionProvider() {
  if (process.env.AI_APPLY_QUEUE_ENABLED !== "true" || process.env.AI_APPLY_SUBMISSION_ENABLED !== "true") return null;
  const provider = process.env.AI_APPLY_PROVIDER_ID ?? "";
  const secret = process.env.AI_APPLY_GRANT_KEY ?? "";
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(provider) || !/^[a-f0-9]{64}$/i.test(secret)) return null;
  try {
    const url = new URL(process.env.AI_APPLY_PROVIDER_ENDPOINT ?? "");
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    const key = createPublicKey((process.env.AI_APPLY_RECEIPT_PUBLIC_KEY ?? "").replace(/\\n/g, "\n"));
    if (key.asymmetricKeyType !== "ed25519") return null;
    return { provider, endpoint: url.href, secret,
      publicKey: key.export({ type: "spki", format: "pem" }).toString() };
  } catch { return null; }
}

export interface SubmissionBinding {
  provider: string; requestId: string; attemptId: string; applicationId: string;
  candidateId: string; jobId: string; jobUrl: string; resumeSha256: string; factsDigest: string;
}

export function signSubmissionGrant(binding: SubmissionBinding, expiresAt: string, secret: string) {
  const claims = Buffer.from(JSON.stringify({ version: 1, purpose: "talentos.submit", ...binding, expiresAt })).toString("base64url");
  return claims + "." + createHmac("sha256", Buffer.from(secret, "hex")).update(claims).digest("base64url");
}

export interface SubmissionReceipt extends SubmissionBinding { externalReference: string; appliedAt: string }
export function submissionReceiptMessage(receipt: SubmissionReceipt) {
  return JSON.stringify(["talentos.submission-receipt.v1", receipt.provider, receipt.attemptId, receipt.requestId,
    receipt.applicationId, receipt.candidateId, receipt.jobId, receipt.jobUrl, receipt.resumeSha256,
    receipt.factsDigest, receipt.externalReference, receipt.appliedAt]);
}

export function verifiedSubmissionReceipt(input: unknown, expected: SubmissionBinding, key: string,
  startedAt: string, expiresAt: string): SubmissionReceipt | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const { receipt, signature } = input as { receipt?: Partial<SubmissionReceipt>; signature?: unknown };
  if (Object.keys(input).length !== 2 || !receipt || typeof receipt !== "object" || Array.isArray(receipt) ||
      typeof signature !== "string" || !/^[A-Za-z0-9_-]{86}$/.test(signature) ||
      Object.keys(receipt).length !== Object.keys(expected).length + 2 ||
      Object.entries(expected).some(([k, v]) => receipt[k as keyof SubmissionBinding] !== v)) return null;
  const { externalReference, appliedAt } = receipt;
  if (typeof externalReference !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(externalReference) ||
      typeof appliedAt !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(appliedAt)) return null;
  const time = Date.parse(appliedAt);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== appliedAt ||
      time < Date.parse(startedAt) || time > Date.parse(expiresAt) || time > Date.now() + 5000) return null;
  const signed = { ...expected, externalReference, appliedAt };
  const signatureBytes = Buffer.from(signature, "base64url");
  return signatureBytes.toString("base64url") === signature &&
    verify(null, Buffer.from(submissionReceiptMessage(signed)), key, signatureBytes) ? signed : null;
}
