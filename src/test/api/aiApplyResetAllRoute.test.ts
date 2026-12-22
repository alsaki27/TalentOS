import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/ai-apply-queue/reset-all/route";

const auth = vi.hoisted(() => vi.fn());
const reset = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({
  APPLICATION_WORKER_ROLES: ["admin", "manager", "application_engineer"],
  DESTRUCTIVE_MANAGER_ROLES: ["admin", "manager"],
  hasRole: (profile: { role: string }, roles: string[]) => roles.includes(profile.role),
  requireCurrentUser: auth,
}));
vi.mock("@/server/services/aiApplyRoutingService", () => ({ resetAllAiApplyActivities: reset }));

const cursor = "ai_apply_attention/2026-12-01T10:30:00.123456+00:00/de49f65c-9a17-4fd4-8e95-d6efbe3f3bf4";
const candidateId = "8de187e7-e7a2-45ee-a69d-70a4a474b70e";
const post = (origin = "http://localhost", continuation?: string, view?: string, filters?: Record<string, string>) => {
  const url = new URL("http://localhost/api/ai-apply-queue/reset-all");
  if (continuation) url.searchParams.set("cursor", continuation);
  if (view) url.searchParams.set("view", view);
  for (const [name, value] of Object.entries(filters ?? {})) url.searchParams.set(name, value);
  return POST(new Request(url, { method: "POST", headers: { Origin: origin } }));
};

beforeEach(() => {
  vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "true");
  auth.mockResolvedValue({ context: { user: { id: "staff-user" }, profile: { user_id: "staff-user", role: "manager" } }, response: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it("scopes bulk resets to the same local activity date as the queue", async () => {
  const scope = { activityDate: "2026-03-08", activityZone: "America/New_York" };
  reset.mockResolvedValue({ resetCount: 0, skippedCount: 0, failedCount: 0, nextCursor: null });
  expect((await post(undefined, undefined, "ai_apply_history", scope)).status).toBe(200);
  expect(reset).toHaveBeenCalledWith("staff-user", null, "ai_apply_history", expect.objectContaining(scope), undefined);
  expect((await post(undefined, undefined, "ai_apply_history", { ...scope, activityDate: "2026-02-30" })).status).toBe(400);
  expect(reset).toHaveBeenCalledTimes(1);
});

it("keeps combined PC, issue and method filters and rejects single-ticket bulk requests", async () => {
  const scope = { worker: "Lab 1", method: "native", blocker: "access", action: "needs_attention", candidateId };
  reset.mockResolvedValue({ resetCount: 0, skippedCount: 0, failedCount: 0, nextCursor: null });
  expect((await post(undefined, undefined, "ai_apply_attention", scope)).status).toBe(200);
  expect(reset).toHaveBeenCalledWith("staff-user", null, "ai_apply_attention", expect.objectContaining(scope), undefined);
  const invalidFilters: Record<string,string>[] = [
    { applicationId: candidateId }, { blocker: "all" }, { method: "unknown" }, { worker: "x".repeat(121) },
  ];
  for (const invalid of invalidFilters) {
    expect((await post(undefined, undefined, "ai_apply_history", { ...scope, ...invalid })).status).toBe(400);
  }
  expect(reset).toHaveBeenCalledTimes(1);
});

it("restricts bulk reset to authenticated same-origin queue operators", async () => {
  auth.mockResolvedValueOnce({ response: new Response(null, { status: 403 }) });
  expect((await post()).status).toBe(403);
  expect(auth).toHaveBeenCalledWith(["admin", "manager", "application_engineer"]);
  expect((await post("https://outside.example")).status).toBe(403);
  vi.stubEnv("BROWSER_WORKER_QUEUE_ENABLED", "false");
  expect((await post()).status).toBe(404);
  expect(reset).not.toHaveBeenCalled();
});

it("returns the recorded counts and passes a snapshot continuation back unchanged", async () => {
  const initial = { resetCount: 23, skippedCount: 1, failedCount: 1, nextCursor: cursor, skippedReasons: { approved_pdf_unavailable: 1 } };
  const final = { resetCount: 1, skippedCount: 0, failedCount: 0, nextCursor: null, skippedReasons: {} };
  const filters = { candidateId, timeline: "3d", action: "needs_attention", source: "linkedin", search: "Electrical" };
  reset.mockResolvedValueOnce(initial);
  reset.mockResolvedValueOnce(final);
  const first = await post("http://localhost", undefined, "ai_apply_attention", filters);
  expect(first.status).toBe(200);
  expect(first.headers.get("cache-control")).toContain("no-store");
  expect(await first.json()).toEqual(initial);
  expect(reset).toHaveBeenNthCalledWith(1, "staff-user", null, "ai_apply_attention", filters, undefined);
  expect(await (await post("http://localhost", cursor, "ai_apply_attention", filters)).json()).toEqual(final);
  expect(reset).toHaveBeenNthCalledWith(2, "staff-user", cursor, "ai_apply_attention", filters, undefined);
});

it("keeps the exact 76-ticket list and assigned AE when resetting unanswered questions", async () => {
  const search = Array.from({ length:76 }, (_, i) => `A#${41000 + i}`).join(", ");
  const filters = { candidateId:"", timeline:"", action:"needs_answers", source:"lever", platform:"lever", search };
  auth.mockResolvedValueOnce({context:{ user:{id:"ae"}, profile:{user_id:"ae", role:"application_engineer"} }});
  reset.mockResolvedValueOnce({resetCount:0,skippedCount:0,failedCount:0,nextCursor:null});
  expect((await post("http://localhost", undefined, "ai_apply_attention", filters)).status).toBe(200);
  expect(reset).toHaveBeenCalledExactlyOnceWith("ae",null,"ai_apply_attention",filters,"ae");
});

it("includes a selected platform in the reset snapshot scope", async () => {
  const filters = { candidateId: "", timeline: "", action: "needs_attention", source: "", platform: "linkedin", search: "" };
  reset.mockResolvedValueOnce({ resetCount: 1, skippedCount: 0, failedCount: 0, nextCursor: null, skippedReasons: {} });
  expect((await post("http://localhost", undefined, "ai_apply_attention", filters)).status).toBe(200);
  expect(reset).toHaveBeenCalledWith("staff-user", null, "ai_apply_attention", filters, undefined);
});

it("carries route facets into the immutable bulk-reset filter snapshot", async () => {
  const filters = {
    candidateId: "", timeline: "", action: "needs_attention", source: "",
    routeStatus: "verified", destinationPlatform: "workday", search: "",
  };
  reset.mockResolvedValueOnce({ resetCount: 0, skippedCount: 0, failedCount: 0, nextCursor: null, skippedReasons: {} });
  expect((await post("http://localhost", undefined, "ai_apply_attention", filters)).status).toBe(200);
  expect(reset).toHaveBeenCalledWith("staff-user", null, "ai_apply_attention", filters, undefined);
});

it("rejects malformed filters before selecting any tickets", async () => {
  expect((await post("http://localhost", undefined, "ai_apply_history", { candidateId: "invalid" })).status).toBe(400);
  const duplicateCandidate = new Request(`http://localhost/api/ai-apply-queue/reset-all?candidateId=${candidateId}&candidateId=${candidateId}`, {
    method: "POST", headers: { Origin: "http://localhost" },
  });
  expect((await POST(duplicateCandidate)).status).toBe(400);
  expect((await post("http://localhost", undefined, "ai_apply_history", { timeline: "8d" })).status).toBe(400);
  expect((await post("http://localhost", undefined, "ai_apply_history", { source: "invalid" })).status).toBe(400);
  expect((await post("http://localhost", undefined, "ai_apply_history", { search: "a".repeat(201) })).status).toBe(400);
  expect(reset).not.toHaveBeenCalled();
});
