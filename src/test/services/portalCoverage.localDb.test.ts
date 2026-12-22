import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const actorId="cccccccc-cccc-4ccc-8ccc-cccccccccccc";
vi.mock("@/lib/auth",()=>({requireCurrentUser:async()=>({context:{user:{id:actorId}},response:null})}));

const connectionString=process.env.AI_APPLY_TICKET_TEST_DB;
const enabled=Boolean(connectionString);
const loopback=connectionString?new Set(["localhost","127.0.0.1","::1"]).has(new URL(connectionString).hostname):true;
const basePool=enabled&&loopback?new Pool({connectionString}):null;
const suite=describe;
let schema="";
let appOne="",appTwo="",appPinned="",queueOne="",queueTwo="",queuePinned="";
let workerId="";
let profileId="",captureId="",caseId="";
let resolver:typeof import("@/server/services/portalProfileResolver").resolveApprovedPortalProfile;
let record:typeof import("@/server/services/portalCoverageCases").recordPortalCaseForQueueJob;

suite("managed portal profiles and cases (loopback PostgreSQL)",()=>{
  beforeAll(async()=>{
    if(!enabled||!loopback)return;
    schema=`portal_coverage_${randomUUID().replace(/-/g,"")}`;
    const client=await basePool!.connect();
    try{
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET search_path TO ${schema},public`);
      await client.query(`CREATE TABLE profiles(user_id uuid PRIMARY KEY);
        CREATE TABLE applications(id uuid PRIMARY KEY);
        CREATE TABLE browser_worker_queue_workers(id uuid PRIMARY KEY,label text NOT NULL,credential_hash text NOT NULL,revoked_at timestamptz,last_seen_at timestamptz);
        CREATE TABLE browser_worker_queue_jobs(id uuid PRIMARY KEY,application_id uuid NOT NULL REFERENCES applications(id),job_url text NOT NULL,
          worker_id uuid REFERENCES browser_worker_queue_workers(id),queue_lane text NOT NULL DEFAULT 'ai_apply',status text NOT NULL DEFAULT 'queued',
          attempt integer NOT NULL DEFAULT 0,profile_version text,lease_token_hash text,lease_expires_at timestamptz,result jsonb,result_hash text,
          completed_at timestamptz,started_at timestamptz,pickup_after timestamptz,parked_resume_pending boolean NOT NULL DEFAULT false,
          created_at timestamptz NOT NULL DEFAULT now());
        CREATE FUNCTION protect_browser_worker_queue_job() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF (to_jsonb(NEW)-ARRAY['status','attempt','profile_version','lease_token_hash','lease_expires_at','result','result_hash','completed_at','started_at','pickup_after','parked_resume_pending'])
          IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','attempt','profile_version','lease_token_hash','lease_expires_at','result','result_hash','completed_at','started_at','pickup_after','parked_resume_pending'])
          THEN RAISE EXCEPTION 'Worker queue application snapshots are immutable'; END IF; RETURN NEW; END $$;
        CREATE TRIGGER protect_browser_worker_queue_job BEFORE UPDATE ON browser_worker_queue_jobs FOR EACH ROW EXECUTE FUNCTION protect_browser_worker_queue_job();`);
      const migration=await fs.readFile(path.join(process.cwd(),"sql/neon_fixes/190_portal_coverage.sql"),"utf8");
      await client.query(migration);
      // 194 widens the playbook account policy; it must apply cleanly more than once.
      const policyMigration=await fs.readFile(path.join(process.cwd(),"sql/neon_fixes/194_playbook_bot_account_policy.sql"),"utf8");
      await client.query(policyMigration);
      await client.query(policyMigration);
      const serviceUrl=new URL(connectionString!);
      serviceUrl.searchParams.set("options",`-csearch_path=${schema},public`);
      vi.stubEnv("DATABASE_URL",serviceUrl.toString());
      vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED","true");
      ({resolveApprovedPortalProfile:resolver}=await import("@/server/services/portalProfileResolver"));
      ({recordPortalCaseForQueueJob:record}=await import("@/server/services/portalCoverageCases"));
      profileId=randomUUID();captureId=randomUUID();const playbookId=randomUUID(),version=1;
      const fingerprint="a".repeat(64);
      await client.query(`INSERT INTO profiles(user_id) VALUES ($1)`,[actorId]);
      const staffConstraints=await client.query(`SELECT count(*)::int AS count FROM pg_constraint
        WHERE contype='f' AND confrelid='profiles'::regclass
          AND conrelid IN ('portal_profiles'::regclass,'portal_playbook_versions'::regclass,
            'portal_discovery_cases'::regclass,'portal_step_fingerprint_captures'::regclass,'portal_discovery_case_events'::regclass)`);
      expect(staffConstraints.rows[0].count).toBe(9);
      await client.query(`INSERT INTO portal_profiles(id,profile_key,origin,route_prefix,status) VALUES ($1,'lever_acme','https://jobs.lever.co','/acme','pending')`,[profileId]);
      await client.query(`INSERT INTO portal_step_fingerprint_captures(id,capture_key,source,origin,route_prefix,worker_version,step_form_fingerprints,status)
        VALUES ($1,'capture-portal-test','attended_capture','https://jobs.lever.co','/acme','fixture-1',$2::text[],'approved')`,[captureId,[fingerprint]]);
      await client.query(`INSERT INTO portal_playbook_versions(id,profile_id,version,status,behaviors,step_form_fingerprints,capture_id,change_summary)
        VALUES ($1,$2,$3,'approved',ARRAY['lever_apply_v1']::text[],$4::text[],$5,'fixture')`,[playbookId,profileId,version,[fingerprint],captureId]);
      await client.query(`UPDATE portal_profiles SET status='approved',active_playbook_version=1 WHERE id=$1`,[profileId]);
      await client.query(`INSERT INTO portal_profiles(profile_key,origin,route_prefix,status) VALUES ('lever_acme_jobs','https://jobs.lever.co','/acme/jobs','pending')`);
      appOne=randomUUID();appTwo=randomUUID();appPinned=randomUUID();queueOne=randomUUID();queueTwo=randomUUID();queuePinned=randomUUID();workerId=randomUUID();
      const credentialHash="e".repeat(64);
      await client.query(`INSERT INTO browser_worker_queue_workers(id,label,credential_hash) VALUES ($1,'portal-fixture',$2)`,[workerId,credentialHash]);
      await client.query(`INSERT INTO applications(id) VALUES ($1),($2),($3)`,[appOne,appTwo,appPinned]);
      await client.query(`INSERT INTO browser_worker_queue_jobs(id,application_id,job_url,worker_id) VALUES
        ($1,$2,'https://jobs.lever.co/newtenant/12345',$7),($3,$4,'https://jobs.lever.co/newtenant/67890',$7),
        ($5,$6,'https://jobs.lever.co/acme/12345',$7)`,[queueOne,appOne,queueTwo,appTwo,queuePinned,appPinned,workerId]);
      await client.query(`UPDATE browser_worker_queue_jobs SET status='leased',attempt=1,profile_version='candidate-v1',lease_token_hash=$2,lease_expires_at=now()+interval '5 minutes' WHERE id=$1`,[queuePinned,"d".repeat(64)]);
      await client.query(`UPDATE browser_worker_queue_jobs SET portal_profile_id=$2,portal_profile_key='lever_acme',portal_playbook_id=$3,
        portal_playbook_version=1,portal_playbook_required=true WHERE id=$1`,[queuePinned,profileId,playbookId]);
      await expect(client.query(`UPDATE browser_worker_queue_jobs SET portal_playbook_version=2 WHERE id=$1`,[queuePinned])).rejects.toThrow("Worker queue application snapshots are immutable");
    }finally{client.release();}
  },30000);
  afterAll(async()=>{
    if(schema&&basePool){await basePool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);}
    vi.unstubAllEnvs();
    await basePool?.end();
  });
  it.skipIf(!enabled||!loopback)("resolves exact tenant scopes, holds a more-specific draft, and durably deduplicates affected tickets",async()=>{
    const approved=await resolver({jobUrl:"https://jobs.lever.co/acme/12345"});
    expect(approved.status).toBe("approved");
    if(approved.status==="approved"){
      expect(approved.profile.profileKey).toBe("lever_acme");
      const {isPinnedPortalPlaybookApproved}=await import("@/server/services/portalProfileResolver");
      const pin={...approved.profile,jobUrl:"https://jobs.lever.co/acme/12345"};
      expect(await isPinnedPortalPlaybookApproved({...pin,preparationPortal:"lever"})).toBe(true);
      expect(await isPinnedPortalPlaybookApproved({...pin,preparationPortal:"generic"})).toBe(false);
      expect(await isPinnedPortalPlaybookApproved({...pin,preparationPortal:"public"})).toBe(false);
      expect(approved.profile.stepFingerprints).toHaveLength(1);
      expect(approved.profile.accountPolicy).toBe("human_only");
    }
    expect((await resolver({jobUrl:"https://jobs.lever.co/other/12345"})).status).toBe("not_enrolled");
    const held=await resolver({jobUrl:"https://jobs.lever.co/acme/jobs/12345"});
    expect(held.status).toBe("not_approved");
    const evidence={observedRouteFingerprint:"b".repeat(64),reasonCode:"portal_novel_route"};
    const first=await record({queueJobId:queueOne,type:"novel_route",...evidence});
    const duplicate=await record({queueJobId:queueTwo,type:"novel_route",...evidence});
    caseId=first?.id??"";
    expect(first?.duplicate).toBe(false);
    expect(duplicate?.id).toBe(first?.id);
    expect(duplicate?.duplicate).toBe(true);
    const client=await basePool!.connect();
    try{
      await client.query(`SET search_path TO ${schema},public`);
      const counts=await client.query(`SELECT (SELECT count(*)::int FROM portal_discovery_cases) AS cases,
        (SELECT count(*)::int FROM portal_discovery_case_occurrences) AS occurrences`);
      expect(counts.rows[0]).toEqual({cases:1,occurrences:2});
    }finally{client.release();}
    const coverage=await import("@/app/api/admin/portal-coverage/route");
    const one=async(id:string)=>await (await coverage.GET(new Request("http://localhost/api/admin/portal-coverage?caseId="+id))).json();
    expect(await one(randomUUID())).toMatchObject({cases:[],pagination:{nextOffset:null}});
    expect(await one(caseId)).toMatchObject({cases:[{id:caseId,occurrenceCount:2}],pagination:{nextOffset:null}});
    const playbookApi=await import("@/app/api/admin/portal-coverage/profiles/[id]/playbooks/route");
    const draftResponse=await playbookApi.POST(new Request("http://localhost/api/admin/portal-coverage/profiles",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({behaviors:["lever_apply_v1"],changeSummary:"reviewed second version",stepFingerprints:["a".repeat(64)],captureId})}),{params:{id:profileId}});
    expect(draftResponse.status).toBe(201);
    const draft=(await draftResponse.json() as {playbook:{id:string}}).playbook;
    const approveResponse=await playbookApi.PATCH(new Request("http://localhost/api/admin/portal-coverage/profiles",{method:"PATCH",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({playbookId:draft.id})}),{params:{id:profileId}});
    expect(approveResponse.status).toBe(200);
    const caseApi=await import("@/app/api/admin/portal-coverage/cases/[id]/route");
    const scoped=await basePool!.connect();
    try{await scoped.query(`SET search_path TO ${schema},public`);await scoped.query(`UPDATE portal_discovery_cases SET route_prefix='/acme/jobs/~' WHERE id=$1`,[caseId]);}
    finally{scoped.release();}
    const linkResponse=await caseApi.PATCH(new Request("http://localhost/api/admin/portal-coverage/cases",{method:"PATCH",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({action:"link_playbook",playbookId:draft.id})}),{params:{id:caseId}});
    expect(linkResponse.status,JSON.stringify(await linkResponse.clone().json())).toBe(200);
    const assignResponse=await caseApi.PATCH(new Request("http://localhost/api/admin/portal-coverage/cases",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"assign_to_me"})}),{params:{id:caseId}});
    expect(assignResponse.status).toBe(200);
    const resolveResponse=await caseApi.PATCH(new Request("http://localhost/api/admin/portal-coverage/cases",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"resolve",manualDisposition:"known_behavior"})}),{params:{id:caseId}});
    expect(resolveResponse.status,JSON.stringify(await resolveResponse.clone().json())).toBe(200);
  });
  it.skipIf(!enabled||!loopback)("rejects stale or cross-worker lease bindings before writing a portal case",async()=>{
    const digest=(value:string)=>createHash("sha256").update(value).digest("hex");
    const credential="e".repeat(64),currentLease="d".repeat(64),otherLease="f".repeat(64);
    const current=await record({queueJobId:queuePinned,type:"profile_drift",reasonCode:"portal_form_fingerprint_changed",
      profileId,profileKey:"lever_acme",leaseBinding:{workerCredentialHash:credential,leaseTokenHash:currentLease},
      observedRouteFingerprint:"c".repeat(64),observedFormFingerprint:"b".repeat(64)});
    expect(current?.duplicate).toBe(false);
    const stale=await record({queueJobId:queuePinned,type:"profile_drift",reasonCode:"portal_form_fingerprint_changed",
      profileId,profileKey:"lever_acme",leaseBinding:{workerCredentialHash:credential,leaseTokenHash:otherLease},
      observedRouteFingerprint:"c".repeat(64),observedFormFingerprint:"b".repeat(64)});
    const crossWorker=await record({queueJobId:queuePinned,type:"profile_drift",reasonCode:"portal_form_fingerprint_changed",
      profileId,profileKey:"lever_acme",leaseBinding:{workerCredentialHash:digest("another-worker"),leaseTokenHash:currentLease},
      observedRouteFingerprint:"c".repeat(64),observedFormFingerprint:"b".repeat(64)});
    expect(stale).toBeNull();
    expect(crossWorker).toBeNull();
    const counts=await basePool!.query(`SELECT (SELECT count(*)::int FROM portal_discovery_cases WHERE case_type='profile_drift') AS cases,
      (SELECT count(*)::int FROM portal_discovery_case_occurrences WHERE queue_job_id=$1) AS occurrences,
      (SELECT count(*)::int FROM portal_discovery_case_events WHERE case_id=$2 AND event_type='created') AS created_events`,[queuePinned,current?.id]);
    expect(counts.rows[0]).toEqual({cases:1,occurrences:1,created_events:1});
  });
  it.skipIf(!enabled||!loopback)("migration 194 keeps one named policy check, default human_only, and rejects unknown values in the database",async()=>{
    const client=await basePool!.connect();
    try{
      await client.query(`SET search_path TO ${schema},public`);
      const checks=await client.query(`SELECT conname,pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conrelid='portal_playbook_versions'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%account_policy%'`);
      expect(checks.rows).toHaveLength(1);
      expect(checks.rows[0].conname).toBe("portal_playbook_versions_account_policy_check");
      expect(checks.rows[0].def).toContain("human_only");
      expect(checks.rows[0].def).toContain("bot_account_v1");
      const def=await client.query(`SELECT column_default FROM information_schema.columns
        WHERE table_schema=$1 AND table_name='portal_playbook_versions' AND column_name='account_policy'`,[schema]);
      expect(def.rows[0].column_default).toContain("human_only");
      await expect(client.query(`INSERT INTO portal_playbook_versions(profile_id,version,account_policy,change_summary)
        VALUES ($1,99,'auto','bad')`,[profileId])).rejects.toThrow();
    }finally{client.release();}
  });
  it.skipIf(!enabled||!loopback)("creates a bot_account_v1 playbook, approves it, and the resolver returns it; default stays human_only; unknown policy is a 400",async()=>{
    const playbookApi=await import("@/app/api/admin/portal-coverage/profiles/[id]/playbooks/route");
    const post=(extra:Record<string,unknown>)=>playbookApi.POST(new Request("http://localhost/api/admin/portal-coverage/profiles",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({behaviors:["lever_apply_v1"],changeSummary:"account policy test",stepFingerprints:["a".repeat(64)],captureId,...extra})}),{params:{id:profileId}});
    const rowFor=async(id:string)=>(await basePool!.query(`SELECT account_policy,change_summary FROM ${schema}.portal_playbook_versions WHERE id=$1`,[id])).rows[0];
    const approve=async(id:string)=>playbookApi.PATCH(new Request("http://localhost/api/admin/portal-coverage/profiles",{method:"PATCH",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({playbookId:id})}),{params:{id:profileId}});

    const defaulted=await post({});
    expect(defaulted.status).toBe(201);
    const defaultedId=(await defaulted.json() as {playbook:{id:string}}).playbook.id;
    expect((await rowFor(defaultedId)).account_policy).toBe("human_only");
    expect((await rowFor(defaultedId)).change_summary).toBe("account policy test");

    for(const bad of ["auto","",null,1,"BOT_ACCOUNT_V1",["bot_account_v1"]]){
      const rejected=await post({accountPolicy:bad});
      expect(rejected.status,JSON.stringify(bad)).toBe(400);
    }
    const tooLong=await post({accountPolicy:"bot_account_v1",changeSummary:"x".repeat(490)});
    expect(tooLong.status).toBe(400);

    const created=await post({accountPolicy:"bot_account_v1"});
    expect(created.status).toBe(201);
    const botId=(await created.json() as {playbook:{id:string}}).playbook.id;
    const stored=await rowFor(botId);
    expect(stored.account_policy).toBe("bot_account_v1");
    expect(stored.change_summary).toContain("[account policy: bot_account_v1]");

    // A draft is never resolved; approving it makes it the current version.
    expect((await approve(botId)).status).toBe(200);
    const resolved=await resolver({jobUrl:"https://jobs.lever.co/acme/12345"});
    expect(resolved.status).toBe("approved");
    if(resolved.status==="approved")expect(resolved.profile.accountPolicy).toBe("bot_account_v1");

    const admin=await import("@/app/api/admin/portal-coverage/route");
    const listed=await (await admin.GET(new Request("http://localhost/api/admin/portal-coverage?offset=0"))).json() as
      {profiles:Array<{id:string;playbooks:Array<{id:string;accountPolicy:string}>}>};
    expect(listed.profiles.find(p=>p.id===profileId)?.playbooks.find(b=>b.id===botId)?.accountPolicy).toBe("bot_account_v1");

    // A later default draft goes back to human_only once approved.
    const reverted=await post({accountPolicy:"human_only"});
    expect(reverted.status).toBe(201);
    const revertedId=(await reverted.json() as {playbook:{id:string}}).playbook.id;
    expect((await approve(revertedId)).status).toBe(200);
    const after=await resolver({jobUrl:"https://jobs.lever.co/acme/12345"});
    expect(after.status==="approved"&&after.profile.accountPolicy).toBe("human_only");

    // A stored value outside the supported set (for example from a future schema) is held, not served.
    await basePool!.query(`ALTER TABLE ${schema}.portal_playbook_versions DROP CONSTRAINT portal_playbook_versions_account_policy_check`);
    try{
      await basePool!.query(`UPDATE ${schema}.portal_playbook_versions SET account_policy='auto' WHERE id=$1`,[revertedId]);
      const held=await resolver({jobUrl:"https://jobs.lever.co/acme/12345"});
      expect(held.status).toBe("not_approved");
      if(held.status==="not_approved")expect(held.reasonCode).toBe("portal_playbook_account_policy_unsupported");
    }finally{
      await basePool!.query(`UPDATE ${schema}.portal_playbook_versions SET account_policy='human_only' WHERE id=$1`,[revertedId]);
      await basePool!.query(`ALTER TABLE ${schema}.portal_playbook_versions ADD CONSTRAINT portal_playbook_versions_account_policy_check CHECK (account_policy IN ('human_only','bot_account_v1'))`);
    }
  });  it.skipIf(!enabled||!loopback)("requires a separate generic reviewer and opt-in on a configured origin",async()=>{
    const api=await import("@/app/api/admin/portal-coverage/profiles/[id]/playbooks/route");
    const origin="https://careers.example.org",id=randomUUID(),capture=randomUUID(),other=randomUUID();
    const flags:Record<string,string>={AI_APPLY_PORTAL_ACCESS_V1:"true",JOB_APPLICATION_ROUTES_ENABLED:"true",
      AI_APPLY_GENERIC_FORMS_V1:"true",AI_APPLY_ATS_PREPARATION_SITES:JSON.stringify([{portal:"generic",origin}])};
    const saved=Object.keys(flags).map(k=>[k,process.env[k]] as const);
    const actions=["generic_form_apply_v1"],steps=["d".repeat(64)];
    const request=(body:unknown)=>new Request("http://localhost/api/admin/portal-coverage/profiles",{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    const post=(extra={})=>api.POST(request({behaviors:actions,changeSummary:"approved forms",
      stepFingerprints:steps,captureId:capture,...extra}),{params:{id}});
    try{
      await basePool!.query(`INSERT INTO ${schema}.profiles VALUES ($1)`,[other]);
      await basePool!.query(`INSERT INTO ${schema}.portal_profiles(id,origin,route_prefix,profile_key)
        VALUES($1,$2,'/acme','generic_request')`,[id,origin]);
      await basePool!.query(`INSERT INTO ${schema}.portal_step_fingerprint_captures(id,capture_key,source,origin,
        route_prefix,worker_version,step_form_fingerprints,status,submitted_by,reviewed_by,reviewed_at)
        VALUES($1,'generic-test','synthetic_sandbox',$2,'/acme','test',$3,'approved',$4,$5,now())`,[capture,origin,steps,actorId,other]);
      vi.stubEnv("AI_APPLY_GENERIC_FORMS_V1",undefined);
      expect((await post()).status).toBe(400);
      for(const [k,v] of Object.entries(flags))vi.stubEnv(k,v);
      expect((await post({accountPolicy:"bot_account_v1"})).status).toBe(400);
      expect((await post({behaviors:[...actions,"generic_form_inspect_v1"]})).status).toBe(400);
      const response=await post();
      expect(response.status).toBe(201);
      const playbookId=(await response.json()).playbook.id;
      const approve=()=>api.PATCH(request({playbookId}),{params:{id}});
      expect((await approve()).status).not.toBe(200);
      await basePool!.query(`UPDATE ${schema}.portal_playbook_versions SET created_by=$2 WHERE id=$1`,[playbookId,other]);
      expect((await approve()).status).toBe(200);
      expect(await resolver({jobUrl:origin+"/acme/jobs/123"})).toMatchObject({status:"approved",profile:{behaviors:actions}});
    }finally{for(const [k,v] of saved)vi.stubEnv(k,v);}
  });
  it.skipIf(!enabled||!loopback)("prepares a pending attended capture from the authenticated embedded observation without changing its fingerprint",async()=>{
    const origin="https://careers.formlabs.com",prefix="/job/8456705/apply",saved=origin+prefix+"/?gh_jid=8456705";
    const application=randomUUID(),queue=randomUUID(),worker=randomUUID(),profile=randomUUID();
    const rawCredential="tbwq_"+"c".repeat(64),rawLease="tblq_"+"d".repeat(64);
    const digest=(value:string)=>createHash("sha256").update(value).digest("hex");
    await basePool!.query(`INSERT INTO ${schema}.applications(id) VALUES($1)`,[application]);
    await basePool!.query(`INSERT INTO ${schema}.browser_worker_queue_workers(id,label,credential_hash) VALUES($1,'attended embedded fixture',$2)`,[worker,digest(rawCredential)]);
    await basePool!.query(`INSERT INTO ${schema}.browser_worker_queue_jobs(id,application_id,job_url,worker_id,status,attempt,profile_version,lease_token_hash,lease_expires_at)
      VALUES($1,$2,$3,$4,'leased',1,'fixture-v1',$5,now()+interval '5 minutes')`,[queue,application,saved,worker,digest(rawLease)]);
    const request=new Request("http://localhost/api/browser-worker/v3/portal-profiles/cases",{headers:{Authorization:"Bearer "+rawCredential,"X-Browser-Worker-Lease":rawLease}});
    const {recordPortalDiscoveryCase}=await import("@/server/services/portalCoverageService");
    const fingerprint="e".repeat(64);
    const evidence={adapterId:"greenhouse_embedded_apply_v1",reasonCode:"portal_novel_route",workerVersion:"1.0.0"};
    const observed=await recordPortalDiscoveryCase(request,{queueJobId:queue,origin,routePrefix:prefix,applicationId:application,
      type:"novel_route",observedRouteFingerprint:"f".repeat(64),observedFormFingerprint:fingerprint,evidence});
    expect((await basePool!.query(`SELECT evidence FROM ${schema}.portal_discovery_cases WHERE id=$1`,[observed.caseId])).rows[0].evidence).toEqual(evidence);
    const api=await import("@/app/api/admin/portal-coverage/cases/[id]/capture/route");
    const post=(body:unknown)=>api.POST(new Request("http://localhost/api/admin/portal-coverage/cases/"+observed.caseId+"/capture",{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}),{params:{id:observed.caseId}});
    expect((await post({reviewed:false})).status).toBe(400);
    expect((await post({reviewed:true})).status).toBe(409);
    await basePool!.query(`INSERT INTO ${schema}.portal_profiles(id,profile_key,origin,route_prefix,status)
      VALUES($1,'formlabs_attended_fixture',$2,$3,'pending')`,[profile,origin,prefix]);
    expect((await post({reviewed:true})).status).toBe(409);
    await basePool!.query(`UPDATE ${schema}.browser_worker_queue_jobs SET status='needs_human',completed_at=now(),
      result='{"status":"needs_human","reason":"portal_discovery_only","missingQuestions":[]}'::jsonb WHERE id=$1`,[queue]);
    const prepared=await post({reviewed:true});
    expect(prepared.status,JSON.stringify(await prepared.clone().json())).toBe(201);
    const capture=(await prepared.json() as {capture:{id:string;status:string;duplicate:boolean}}).capture;
    expect(capture).toMatchObject({status:"pending",duplicate:false});
    const stored=(await basePool!.query(`SELECT source,origin,route_prefix,worker_version,step_form_fingerprints,
      status,submitted_by,reviewed_by FROM ${schema}.portal_step_fingerprint_captures WHERE id=$1`,[capture.id])).rows[0];
    expect(stored).toEqual({source:"attended_capture",origin,route_prefix:prefix,worker_version:"1.0.0",
      step_form_fingerprints:[fingerprint],status:"pending",submitted_by:actorId,reviewed_by:null});
    const replay=await post({reviewed:true});
    expect(replay.status).toBe(200);
    expect((await replay.json() as {capture:{id:string;duplicate:boolean}}).capture).toMatchObject({id:capture.id,duplicate:true});
    const nextQueue=randomUUID();
    await basePool!.query(`INSERT INTO ${schema}.browser_worker_queue_jobs(id,application_id,job_url,worker_id,status,attempt,profile_version,lease_token_hash,lease_expires_at)
      VALUES($1,$2,$3,$4,'leased',1,'fixture-v1',$5,now()+interval '5 minutes')`,[nextQueue,application,saved,worker,digest(rawLease)]);
    expect((await post({reviewed:true})).status).toBe(409);
    const repeated=await recordPortalDiscoveryCase(request,{queueJobId:nextQueue,origin,routePrefix:prefix,applicationId:application,
      type:"novel_route",observedRouteFingerprint:"f".repeat(64),observedFormFingerprint:fingerprint,evidence});
    expect(repeated).toMatchObject({caseId:observed.caseId,duplicate:true});
    expect((await basePool!.query(`SELECT queue_job_id FROM ${schema}.portal_discovery_case_occurrences WHERE case_id=$1`,[observed.caseId])).rows)
      .toEqual([{queue_job_id:nextQueue}]);
    expect((await post({reviewed:true})).status).toBe(409);
    await basePool!.query(`UPDATE ${schema}.browser_worker_queue_jobs SET status='needs_human',completed_at=now(),
      result='{"status":"needs_human","reason":"portal_discovery_only","missingQuestions":[]}'::jsonb WHERE id=$1`,[nextQueue]);
    expect((await post({reviewed:true})).status).toBe(200);
    await basePool!.query(`UPDATE ${schema}.portal_discovery_cases SET status='resolved' WHERE id=$1`,[observed.caseId]);
    expect((await post({reviewed:true})).status).toBe(409);
    expect((await basePool!.query(`SELECT count(*)::int AS count FROM ${schema}.portal_step_fingerprint_captures WHERE id=$1`,[capture.id])).rows[0].count).toBe(1);
  });
  it.skipIf(!enabled||!loopback)("enrolls an embedded Greenhouse posting only from its exact approved observation",async()=>{
    const origin="https://careers.formlabs.com", prefix="/job/12345/apply", saved=origin+prefix+"/?gh_jid=12345";
    const fingerprint="c".repeat(64), routeFingerprint="d".repeat(64);
    const application=randomUUID(),queue=randomUUID(),worker=randomUUID(),profile=randomUUID(),capture=randomUUID();
    const rawCredential="tbwq_"+"a".repeat(64),rawLease="tblq_"+"b".repeat(64);
    const digest=(value:string)=>createHash("sha256").update(value).digest("hex");
    const request=new Request("http://localhost/api/browser-worker/v3/portal-cases",{headers:{Authorization:"Bearer "+rawCredential,"X-Browser-Worker-Lease":rawLease}});
    const {recordPortalDiscoveryCase}=await import("@/server/services/portalCoverageService");
    const body={queueJobId:queue,origin,routePrefix:prefix,applicationId:application,type:"novel_route",observedRouteFingerprint:routeFingerprint,
      observedFormFingerprint:fingerprint,evidence:{adapterId:"greenhouse_embedded_apply_v1",reasonCode:"portal_novel_route"}};
    await basePool!.query(`INSERT INTO ${schema}.applications(id) VALUES($1)`,[application]);
    await basePool!.query(`INSERT INTO ${schema}.browser_worker_queue_workers(id,label,credential_hash) VALUES($1,'embedded fixture',$2)`,[worker,digest(rawCredential)]);
    await basePool!.query(`INSERT INTO ${schema}.browser_worker_queue_jobs(id,application_id,job_url,worker_id,status,attempt,profile_version,lease_token_hash,lease_expires_at)
      VALUES($1,$2,$3,$4,'leased',1,'fixture-v1',$5,now()+interval '5 minutes')`,[queue,application,saved,worker,digest(rawLease)]);
    expect(await resolver({jobUrl:saved})).toEqual({status:"not_enrolled"});
    await expect(recordPortalDiscoveryCase(request,{...body,routePrefix:prefix.replace("12345","54321")})).rejects.toMatchObject({status:409});
    const observed=await recordPortalDiscoveryCase(request,body);
    expect((await basePool!.query(`SELECT origin,route_prefix FROM ${schema}.portal_discovery_cases WHERE id=$1`,[observed.caseId])).rows[0])
      .toEqual({origin,route_prefix:prefix});
    const legacy=await recordPortalDiscoveryCase(request,{...body,routePrefix:"/job/~/apply",evidence:{reasonCode:"portal_novel_route"}});
    expect(legacy.caseId).not.toBe(observed.caseId);
    expect(await resolver({jobUrl:saved})).toEqual({status:"not_enrolled"});

    await basePool!.query(`INSERT INTO ${schema}.portal_profiles(id,profile_key,origin,route_prefix,status) VALUES($1,'formlabs_fixture',$2,$3,'pending')`,[profile,origin,prefix]);
    await basePool!.query(`INSERT INTO ${schema}.portal_step_fingerprint_captures(id,capture_key,source,origin,route_prefix,worker_version,step_form_fingerprints,status)
      VALUES($1,'formlabs-fixture','attended_capture',$2,$3,'fixture-v1',ARRAY[$4]::text[],'approved')`,[capture,origin,prefix,fingerprint]);
    const playbookApi=await import("@/app/api/admin/portal-coverage/profiles/[id]/playbooks/route");
    const behaviors=["generic_form_inspect_v1","greenhouse_embedded_apply_v1"];
    const post=(input:Record<string,unknown>,id=profile)=>playbookApi.POST(new Request("http://localhost/api/admin/portal-coverage/profiles",{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({behaviors,changeSummary:"Embedded Greenhouse fixture",stepFingerprints:[fingerprint],captureId:capture,...input})}),{params:{id}});
    expect((await post({accountPolicy:"bot_account_v1"})).status).toBe(400);
    expect((await post({behaviors:["greenhouse_embedded_apply_v1"]})).status).toBe(400);
    expect((await post({stepFingerprints:[fingerprint,fingerprint]})).status).toBe(400);
    expect((await post({captureId,stepFingerprints:["a".repeat(64)]},profileId)).status).toBe(400);
    const drafted=await post({});
    expect(drafted.status).toBe(201);
    const id=(await drafted.json() as {playbook:{id:string}}).playbook.id;
    expect(await resolver({jobUrl:saved})).toMatchObject({status:"not_approved"});
    const approved=await playbookApi.PATCH(new Request("http://localhost/api/admin/portal-coverage/profiles",{
      method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({playbookId:id})}),{params:{id:profile}});
    expect(approved.status).toBe(200);
    expect(await resolver({jobUrl:saved})).toMatchObject({status:"approved",profile:{behaviors,accountPolicy:"human_only",stepFingerprints:[fingerprint]}});
    expect(await resolver({jobUrl:saved.replace("gh_jid=12345","gh_jid=54321")})).toMatchObject({status:"not_approved",reasonCode:"portal_playbook_behavior_unsupported"});
    await basePool!.query(`UPDATE ${schema}.portal_step_fingerprint_captures SET status='rejected' WHERE id=$1`,[capture]);
    expect(await resolver({jobUrl:saved})).toMatchObject({status:"not_approved",reasonCode:"portal_playbook_fingerprint_missing"});
  });
});
