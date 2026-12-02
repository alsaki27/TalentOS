import { readResumeEmail } from "@/lib/falood/resumeEmail";
import { queryOne } from "@/server/db/neon";

export async function linkedBaseResumeEmail(versionId: string): Promise<string | undefined> {
  const row = await queryOne<{ content: unknown }>(
    `SELECT br.content
       FROM application_resume_versions rv
       JOIN base_resumes br ON br.id = rv.base_resume_id AND br.candidate_id = rv.candidate_id
      WHERE rv.id = $1`,
    [versionId],
  );
  return readResumeEmail(row?.content);
}
