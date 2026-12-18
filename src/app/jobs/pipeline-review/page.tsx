import Batch from "./batch";
import { parseBatch, type ReviewItem } from "@/lib/pipelineBatch";
import { aiApplyEnrollmentSql } from "@/server/services/aiApplyEnrollment";
import { refreshAutomationSnapshot } from "@/server/services/automationControls";
import { redirect } from "next/navigation";
import { ASSIGNMENT_MANAGER_ROLES, getCurrentUserContext, hasRole } from "@/lib/auth";
import { query } from "@/server/db/neon";
import ConfirmTicket from "./ticket";

export const dynamic = "force-dynamic";

type Row = {
  id: string; title: string; company: string; job_number: number; is_active: boolean;
  candidate: string; resume: string; existing: string | null;
};

export default async function Review({ searchParams }: {
  searchParams: Record<string, string | string[] | undefined>
}) {
  const user = await getCurrentUserContext();
  if (!user) redirect("/login");
  if (!hasRole(user.profile, ASSIGNMENT_MANAGER_ROLES)) return <p>Assignment manager access required.</p>;
  if (searchParams.batch !== undefined) {
    const selection = parseBatch(typeof searchParams.batch === "string" ? searchParams.batch : "");
    if (!selection.length) return <p>Invalid batch selection.</p>;
    await refreshAutomationSnapshot();
    const items = await query<ReviewItem>(`
      SELECT c.id AS candidate, r.id AS resume, j.id AS job, c.name, r.name AS "resumeName",
        j.job_number AS number, j.title, j.company, a.id AS existing,
        (j.is_active AND c.status='active' AND r.status='approved') AS eligible,
        coalesce(${aiApplyEnrollmentSql("a")},false) AS enrolled
      FROM jsonb_to_recordset($1::jsonb) AS selected(candidate uuid,resume uuid,job uuid,ordinal integer)
      JOIN candidates c ON c.id=selected.candidate
      JOIN base_resumes r ON r.id=selected.resume AND r.candidate_id=c.id
      JOIN jobs j ON j.id=selected.job AND coalesce(j.source,'') <> 'custom_interview'
      CROSS JOIN LATERAL (SELECT c.id AS candidate_id,
        (SELECT app.id FROM applications app WHERE app.candidate_id=c.id AND app.job_id=j.id LIMIT 1) AS id) a
      ORDER BY selected.ordinal`, [JSON.stringify(selection.map((item,ordinal)=>({...item,ordinal})))]);
    if (items.length !== selection.length) return <p>Check the selected jobs, candidates and resume ownership.</p>;
    return <Batch items={items} userId={user.profile.user_id}
      owner={user.profile.display_name || user.profile.email || user.profile.user_id} />;
  }
  const { candidate, resume, jobs } = searchParams;
  const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
  const ids = typeof jobs === "string" ? jobs.split(",") : [];
  if (typeof candidate !== "string" || typeof resume !== "string" ||
      !ids.length || ids.length > 20 || new Set(ids).size !== ids.length ||
      ![candidate, resume, ...ids].every(id => uuid.test(id))) return <p>Invalid selection.</p>;

  const rows = await query<Row>(`
    SELECT j.id,j.job_number,j.title,j.company,j.is_active,c.name AS candidate,r.name AS resume,
      (SELECT a.id FROM applications a WHERE a.candidate_id=c.id AND a.job_id=j.id LIMIT 1) AS existing
    FROM jobs j CROSS JOIN candidates c JOIN base_resumes r ON r.candidate_id=c.id
    WHERE j.id=ANY($1::uuid[]) AND c.id=$2 AND r.id=$3 AND coalesce(j.source,'') <> 'custom_interview'
    ORDER BY array_position($1::uuid[],j.id)`, [ids, candidate, resume]);
  if (rows.length !== ids.length) return <p>Check the selected jobs and candidate’s base resume.</p>;
  const owner = user.profile.display_name || user.profile.email || user.profile.user_id;
  return <main style={{maxWidth:780, margin:"3rem auto", padding:24}}>
    <h1>Review AI Pipeline tickets</h1>
    <p>{rows[0].candidate} · {rows[0].resume} · Assigned to {owner}</p>
    <p>Confirm each job to create an assigned ticket and request AI resume tailoring.
       Check the ticket for progress. AI Auto Apply requires separate review.</p>
    {rows.map(job => <article key={job.id} style={{borderTop:"1px solid var(--border)", padding:"18px 0"}}>
      <h3>#{job.job_number} · {job.title} · {job.company}</h3>
      {job.existing ? <a href={"/application-queue?applicationId="+job.existing}>View existing ticket</a>
        : !job.is_active ? <p>Inactive job</p>
        : <ConfirmTicket job={job.id} candidate={candidate} resume={resume}
            owner={owner} userId={user.profile.user_id} />}
    </article>)}
  </main>;
}
