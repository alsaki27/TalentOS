import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { middleware } from "@/middleware";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as list, POST as enqueue } from "@/app/api/browser-worker/v3/jobs/route";
import { POST as register } from "@/app/api/browser-worker/v3/workers/route";
import { POST as claim } from "@/app/api/browser-worker/v3/claims/route";
import { POST as checkIn } from "@/app/api/browser-worker/v3/check-in/route";
import { POST as availability } from "@/app/api/browser-worker/v3/availability/route";
import { POST as record } from "@/app/api/browser-worker/v3/jobs/[id]/result/route";
import { POST as authorize } from "@/app/api/browser-worker/v3/jobs/[id]/browser-attempt/route";
import { POST as receipt } from "@/app/api/browser-worker/v3/jobs/[id]/browser-receipt/route";
import { POST as observe } from "@/app/api/browser-worker/v3/jobs/[id]/submission-observation/route";
import { browserQueueJobUrl } from "@/lib/browserWorkerQueuePosting";
import { validateBrowserQueueResult } from "@/server/services/browserWorkerQueueService";
import { readPrepareJson } from "@/server/services/browserWorkerPrepareService";
import { clearAutomationControlCache } from "@/server/services/automationControls";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  queryOne: vi.fn(),
  connectionQuery: vi.fn(),
  transaction: vi.fn(),
  requireCurrentUser: vi.fn(),
}));
vi.mock("@/server/db/neon", () => ({
  query: mocks.query,
  queryOne: mocks.queryOne,
  sql: () => ({ query: mocks.connectionQuery, transaction: mocks.transaction }),
}));
vi.mock("@/lib/auth", () => ({
  MASTER_DATA_MANAGER_ROLES: ["admin", "manager"],
  requireCurrentUser: mocks.requireCurrentUser,
}));
vi.mock("@/lib/resumeStorage", () => ({ downloadResumeFile: vi.fn() }));

const applicationId = "10000000-0000-4000-8000-000000000001";

it("has room for 100 profile versions plus site origins and bounds streamed registry input", async () => {
  const profiles=Array.from({length:100},(_,i)=>{
    const candidateId="00000000-0000-4000-8000-"+i.toString().padStart(12,"0");
    return {candidateId,profileRef:candidateId,profileVersion:"v".repeat(128)};
  });
  const origins=Array.from({length:32},(_,i)=>"https://"+("a".repeat(60)+".").repeat(3)+"b".repeat(54)+i+".test");
  const body={profiles,browserSubmissionOrigins:origins,timeZone:"UTC",acceptingClaims:true,nextOpenAt:null};
  expect(JSON.stringify(body).length).toBeGreaterThan(32*1024);
  await expect(readPrepareJson(post("availability",body))).rejects.toMatchObject({status:413});
  await expect(readPrepareJson(post("availability",body),64)).resolves.toEqual(body);
  vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true"); vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED","true");
  try {
    for (const handler of [claim,availability,checkIn]) {
      expect((await handler(post("worker",{oversized:"x".repeat(65536)}))).status).toBe(413);
    }
  } finally { vi.unstubAllEnvs(); }
});
const workerId = "10000000-0000-4000-8000-000000000002";
const operatorId = "10000000-0000-4000-8000-000000000003";
const requestId = "10000000-0000-4000-8000-000000000004";
const origin = "https://talentos.example.test";
const workerHeaders = {
  Authorization: `Bearer tbwq_${"a".repeat(64)}`,
  "X-Browser-Worker-Lease": `tblq_${"b".repeat(64)}`,
};

function post(path: string, body: object, headers: HeadersInit = { Origin: origin }) {
  return new Request(`${origin}/api/browser-worker/v3/${path}`, {
    method: "POST", body: JSON.stringify(body), headers,
  });
}

describe("dedicated browser worker queue routes", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
    // These legacy route tests exercise the explicitly enabled grant path.
    vi.stubEnv("AI_APPLY_AUTOMATED_FINAL_ACTION_ENABLED", "true");
    vi.stubEnv("TALENTOS_BASE_URL", origin);
    mocks.requireCurrentUser.mockResolvedValue({ response: null, context: { user: { id: operatorId } } });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("requires a registered PC for color sync and a same-origin manager for worker edits", async () => {
    const {POST:colors}=await import("@/app/api/browser-worker/v3/window-colors/route");
    const {GET:list}=await import("@/app/api/browser-worker/v3/workers/route");
    const {PATCH:edit}=await import("@/app/api/browser-worker/v3/workers/[id]/route");
    const machine=post("window-colors",{},{Authorization:workerHeaders.Authorization});
    expect((await middleware(new NextRequest(machine))).headers.get("x-middleware-next")).toBe("1");
    expect((await colors(post("window-colors",{}))).status).toBe(401);
    mocks.queryOne.mockResolvedValueOnce({colors:{}});
    expect(await (await colors(machine)).json()).toEqual({colors:{}});
    expect(mocks.requireCurrentUser).not.toHaveBeenCalled();
    const params={params:{id:workerId}};
    const settings={revision:0,label:"PC",paused:true,limit:1};
    expect((await edit(post("workers",settings,{}),params)).status).toBe(403);
    expect((await edit(post("workers",settings,{Origin:"https://untrusted.test"}),params)).status).toBe(403);
    mocks.queryOne.mockResolvedValueOnce({revision:1});
    expect((await edit(post("workers",settings),params)).status).toBe(200);
    expect(mocks.requireCurrentUser).toHaveBeenCalledWith(["admin","manager"]);
    mocks.requireCurrentUser.mockResolvedValueOnce({response:new Response(null,{status:403})});
    expect((await list()).status).toBe(403);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  describe("claim interruption", () => {
    const profiles = [{ candidateId: applicationId, profileRef: applicationId, profileVersion: "v1" }];
    const send = () => claim(post("claims", { profiles }, workerHeaders));
    const empty = [[], [{ authorized:true, deferred:false, job:null }]];
    const outcome = "X-TalentOS-Claim-Outcome";
    beforeEach(() => {
      vi.stubEnv("AI_APPLY_QUEUE_ENABLED","false");
      mocks.connectionQuery.mockImplementation(text => text);
      vi.spyOn(console,"error").mockImplementation(()=>{});
    });
    afterEach(() => vi.restoreAllMocks());
    it.each(["40001","40P01"])("retries a transaction rolled back by PostgreSQL (%s) exactly once",async code=>{
      mocks.transaction.mockRejectedValueOnce({code}).mockResolvedValueOnce(empty);
      const response=await send();
      expect(response.status).toBe(204);
      expect(response.headers.get(outcome)).toBeNull();
      expect(mocks.transaction).toHaveBeenCalledTimes(2);
    });
    it("marks two explicit database rollbacks safe to repoll and never exposes the raw error",async()=>{
      mocks.transaction.mockRejectedValue({code:"40P01",message:"private query info"});
      const response=await send();
      expect(response.status).toBe(500);
      expect(mocks.transaction).toHaveBeenCalledTimes(2);
      expect(response.headers.get(outcome)).toBe("no-lease");
      expect(response.headers.get("cache-control")).toBe("no-store, private");
      expect(await response.text()).not.toContain("private");
      expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private");
    });
    it.each(["connect","statements"])("recovers a transient %s disconnect before commit exactly once",async stage=>{
      mocks.transaction.mockImplementationOnce(async (_,observer)=>{
        observer.onPgPhase(stage);
        throw Object.assign(new Error("private connection information"),{code:"ECONNRESET"});
      }).mockResolvedValueOnce(empty);
      expect((await send()).status).toBe(204);
      expect(mocks.transaction).toHaveBeenCalledTimes(2);
    });
    it("identifies a confirmed pre-commit interruption, omitting private details",async()=>{
      mocks.transaction.mockImplementation(async (_,observer)=>{
        observer.onPgPhase("connect");
        observer.onPgPhase("statements");
        throw Object.assign(new Error("private information"),{code:"57014"});
      });
      const response=await send();
      expect(response.status).toBe(500);
      expect(response.headers.get(outcome)).toBe("no-lease");
      expect(mocks.transaction).toHaveBeenCalledTimes(1);
      const logs=JSON.stringify(vi.mocked(console.error).mock.calls);
      expect(logs).toContain("claim_statements");
      expect(logs).not.toContain("private information");
    });
    it("never repeats a commit on an observed or second-try disconnect",async()=>{
      for(const retry of [false,true]){
        mocks.transaction.mockReset();
        let first=retry;
        mocks.transaction.mockImplementation(async (_,observer)=>{
          observer.onPgPhase("connect");
          observer.onPgPhase("statements");
          if(!first)observer.onPgPhase("commit");
          first=false;
          throw Object.assign(new Error("private information"),{code:"ECONNRESET"});
        });
        const response=await send();
        expect(response.status).toBe(500);
        expect(response.headers.get(outcome)).toBeNull();
        expect(mocks.transaction).toHaveBeenCalledTimes(retry?2:1);
      }
    });
    it("never retries an ambiguous commit or supplies a no-lease header for one",async()=>{
      mocks.transaction.mockRejectedValue({code:"ECONNRESET",message:"private info"});
      const response=await send();
      expect(response.status).toBe(500);
      expect(mocks.transaction).toHaveBeenCalledTimes(1);
      expect(response.headers.get(outcome)).toBeNull();
      expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private");
    });
    it("a malformed response after leasing does not grant permission to repoll",async()=>{
      mocks.transaction.mockResolvedValue([[],[{authorized:true,job:{lease_expires_at:"bad"}}]]);
      const response=await send();
      expect(response.status).toBe(500);
      expect(response.headers.get(outcome)).toBeNull();
      expect(mocks.transaction).toHaveBeenCalledTimes(1);
    });
    it("an empty poll followed by failed reset recovery can be polled again",async()=>{
      vi.stubEnv("AI_APPLY_QUEUE_ENABLED","true");
      vi.stubEnv("AI_APPLY_ROLLOUT","all");
      mocks.transaction.mockResolvedValue(empty);
      mocks.queryOne.mockImplementation(async statement=>{
        if (statement.includes("staff_reset_waiting_worker")) throw new Error("private database failure");
        return null;
      });
      const response=await send();
      expect(response.status).toBe(500);
      expect(response.headers.get(outcome)).toBe("no-lease");
      expect(mocks.transaction).toHaveBeenCalledTimes(1);
      const logged=JSON.stringify(vi.mocked(console.error).mock.calls);
      expect(logged).toContain("reset_recovery");
      expect(logged).not.toContain("private");
    });
  });

  describe("lab PC check-in", () => {
    const headers = { Authorization: workerHeaders.Authorization };
    const profiles = [operatorId, applicationId].map(candidateId =>
      ({ candidateId, profileRef: candidateId, profileVersion: "v1" }));
    const registration = { label: "Lab PC", profiles };
    beforeEach(() => { vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true"); });

    it("authenticates the PC without a staff cookie and only updates presence and profiles", async () => {
      const request = new NextRequest(post("check-in", registration, headers));
      expect((await middleware(request)).headers.get("x-middleware-next")).toBe("1");
      mocks.queryOne.mockResolvedValueOnce({ id: workerId });
      const response = await checkIn(request);
      expect(response.status).toBe(204);
      expect(response.headers.get("cache-control")).toBe("no-store, private");
      expect(mocks.queryOne).toHaveBeenCalledTimes(1);
      const [statement, values] = mocks.queryOne.mock.calls[0];
      expect(statement.replace(/\s+/g, " ")).toBe(
        "UPDATE browser_worker_queue_workers SET last_seen_at = now(), advertised_candidate_ids = $2::uuid[] " +
        "WHERE credential_hash = $1 AND revoked_at IS NULL AND label = $3 RETURNING id",
      );
      expect(values).toEqual([
        createHash("sha256").update(headers.Authorization.slice(7)).digest("hex"),
        [applicationId, operatorId], registration.label,
      ]);
      expect(mocks.query).not.toHaveBeenCalled();
      expect(mocks.requireCurrentUser).not.toHaveBeenCalled();
    });

    it("stores route capability only when canonical route schema rollout is enabled", async () => {
      vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED", "true");
      const request = new NextRequest(post("check-in", { ...registration, applicationRouteSupport: 1 }, headers));
      mocks.queryOne.mockResolvedValueOnce({ id: workerId });

      expect((await checkIn(request)).status).toBe(204);
      const [statement, values] = mocks.queryOne.mock.calls[0];
      expect(statement).toContain("application_route_support=$4::boolean");
      expect(values).toEqual([
        createHash("sha256").update(headers.Authorization.slice(7)).digest("hex"),
        [applicationId, operatorId], registration.label, true,
      ]);
    });

    it("requires an active registration and rejects pickup fields or duplicate mappings", async () => {
      expect((await checkIn(post("check-in", registration))).status).toBe(401);
      for (const body of [{ ...registration, acceptingClaims: true }, { ...registration, profiles: [] },
        { ...registration, profiles: [profiles[0], profiles[0]] }, { ...registration, label: " " }]) {
        expect((await checkIn(post("check-in", body, headers))).status).toBe(400);
      }
      expect(mocks.queryOne).not.toHaveBeenCalled();
      mocks.queryOne.mockResolvedValueOnce(null);
      expect((await checkIn(post("check-in", registration, headers))).status).toBe(401);
      vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "false");
      expect((await checkIn(post("check-in", registration, headers))).status).toBe(404);
      expect(mocks.queryOne).toHaveBeenCalledTimes(1);
    });

    it("limits worker authentication to the exact check-in POST", async () => {
      const url = origin + "/api/browser-worker/v3/check-in";
      expect((await middleware(new NextRequest(url, { headers }))).status).toBe(401);
      expect((await middleware(new NextRequest(post("check-in/extra", registration, headers)))).status).toBe(401);
    });
  });

  describe("lab PC availability", () => {
    const headers = { Authorization: workerHeaders.Authorization };
    const greenhouseOrigin = "https://job-boards.greenhouse.io";
    const state = {
      profiles: [{ candidateId: applicationId, profileRef: applicationId, profileVersion: "v1" }],
      timeZone: "UTC",
      acceptingClaims: true,
      nextOpenAt: null,
      atsPreparationOnly: true,
      atsPreparationOrigins: [greenhouseOrigin],
    };
    beforeEach(() => {
      clearAutomationControlCache();
      vi.stubEnv("AI_APPLY_QUEUE_ENABLED", "true");
      vi.stubEnv("AI_APPLY_ATS_PREPARATION_ENABLED", "true");
      vi.stubEnv("AI_APPLY_ATS_PREPARATION_SITES", JSON.stringify([{ origin: greenhouseOrigin, portal: "greenhouse" }]));
    });
    afterEach(clearAutomationControlCache);

    it("routes only the availability POST to worker bearer authentication", async () => {
      const request = new NextRequest(post("availability", state, headers));
      expect((await middleware(request)).headers.get("x-middleware-next")).toBe("1");
      expect((await availability(post("availability", state, {}))).status).toBe(401);
      expect((await middleware(new NextRequest(request.url, { headers }))).status).toBe(401);
      expect((await middleware(new NextRequest(post("availability/extra", state, headers)))).status).toBe(401);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("acknowledges an answer-only batch and visual protocol independently", async () => {
      vi.stubEnv("JOB_APPLICATION_ROUTES_ENABLED", "true");
      vi.stubEnv("AI_APPLY_PORTAL_ACCESS_V1", "true");
      vi.stubEnv("AI_APPLY_PORTAL_PLAYBOOKS_ENABLED", "true");
      vi.stubEnv("AI_APPLY_VISUAL_RECOVERY_V1", "true");
      vi.stubEnv("AI_APPLY_VISUAL_MODEL", "synthetic-v1");
      vi.stubEnv("AI_APPLY_VISUAL_MODE", "shadow");
      mocks.queryOne.mockResolvedValueOnce({ready:true});
      mocks.query.mockResolvedValueOnce([{ controls: "automation_controls", pilots: null }])
        .mockResolvedValueOnce([{ key: "ats_preparation", enabled: true }]);
      mocks.transaction.mockResolvedValueOnce([[{ id: workerId }], []]);
      const response=await availability(post("availability",state,{...headers,
        "X-TalentOS-Preparation-Scope":"answers:"+applicationId,"X-TalentOS-Visual-Recovery":"1"}));
      expect(response.status).toBe(204);
      expect(response.headers.get("X-TalentOS-Preparation-Scope")).toBe("answers");
      expect(response.headers.get("X-TalentOS-Visual-Recovery")).toBe("1");
    });

    it("accepts an approved ATS origin on the first availability request", async () => {
      mocks.query
        .mockResolvedValueOnce([{ controls: "automation_controls", pilots: null }])
        .mockResolvedValueOnce([{ key: "ats_preparation", enabled: true }]);
      mocks.transaction.mockResolvedValueOnce([[{ id: workerId }], []]);

      expect((await availability(post("availability", state, headers))).status).toBe(204);
      expect(mocks.connectionQuery.mock.calls[0][1]).toContainEqual([greenhouseOrigin]);
    });
  });

  it.each([
    ["browser-attempt", authorize], ["browser-receipt", receipt], ["submission-observation", observe],
  ] as const)("routes the %s POST to worker authentication without a staff cookie", async (action, handler) => {
    const path = `jobs/${requestId}/${action}`;
    const req = new NextRequest(post(path, {}, {}));
    expect((await middleware(req)).headers.get("x-middleware-next")).toBe("1");
    expect((await handler(req, { params: { id: requestId } })).status).toBe(401);
    expect((await handler(post(path, {}, { Authorization: workerHeaders.Authorization }), { params: { id: requestId } })).status).toBe(409);
    expect(mocks.queryOne).not.toHaveBeenCalled();
  });

  it("keeps staff operations and unrelated paths behind staff authentication", async () => {
    for (const path of ["workers", `workers/${workerId}`, "jobs", `jobs/${requestId}/reset`,
      "jobs/bad-id/browser-attempt", `jobs/${requestId}/browser-receipt/extra`]) {
      expect((await middleware(new NextRequest(post(path, {}, workerHeaders)))).status).toBe(401);
    }
    const url = `${origin}/api/browser-worker/v3/jobs/${requestId}/browser-attempt`;
    expect((await middleware(new NextRequest(url, { headers: workerHeaders }))).status).toBe(401);
  });

  it("strips tracking from a native posting and rejects deceptive or noncanonical URL shapes", () => {
    const posting = "https://www.linkedin.com/jobs/view/123";
    expect(browserQueueJobUrl(` ${posting}/?trackingId=EG%3D&refId=test `)).toBe(posting);
    expect(browserQueueJobUrl("https://www.linkedin.com/jobs/view/3d-designer-at-example-123/?refId=test")).toBe(posting);
    for (const invalid of [`${posting}#other`, `${posting}?x=1#fragment`, `${posting}/apply`,
      `${posting}${"0".repeat(25)}`, "https://www.linkedin.com.evil.test/jobs/view/123",
      "https://www.indeed.com/jobs/view/123", "https://www.linkedin.com/jobs/search/?currentJobId=123",
      "https://www.linkedin.com/jobs/collections/recommended/?currentJobId=123", "https://www.linkedin.com/jobs/view/123-456",
      "https://www.linkedin.com/jobs/view/role--123", "https://www.linkedin.com/jobs/view/role-00123",
      "https://www.linkedin.com/jobs/view/role-123/more", `${posting}?raw=space x`, `${posting}\n`]) {
      expect(browserQueueJobUrl(invalid)).toBeNull();
    }
  });

  it("returns 404 before staff or database lookups when the feature is disabled", async () => {
    vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "false");
    expect((await list(new Request(`${origin}/api/browser-worker/v3/jobs`))).status).toBe(404);
    expect(mocks.requireCurrentUser).not.toHaveBeenCalled();
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("returns a fixed grant refusal code without revealing an unrecognized request's state", async () => {
    mocks.queryOne.mockResolvedValueOnce(null);
    const response = await authorize(post("browser-attempt", {
      profileVersion: "v1", factsDigest: "b".repeat(64),
    }, workerHeaders), { params: { id: requestId } });
    expect(response.status).toBe(409);
    expect(response.headers.get("cache-control")).toBe("no-store, private");
    expect(await response.json()).toEqual({
      error: "TalentOS could not authorize this browser submission", code: "request_unavailable",
    });
  });

  it("logs an unexpected grant failure with the request ID and keeps its private details out of the response and log", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mocks.queryOne.mockRejectedValueOnce(new Error("private database details"));
      const response = await authorize(post("browser-attempt", {
        profileVersion: "v1", factsDigest: "b".repeat(64),
      }, workerHeaders), { params: { id: requestId } });
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: "Dedicated browser worker queue operation failed" });
      expect(logged.mock.calls).toEqual([["[AI Apply] Browser submission authorization failed", { requestId }]]);
    } finally {
      logged.mockRestore();
    }
  });

  it("requires a manager or admin before returning worker labels", async () => {
    mocks.requireCurrentUser.mockResolvedValueOnce({
      response: NextResponse.json({ error: "Permission denied" }, { status: 403 }),
    });
    const request = new Request(`${origin}/api/browser-worker/v3/jobs`);
    expect((await list(request)).status).toBe(403);
    expect(mocks.requireCurrentUser).toHaveBeenCalledWith(["admin", "manager"]);
    expect(mocks.query).not.toHaveBeenCalled();

    mocks.query.mockResolvedValueOnce([{ id: workerId, label: "Dedicated PC" }]);
    const response = await list(request);
    expect(response.headers.get("cache-control")).toBe("no-store, private");
    expect(await response.json()).toEqual({ enabled: true, workers: [{ id: workerId, label: "Dedicated PC" }] });
    expect(mocks.query.mock.calls[0][0]).toContain("SELECT id, label");
  });

  it.each([{}, { Origin: "https://other.example.test" }])("rejects staff writes without same-origin confirmation (%j)", async headers => {
    const response = await enqueue(post("jobs", { applicationId }, headers as HeadersInit));
    expect(response.status).toBe(403);
    expect(mocks.queryOne).not.toHaveBeenCalled();
  });

  it("returns the worker bearer once, persisting only its digest for the authenticated operator", async () => {
    mocks.queryOne.mockResolvedValueOnce({ id: workerId });
    const response = await register(post("workers", { label: "  Dedicated PC  " }));
    const { credential } = await response.json();
    expect(response.status).toBe(201);
    expect(credential).toMatch(/^tbwq_[a-f0-9]{64}$/);
    expect(mocks.queryOne.mock.calls[0][1]).toEqual([
      "Dedicated PC", createHash("sha256").update(credential).digest("hex"), operatorId,
    ]);
  });

  it("binds enqueue idempotency replay to the same application and operator", async () => {
    const row = { id: requestId, application_id: applicationId, worker_id: workerId, requested_by: operatorId, status: "queued" };
    const headers = { Origin: origin, "Idempotency-Key": "request-one" };
    mocks.queryOne.mockResolvedValueOnce(row).mockResolvedValueOnce(null).mockResolvedValueOnce(row);
    const first = await enqueue(post("jobs", { applicationId }, headers));
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({ job: { requestId, requestedBy: operatorId }, duplicate: false });
    const replay = await enqueue(post("jobs", { applicationId }, headers));
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ job: { requestId }, duplicate: true });
    mocks.queryOne.mockResolvedValueOnce(null).mockResolvedValueOnce(row);
    expect((await enqueue(post("jobs", { applicationId: workerId }, headers))).status).toBe(409);
  });

  it("rejects an invalid worker bearer or a cross-candidate profile reference", async () => {
    const profiles = [{ candidateId: applicationId, profileRef: workerId, profileVersion: "v1" }];
    expect((await claim(post("claims", { profiles }, {}))).status).toBe(401);
    expect((await claim(post("claims", { profiles }, workerHeaders))).status).toBe(400);
    expect(mocks.queryOne).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: "valid candidate and job labels",
      labels: { candidate_name: "  শারমিন রহমান  ", job_title: "Senior Developer / Platform\n Engineering", application_number:41157 },
      expectedNaming: { candidateName: "শারমিন রহমান", jobTitle: "Senior Developer / Platform Engineering" },
      expectedNumber:41157,
    },
    { label: "a missing label", labels: { candidate_name: "Example Candidate", job_title: null } },
    { label: "a control character", labels: { candidate_name: "Example Candidate", job_title: "Developer\u0007" } },
    { label: "legacy claims without labels", labels: {} },
    { label: "an invalid application number", labels: {application_number:-1} },
  ])("serializes claim expiry and handles résumé naming with $label", async ({ labels, expectedNaming, expectedNumber }) => {
    mocks.connectionQuery.mockImplementation((statement: string) => statement);
    mocks.transaction.mockResolvedValueOnce([[{ id: workerId }], [{ authorized: true, deferred: false, job: {
      id: requestId, attempt: 1, application_id: applicationId, candidate_id: applicationId, job_id: applicationId,
      lease_expires_at: "2026-11-15T07:30:59.123456+00:00", job_url: "https://www.linkedin.com/jobs/view/123",
      expected_dialog_heading: "Apply to Example", job_version: "a".repeat(64), profile_version: "v1",
      export_id: requestId, resume_version_id: workerId, content_sha256: "c".repeat(64), byte_length: 700,
      ...labels,
    } }]]);
    const profiles = [{ candidateId: applicationId, profileRef: applicationId, profileVersion: "v1" }];
    const response = await claim(post("claims", { profiles }, workerHeaders));
    expect(mocks.transaction).toHaveBeenCalledWith([
      expect.stringContaining("UPDATE browser_worker_queue_workers"),
      expect.stringContaining("WITH worker AS MATERIALIZED"),
    ], { onPgPhase: expect.any(Function) });
    expect(response.status).toBe(200);
    const envelope = await response.json();
    expect(envelope).toMatchObject({
      attempt: 1, leaseExpiresAt: "2026-11-15T07:30:59.123Z", expectedDialogHeading: "Apply to Example",
      manifest: { mode: "prepare", applicationId, profileRef: applicationId, artifact: { exportId: requestId, byteLength: 700 } },
    });
    if (expectedNaming) expect(envelope.resumeNaming).toEqual(expectedNaming);
    else expect(envelope).not.toHaveProperty("resumeNaming");
    if (expectedNumber) expect(envelope.applicationNumber).toBe(expectedNumber);
    else expect(envelope).not.toHaveProperty("applicationNumber");
  });

  it("rejects employer submission, evidence claims and fixture outcomes before writes", async () => {
    for (const result of [
      { status: "applied", reason: "confirmed" },
      { status: "submission_unknown", reason: "external_status_unknown" },
      { status: "prepared", reason: "final_review_ready", receipt: { externalReference: "unverified" } },
      { status: "needs_human", reason: "fixture_missing_required_answers" },
      { status: "needs_human", reason: "missing_verified_contact" },
    ]) {
      const response = await record(post("result", result, workerHeaders), { params: { id: requestId } });
      expect(response.status).toBe(400);
    }
    expect(mocks.queryOne).not.toHaveBeenCalled();
    expect(validateBrowserQueueResult({
      status: "needs_human", reason: "missing_required_answers", missingQuestions: ["  Are you available?  ", "Are you available?"],
    })).toEqual({ status: "needs_human", reason: "missing_required_answers", missingQuestions: ["Are you available?"] });
  });

  it("accepts a manual final Review without a submission offer", () => {
    const ready = { status: "prepared", reason: "final_review_ready", missingQuestions: [], manualReview: true };
    expect(validateBrowserQueueResult(ready)).toEqual({ status: "prepared", reason: "final_review_ready", manualReview: true });
    for (const invalid of [
      { ...ready, submissionReady: true },
      { ...ready, browserReview: true },
      { ...ready, manualReview: false },
      { ...ready, status: "needs_human" },
    ]) expect(() => validateBrowserQueueResult(invalid)).toThrow();
  });

  it("preserves the approved-email mismatch as informational metadata without changing Review readiness", () => {
    const result = { status: "prepared", reason: "final_review_ready", missingQuestions: [], manualReview: true,
      informationReason: "account_email_differs_from_answers" };
    expect(validateBrowserQueueResult(result)).toEqual({ status: "prepared", reason: "final_review_ready",
      manualReview: true, informationReason: "account_email_differs_from_answers" });
    for (const informationReason of ["unknown_reason", "person@example.test", "account_email_differs_from_answers "]) {
      expect(() => validateBrowserQueueResult({ ...result, informationReason })).toThrow();
    }
  });

  it("accepts bounded observed choices only on the matching blocker and reports ambiguous labels separately", () => {
    const question = "Location (city)";
    const result = { status: "needs_human", reason: "missing_verified_contact", missingQuestions: [question] };
    const report = { question, choices: ["City A, Region", "City B, Region"], ambiguousChoices: ["City A, Region"] };
    expect(validateBrowserQueueResult({ ...result, missingQuestionChoices: [report] }))
      .toEqual({ ...result, missingQuestionChoices: [report] });
    for (const invalid of [
      { ...report, question: "Unreported question" },
      { ...report, choices: ["City A, Region", "CITY  A, Region"], ambiguousChoices: [] },
      { ...report, ambiguousChoices: ["City C, Region"] },
      { ...report, ambiguousChoices: ["City A, Region", "City A, Region"] },
      { ...report, choices: ["a".repeat(201)], ambiguousChoices: [] },
      { ...report, choices: Array.from({ length: 21 }, (_, i) => `Place ${i}`), ambiguousChoices: [] },
    ]) {
      expect(() => validateBrowserQueueResult({ ...result, missingQuestionChoices: [invalid] })).toThrow("Invalid missing question choices");
    }
    expect(() => validateBrowserQueueResult({ status: "prepared", reason: "final_review_ready", missingQuestionChoices: [] }))
      .toThrow("Invalid missing question choices");
  });
});
