import { resumeFileName } from "@/lib/resumeFileName";
import { queryOne } from "@/server/db/neon";

/** "Candidate - Company.pdf" for a ticket, or the fallback when it cannot be worked out. */
export async function approvedResumeFileName(applicationId: string, fallback: string): Promise<string> {
  try {
    const row = await queryOne<{ candidate: string | null; company: string | null }>(
      `SELECT c.name AS candidate, COALESCE(j.company, a.adhoc_job_data->>'company') AS company
         FROM applications a JOIN candidates c ON c.id = a.candidate_id LEFT JOIN jobs j ON j.id = a.job_id
        WHERE a.id = $1`,
      [applicationId],
    );
    return resumeFileName(row?.candidate, row?.company) ?? fallback;
  } catch {
    // A naming problem must not stop the download.
    return fallback;
  }
}
