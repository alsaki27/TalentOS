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
