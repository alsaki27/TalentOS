import { randomUUID, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { claimBrowserQueueJob, recordBrowserQueueResult, updateBrowserWorkerAvailability } from "@/server/services/browserWorkerQueueService";
import { dispatchReviewedAiTicket, listAiApplyCandidateWorkers, routeAiApplyTicket } from "@/server/services/aiApplyRoutingService";
import { applicationUpdateStatement, updateApplication } from "@/server/repositories/applicationsRepository";
import { aiApplyDetails, aiApplyDetailsJoins, aiApplyOwnsTicket, aiApplyStateJoins } from "@/server/repositories/aiApplyQueueProjection";
import { readAiApplySiteSummary } from "@/server/services/aiApplySiteSummary";
import { aiNoticeMembership, syncAiApplyStaffNotices } from "@/server/services/aiApplyStaffNotifications";
import { aiApplyAnswerHref, aiApplyRunHref } from "@/lib/aiApplyQueueDisplay";
import { approveAiTicketAnswer } from "@/server/services/aiApplyTicketAnswers";
import { getAiApplyRun } from "@/server/repositories/aiApplyRun";
import * as auth from "@/lib/auth";
import { GET as listNotifications } from "@/app/api/notifications/route";
import { NextRequest } from "next/server";

type Statement = { text: string; values: unknown[] };
const db = vi.hoisted(() => ({ client: null as Client | null }));
vi.mock("@/server/db/neon", () => ({
  query: async (s: string, v: unknown[]) => (await db.client!.query(s,v)).rows,
  queryOne: async (s: string, v: unknown[]) => (await db.client!.query(s,v)).rows[0] ?? null,
  sql: () => ({
    query: (text: string, values: unknown[]) => ({text,values}),
    transaction: async (input: Statement[] | ((tx:{query:(text:string,values:unknown[])=>Statement})=>Statement[])) => {
      const statements = typeof input === "function" ? input({query:(text,values)=>({text,values})}) : input;
      await db.client!.query("BEGIN");
      try {
        const out = [];
        for (const s of statements) out.push((await db.client!.query(s.text,s.values)).rows);
        await db.client!.query("COMMIT");
        return out;
      } catch (error) { await db.client!.query("ROLLBACK"); throw error; }
    },
  }),
}));

const url = process.env.AI_APPLY_TICKET_TEST_DB;
describe.skipIf(!url)("review handoff and exclusive queue ownership in PostgreSQL", () => {
  const candidate=randomUUID(),job=randomUUID(),app=randomUUID(),actor=randomUUID(),worker=randomUUID(),resume=randomUUID(),target=randomUUID(),pdf=randomUUID();
  const key="tbwq_"+"b".repeat(64);
  const schema="routing_fixture_"+randomUUID().replaceAll("-","");
  const read = async (ticket=app) => (await db.client!.query(`SELECT ${aiApplyDetails} AS details,${aiApplyOwnsTicket} AS owned
    FROM applications a ${aiApplyStateJoins()} ${aiApplyDetailsJoins} WHERE a.id=$1`,[ticket])).rows[0];
  const poll = () => claimBrowserQueueJob(new Request("http://127.0.0.1/claims",{headers:{Authorization:"Bearer "+key}}),
    {profiles:[{candidateId:candidate,profileRef:candidate,profileVersion:"test"}],browserSubmissionOrigins:["https://www.linkedin.com"]});
  const nextOpening = () => new Date((Math.floor(Date.now()/60_000)+720)*60_000).toISOString();
  const availability = (nextOpenAt:string|null, bearer=key) =>
    updateBrowserWorkerAvailability(new Request("http://127.0.0.1/availability",{headers:{Authorization:"Bearer "+bearer}}),
    {profiles:[{candidateId:candidate,profileRef:candidate,profileVersion:"test"}],browserSubmissionOrigins:["https://www.linkedin.com"],timeZone:"Asia/Dhaka",
        acceptingClaims:nextOpenAt===null,nextOpenAt});
  beforeAll(async () => {
    if (!url || new URL(url).hostname!=="127.0.0.1") throw new Error("Use a disposable loopback PostgreSQL database");
    vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true"); vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
    vi.stubEnv("AI_APPLY_ROLLOUT","all");
    vi.stubEnv("AI_APPLY_SUBMISSION_ENABLED","true");
    vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","true");
    db.client=new Client({connectionString:url}); await db.client.connect();
    await db.client.query(`CREATE SCHEMA ${schema}; SET search_path=${schema};
      CREATE TABLE profiles(user_id uuid PRIMARY KEY,display_name text,role text,role_variant text,is_active boolean DEFAULT true);
      CREATE TABLE candidates(id uuid PRIMARY KEY,status text,pipeline_stage text,name text,email text,phone text,linkedin_url text,github_url text,portfolio_url text);
      CREATE TABLE notifications(id uuid PRIMARY KEY,user_id text,type text,title text,body text,link text,entity_type text,entity_id uuid,created_at timestamptz,read_at timestamptz);
      CREATE TABLE jobs(id uuid PRIMARY KEY,company text,title text,apply_url text,source_url text,is_active boolean);
      CREATE TABLE applications(id uuid PRIMARY KEY,candidate_id uuid,job_id uuid,application_stage text,ae_stage text,status text,
        applied_at timestamptz,ae_applied_at timestamptz,review_status text,ae_reviewed_at timestamptz,ae_reviewed_by_user_id uuid,
        ai_workflow_id uuid,tailored_resume_version_id uuid,source_type text,app_number bigint);
      CREATE TABLE application_ai_workflows(id uuid PRIMARY KEY,config_snapshot jsonb);
      CREATE TABLE application_resume_versions(id uuid PRIMARY KEY,candidate_id uuid,application_id uuid,job_id uuid,target_job_id uuid,workflow_id uuid,status text);
      CREATE TABLE application_resume_exports(id uuid PRIMARY KEY,application_id uuid,resume_version_id uuid,status text,export_type text,
        content_sha256 text,file_size_bytes int,storage_provider text,storage_url text,file_path text,created_at timestamptz,updated_at timestamptz);
      CREATE TABLE target_jobs(id uuid PRIMARY KEY,candidate_id uuid,job_id uuid);`);
    for (const file of ["013_notification_dedup","136_candidate_application_facts","145_browser_worker_queue","152_ai_apply_queue_routing","153_browser_worker_submission_attempts","154_browser_worker_working_hours","155_browser_worker_employer_receipts","156_candidate_application_team"]) {
      await db.client.query(await readFile("sql/neon_fixes/"+file+".sql","utf8"));
    }
    await db.client.query("INSERT INTO candidates VALUES($1,'active','applying','Synthetic')",[candidate]);
    await db.client.query("INSERT INTO jobs VALUES($1,'Test company','Role','https://www.linkedin.com/jobs/view/12345/',null,true)",[job]);
    await db.client.query("INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status,tailored_resume_version_id) VALUES($1,$2,$3,'ready_for_review','ready_for_review','in_progress','not_required',$4)",[app,candidate,job,resume]);
    await db.client.query("INSERT INTO target_jobs VALUES($1,$2,$3)",[target,candidate,job]);
    await db.client.query("INSERT INTO application_resume_versions VALUES($1,$2,$3,$4,$5,NULL,'approved')",[resume,candidate,app,job,target]);
    await db.client.query("INSERT INTO application_resume_exports VALUES($1,$2,$3,'created','pdf',$4,60,'r2',null,'fixture.pdf',now(),now())",[pdf,app,resume,"c".repeat(64)]);
    await db.client.query("INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by) VALUES($1,'Test PC',$2,$3)",[worker,createHash("sha256").update(key).digest("hex"),actor]);
  });
  afterAll(async () => {
    try { if (db.client) await db.client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
    finally { await db.client?.end(); vi.unstubAllEnvs(); }
  });

  it("counts reviewed ready tickets by public hostname, reports posting-only and unknown links, and limits the ranked response", async () => {
    const client=db.client!;
    await client.query("BEGIN");
    try {
      await client.query(`CREATE TEMP TABLE site_samples ON COMMIT DROP AS SELECT n,gen_random_uuid() AS job,
        gen_random_uuid() AS app,gen_random_uuid() AS resume FROM generate_series(1,30) n;
        INSERT INTO jobs(id,company,title,is_active,apply_url,source_url)
        SELECT job,'Test','Role',n<>6,
          CASE WHEN n IN (1,2) THEN 'HTTPS://Careers.Example.Org:443/work?account=private-token'
               WHEN n=3 THEN 'https://user:password@wrong.example.org/value'
               WHEN n=4 THEN 'private-token'
               ELSE 'https://jobs'||n||'.example.org/jobs/1' END,
          CASE WHEN n=4 THEN 'mailto:person@example.org' WHEN n=3 THEN 'https://careers.example.org/posting'
               ELSE 'https://wrong.example.org/source' END FROM site_samples`);
      await client.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,status,review_status,ae_reviewed_at,
          applied_at,tailored_resume_version_id,source_type)
        SELECT app,$1,job,'ready_for_application','assigned',CASE WHEN n=5 THEN 'pending' ELSE 'approved' END,now(),
          CASE WHEN n=7 THEN now() END,resume,CASE WHEN n=9 THEN 'custom_interview' END FROM site_samples`,[candidate]);
      await client.query(`INSERT INTO application_resume_versions(id,candidate_id,application_id,job_id,target_job_id,status)
        SELECT resume,$1,app,job,job,'approved' FROM site_samples`,[candidate]);
      await client.query(`INSERT INTO application_resume_exports(id,application_id,resume_version_id,status,export_type,
          content_sha256,file_size_bytes,storage_provider,file_path,created_at)
        SELECT gen_random_uuid(),app,resume,'created','pdf',repeat('b',64),55,'r2','synthetic.pdf',now()
        FROM site_samples WHERE n<>8`);
      const report=await readAiApplySiteSummary();
      expect(report).toMatchObject({eligibleTickets:25,unknownTickets:1,siteCount:22});
      expect(report.sites).toHaveLength(20);
      expect(report.sites[0]).toEqual({host:"careers.example.org",tickets:3,fromApply:2,fromPosting:1});
      expect(JSON.stringify(report)).not.toMatch(/wrong\.example|private-token|password|person@|\/work/);
    } finally { await client.query("ROLLBACK"); }
  });

  it("keeps a reviewed ticket visible when no PC has offered its candidate, then isolates a retried ticket and restores a real blocker", async () => {
    const manager=randomUUID(), grunter=randomUUID(), secondGrunter=randomUUID(), other=randomUUID(), inactive=randomUUID();
    await db.client!.query("INSERT INTO profiles(user_id,role,role_variant,is_active) VALUES($1,'manager',null,true),($2,'application_engineer','application_engineer_grunter',true),($3,'application_engineer','application_engineer_grunter',true),($4,'admin',null,true),($5,'application_engineer','application_engineer_grunter',false)",[manager,grunter,secondGrunter,other,inactive]);
    await db.client!.query("INSERT INTO candidate_application_team(candidate_id,user_id,assignment_role) VALUES($1,$2,'manager'),($1,$3,'grunter'),($1,$4,'grunter'),($1,$5,'grunter')",[candidate,manager,grunter,secondGrunter,inactive]);
    const notices=async (link:string)=>(await db.client!.query("SELECT user_id,body,read_at FROM notifications WHERE link=$1 ORDER BY user_id",[link])).rows;
    const {statement,values}=applicationUpdateStatement(app,{ae_stage:"ready_for_application",application_stage:"ready_for_application",
      ae_reviewed_at:new Date().toISOString(),ae_reviewed_by_user_id:actor});
    await db.client!.query(statement,values);
    expect((await read()).details.reason).toBe("review_handoff_pending");
    await dispatchReviewedAiTicket(app);
    expect(await read()).toMatchObject({owned:false,details:{reason:"linkedin_submit_worker_unavailable",workerLabel:null}});
    const routingEvent=(await db.client!.query("SELECT id FROM browser_worker_queue_routing_events WHERE application_id=$1 AND reason='linkedin_submit_worker_unavailable'",[app])).rows[0].id;
    const runLink=aiApplyRunHref(routingEvent);
    const recipients=[manager,grunter,secondGrunter].sort();
    expect((await notices(runLink)).map(row=>row.user_id)).toEqual(recipients);
    expect((await notices(runLink))[0].body).toContain("Start a LinkedIn submission-enabled worker");
    await db.client!.query("UPDATE notifications SET read_at=now() WHERE user_id=$1",[manager]);
    await syncAiApplyStaffNotices({applications:[app]});
    expect((await notices(runLink)).map(row=>row.user_id)).toEqual(recipients);
    expect((await notices(runLink)).find(row=>row.user_id===manager).read_at).toBeTruthy();
    expect(await aiNoticeMembership(other)).toEqual([]);
    const event = (await db.client!.query("SELECT id FROM browser_worker_queue_routing_events WHERE application_id=$1 AND reason='linkedin_submit_worker_unavailable'", [app])).rows[0].id;
    expect(await getAiApplyRun(event)).toMatchObject({current:true, id:app, candidates:{id:candidate}, jobs:{id:job},
      ai_apply:{status:"routing_blocked", reason:"linkedin_submit_worker_unavailable", requestId:null}});
    expect(await getAiApplyRun(randomUUID())).toBeNull();
    await poll();
    expect((await listAiApplyCandidateWorkers(app)).workers).toEqual([{id:worker,label:"Test PC"}]);
    const opening=nextOpening();
    await availability(opening);
    const queued=await routeAiApplyTicket(app,actor,"retry");
    expect(queued.status).toBe("queued");
    expect(await getAiApplyRun(queued.requestId!)).toMatchObject({current:true, ai_apply:{status:"scheduled",workerLabel:"Test PC"}});
    expect(await getAiApplyRun(event)).toMatchObject({current:false, currentRunId:queued.requestId, ai_apply:{status:"routing_blocked", reason:"linkedin_submit_worker_unavailable"}});
    expect(await routeAiApplyTicket(app,actor,"retry")).toEqual(queued);
    const scheduled=await read();
    expect(scheduled).toMatchObject({owned:true,details:{status:"scheduled",workerLabel:"Test PC"}});
    expect(Date.parse(scheduled.details.nextPickupAt)).toBe(Date.parse(opening));
    expect(await poll()).toBeNull();
    await expect(updateApplication(app,{ae_stage:"applied",status:"applied"})).rejects.toThrow(/AI Apply/);
    await expect(availability(null,"tbwq_"+"0".repeat(64))).rejects.toMatchObject({status:401});
    expect((await read()).details.status).toBe("scheduled");
    await availability(null);
    expect((await read()).details.status).toBe("queued");
    const claim=await poll();
    expect(claim).toMatchObject({requestId:queued.requestId});
    expect(await read()).toMatchObject({owned:true,details:{status:"leased",startedAt:expect.any(String),workerLastSeenAt:expect.any(String)}});
    const workerResult = () => recordBrowserQueueResult(new Request("http://127.0.0.1/result",{
      headers:{Authorization:"Bearer "+key,"x-browser-worker-lease":claim!.leaseToken},
    }),claim!.requestId,{status:"needs_human",reason:"missing_required_answers",missingQuestions:["Work onsite?","Work weekends?"]});
    expect(await workerResult()).toMatchObject({duplicate:false});
    expect(await workerResult()).toMatchObject({duplicate:true});
    expect(await read()).toMatchObject({owned:false,details:{reason:"missing_required_answers",missingQuestions:["Work onsite?","Work weekends?"]}});
    const answerLink=aiApplyAnswerHref(candidate,app,"Work onsite?");
    expect((await notices(answerLink)).map(row=>row.user_id)).toEqual(recipients);
    expect((await notices(answerLink))[0].body).toContain("Work onsite?");
    await db.client!.query("DELETE FROM candidate_application_team WHERE user_id=$1",[grunter]);
    expect(await aiNoticeMembership(grunter)).toEqual([]);
    await db.client!.query("UPDATE profiles SET is_active=true WHERE user_id=$1",[inactive]);
    await syncAiApplyStaffNotices({recipient:inactive,candidates:await aiNoticeMembership(inactive)});
    expect((await notices(answerLink)).map(row=>row.user_id)).toContain(inactive);
    expect((await notices(runLink)).map(row=>row.user_id)).not.toContain(inactive);
    await approveAiTicketAnswer(app,manager,{question:"Work onsite?", valueType:"boolean", answer:true});
    const remainingLink=aiApplyAnswerHref(candidate,app,"Work weekends?");
    const stillAssigned=[manager,secondGrunter,inactive].sort();
    expect((await notices(remainingLink)).map(row=>row.user_id)).toEqual(stillAssigned);
    await approveAiTicketAnswer(app,manager,{question:"Work weekends?", valueType:"boolean", answer:false});
    const completed=await notices(aiApplyRunHref(queued.requestId!));
    expect(completed.map(row=>row.user_id)).toEqual(stillAssigned);
    expect(completed.every(row=>row.read_at && row.body.includes("no pending answers"))).toBe(true);
    await db.client!.query("INSERT INTO candidate_application_team(candidate_id,user_id,assignment_role) VALUES($1,$2,'grunter')",[candidate,grunter]);
    await syncAiApplyStaffNotices({recipient:grunter,candidates:[candidate]});
    // User-facing listing and count both exclude notices from a previous appointment.
    const loggedIn=vi.spyOn(auth,"getCurrentUserContext").mockResolvedValue({user:{id:grunter},profile:{user_id:grunter}} as NonNullable<Awaited<ReturnType<typeof auth.getCurrentUserContext>>>);
    try {
      await db.client!.query("INSERT INTO notifications(id,user_id,type,title) VALUES(gen_random_uuid(),$1,'info','Other team update')",[grunter]);
      const feed=await listNotifications(new NextRequest("http://localhost/api/notifications?page=1"));
      expect(await feed.json()).toMatchObject({total:1,notifications:[{title:"Other team update"}]});
    } finally { loggedIn.mockRestore(); }
    await db.client!.query(statement,values);
    expect((await db.client!.query("SELECT 1 FROM browser_worker_queue_handoffs")).rowCount).toBe(0);
    const {rows}=await db.client!.query("SELECT application_stage,applied_at FROM applications WHERE id=$1",[app]);
    expect(rows[0]).toEqual({application_stage:"ready_for_application",applied_at:null});
    expect((await db.client!.query("SELECT reason FROM browser_worker_queue_routing_events WHERE application_id=$1",[app])).rows)
      .toContainEqual({reason:"linkedin_submit_worker_unavailable"});
  });

  it("auto-routes a new staff review to its registered PC, accepts an older preparation result, and preserves routing history", async () => {
    const alt=randomUUID();
    await poll();
    await db.client!.query("UPDATE applications SET application_stage='ready_for_application',ae_stage='ready_for_application',ae_reviewed_at=now() WHERE id=$1",[app]);
    await db.client!.query("INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by,advertised_candidate_ids,browser_submission_origins) VALUES($1,'Other PC',repeat('a',64),$2,ARRAY[$3]::uuid[],ARRAY['https://www.linkedin.com'])",[alt,actor,candidate]);
    expect(await routeAiApplyTicket(app,actor,"ambiguous")).toMatchObject({reason:"multiple_candidate_workers"});
    expect((await read()).details).toMatchObject({reason:"multiple_candidate_workers",workerLabel:null,requestId:null,missingQuestions:[]});
    await db.client!.query("UPDATE browser_worker_queue_workers SET revoked_at=now() WHERE id=$1",[alt]);
    await db.client!.query("UPDATE applications SET application_stage='ready_for_review',ae_stage='ready_for_review' WHERE id=$1",[app]);
    await updateApplication(app,{ae_stage:"ready_for_application",application_stage:"ready_for_application",
      ae_reviewed_at:new Date().toISOString(),ae_reviewed_by_user_id:actor});
    await dispatchReviewedAiTicket(app);
    expect(await read()).toMatchObject({owned:true,details:{status:"queued",requestedBy:actor,workerLabel:"Test PC"}});
    const lease=await poll();
    expect(lease).toBeTruthy();
    await recordBrowserQueueResult(new Request("http://127.0.0.1/result",{headers:{Authorization:"Bearer "+key,
      "x-browser-worker-lease":lease!.leaseToken}}),lease!.requestId,{status:"prepared",reason:"final_review_ready"});
    expect(await read()).toMatchObject({owned:false,details:{status:"needs_human",reason:"submission_provider_unavailable"}});
    const events=await db.client!.query("SELECT reason FROM browser_worker_queue_routing_events WHERE application_id=$1",[app]);
    expect(events.rows.map(row=>row.reason)).toContain("multiple_candidate_workers");
    const first=await routeAiApplyTicket(app,actor,"retry-reservation");
    expect(first.requestId).toBeTruthy();
    await db.client!.query(`INSERT INTO browser_worker_submission_attempts(request_id,application_id,provider,receipt_public_key,facts_digest,expires_at)
      VALUES($1,$2,'fixture','fixture',repeat('a',64),now()+interval '1 minute')`,[first.requestId,app]);
    expect(await read()).toMatchObject({owned:true,details:{status:"submitting"}});
    await db.client!.query("UPDATE browser_worker_submission_attempts SET observed_reason='partner_timeout',observed_at=now() WHERE application_id=$1",[app]);
    expect(await read()).toMatchObject({owned:false,details:{status:"submission_unknown",reason:"partner_timeout"}});
    expect(await routeAiApplyTicket(app,actor,"held")).toMatchObject({reason:"submission_already_reserved"});
    await expect(updateApplication(app,{status:"applied"})).rejects.toThrow(/AI Apply/);
  });

  it("returns a ticket that nobody picked up, and a worker coming back later cannot revive that request", async () => {
    const ticket=randomUUID(), requestId=randomUUID();
    const lateKey="tbwq_"+"1".repeat(64), latePc=randomUUID();
    await db.client!.query("INSERT INTO browser_worker_queue_workers(id,label,credential_hash,registered_by) VALUES($1,'Late PC',$2,$3)",
      [latePc,createHash("sha256").update(lateKey).digest("hex"),actor]);
    await db.client!.query(`INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status,ae_reviewed_at)
      VALUES ($1,$2,$3,'ready_for_application','ready_for_application','in_progress','approved',now())`,[ticket,candidate,job]);
    await db.client!.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,worker_id,requested_by,
      idempotency_key,queue_lane,job_url,expected_dialog_heading,job_version,resume_revision,export_id,resume_version_id,content_sha256,byte_length,created_at)
      VALUES($1,$2,$3,$4,$5,$6,'stale','ai_apply','https://www.linkedin.com/jobs/view/12345','Apply to Test company',
        repeat('a',64),repeat('b',64),$7,$8,repeat('c',64),60,now()-interval '16 minutes')`,[requestId,ticket,candidate,job,latePc,actor,pdf,resume]);
    expect(await read(ticket)).toMatchObject({owned:false,details:{reason:"worker_pickup_timed_out",startedAt:null}});
    const member=(await db.client!.query("SELECT user_id FROM candidate_application_team WHERE candidate_id=$1 AND assignment_role='manager'",[candidate])).rows[0].user_id;
    const catchUp=()=>syncAiApplyStaffNotices({recipient:member,candidates:[candidate]});
    const lateNotices=async ()=>(await db.client!.query("SELECT id,body FROM notifications WHERE user_id=$1 AND link=$2",[member,aiApplyRunHref(requestId)])).rows;
    await catchUp();
    const projected=await lateNotices();
    expect(projected).toHaveLength(1);
    await availability(nextOpening(),lateKey);
    expect(await read(ticket)).toMatchObject({owned:false,details:{reason:"worker_pickup_timed_out"}});
    await claimBrowserQueueJob(new Request("http://127.0.0.1/claims",{headers:{Authorization:"Bearer "+lateKey}}),
      {profiles:[{candidateId:candidate,profileRef:candidate,profileVersion:"test"}]});
    const row=await db.client!.query("SELECT status,started_at FROM browser_worker_queue_jobs WHERE id=$1",[requestId]);
    expect(row.rows[0]).toEqual({status:"failed",started_at:null});
    await catchUp();
    expect(await lateNotices()).toEqual(projected);
    expect(await read(ticket)).toMatchObject({owned:false,details:{reason:"worker_pickup_timed_out"}});
  });

  it("limits review handoffs and direct submissions to the enrolled candidate AND ticket; removing the pilot returns queued work", async () => {
    const client = db.client!;
    const pilotTicket = randomUUID(), otherTicket = randomUUID(), otherCandidate = randomUUID(), differentOwner = randomUUID();
    const ids = [pilotTicket,otherTicket,differentOwner];
    vi.stubEnv("AI_APPLY_ROLLOUT","pilot");
    vi.stubEnv("AI_APPLY_PILOT_CANDIDATE_IDS",candidate);
    vi.stubEnv("AI_APPLY_PILOT_APPLICATION_IDS",pilotTicket+","+differentOwner);
    try {
      await client.query("INSERT INTO candidates VALUES ($1,'active','applying','Second candidate')",[otherCandidate]);
      for (const id of ids) {
        const owner = id===differentOwner ? otherCandidate : candidate;
        await client.query("INSERT INTO applications(id,candidate_id,job_id,application_stage,ae_stage,status,review_status) VALUES ($1,$2,$3,'ready_for_review','ready_for_review','assigned','not_required')",[id,owner,job]);
        await updateApplication(id,{application_stage:"ready_for_application",ae_stage:"ready_for_application",ae_reviewed_at:new Date().toISOString(),ae_reviewed_by_user_id:actor});
      }
      expect((await client.query("SELECT application_id FROM browser_worker_queue_handoffs WHERE application_id=ANY($1::uuid[])",[ids])).rows)
        .toEqual([{application_id:pilotTicket}]);
      for (const id of [otherTicket,differentOwner]) {
        await dispatchReviewedAiTicket(id);
        await expect(routeAiApplyTicket(id,actor,"pilot-"+id,null,false,true)).rejects.toMatchObject({status:403});
        expect(await read(id)).toMatchObject({owned:false,details:null});
      }
      vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","false");
      await dispatchReviewedAiTicket(pilotTicket);
      expect(await read(pilotTicket)).toMatchObject({owned:false,details:{reason:"linkedin_browser_submission_unavailable"}});
      vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","true");

      // A queued ticket can lose its enrollment before the PC wakes up.
      const queuedId = randomUUID();
      await client.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,candidate_id,job_id,worker_id,requested_by,
        idempotency_key,queue_lane,job_url,expected_dialog_heading,job_version,resume_revision,export_id,resume_version_id,content_sha256,byte_length)
        VALUES ($1,$2,$3,$4,$5,$6,$1::uuid::text,'ai_apply','https://www.linkedin.com/jobs/view/12345','Apply to Test company',
          repeat('a',64),repeat('b',64),$7,$8,repeat('c',64),60)`,[queuedId,pilotTicket,candidate,job,worker,actor,pdf,resume]);
      expect(await read(pilotTicket)).toMatchObject({owned:true,details:{status:"queued"}});
      vi.stubEnv("AI_APPLY_ROLLOUT","off");
      expect(await read(pilotTicket)).toMatchObject({owned:false,details:{status:"pilot_paused",reason:"pilot_enrollment_paused"}});
      expect(await poll()).toBeNull();
      expect((await client.query("SELECT application_stage,applied_at FROM applications WHERE id=$1",[pilotTicket])).rows[0])
        .toEqual({application_stage:"ready_for_application",applied_at:null});
      await updateApplication(otherTicket,{status:"applied",ae_stage:"applied"});
    } finally { vi.stubEnv("AI_APPLY_ROLLOUT","all"); vi.stubEnv("AI_APPLY_LINKEDIN_BROWSER_SUBMIT_ENABLED","true"); }
  });
});
