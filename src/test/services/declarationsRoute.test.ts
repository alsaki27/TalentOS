import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ user: vi.fn(), query: vi.fn(), facts: vi.fn(), create: vi.fn(), review: vi.fn(), origin: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  APPLICATION_WORKER_ROLES: [], DESTRUCTIVE_MANAGER_ROLES: ["admin"], requireCurrentUser: mocks.user,
  hasRole: (profile: { role: string }, roles: string[]) => roles.includes(profile.role),
}));
vi.mock("@/server/db/neon", () => ({ query: mocks.query }));
vi.mock("@/app/api/browser-worker/v2/_http", () => ({ assertStaffOperatorOrigin: mocks.origin }));
vi.mock("@/server/services/candidateApplicationFactsService", () => ({
  listCandidateApplicationFactsForCandidates: mocks.facts, createApplicationFactDraft: mocks.create, reviewApplicationFact: mocks.review,
}));

import { GET, POST } from "@/app/api/ae-assist/declarations/route";
import { STANDARD_DECLARATIONS } from "@/lib/standardDeclarations";
import { parseApplicationFactDraft } from "@/lib/candidateApplicationFacts";

const candidateId = "20000000-0000-4000-8000-000000000001";
const open = [{ candidateId, candidateName: "Avery Sample", openTickets: 2 }];
const relocate = "Are you willing to relocate?";
const fact = (question: string, reviewState = "approved") => ({ question, reviewState });
const post = (body: unknown) => POST(new Request("https://app.test/api/ae-assist/declarations", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ context: { user: { id: "u1" }, profile: { user_id: "u1", role: "application_engineer" } } });
  mocks.facts.mockResolvedValue(new Map());
  mocks.create.mockResolvedValue({ id: "f1" });
});

describe("standard declarations route", () => {
  it("lists what has no approved answer, most waiting tickets first", async () => {
    mocks.query.mockResolvedValueOnce(open).mockResolvedValueOnce([
      { candidateId, applicationId: "a1", question: relocate }, { candidateId, applicationId: "a2", question: "Are you open to relocation?" },
      { candidateId, applicationId: "a2", question: relocate },
    ]);
    mocks.facts.mockResolvedValue(new Map([[candidateId, [fact("Are you authorized to work in the United States?"), fact("Do you consent to a background check?", "draft")]]]));
    const { candidates } = await (await GET()).json();
    const needed = candidates[0].needed;
    expect(needed).toHaveLength(STANDARD_DECLARATIONS.length - 1);
    expect(needed[0]).toMatchObject({ key: "willing_to_relocate", waitingTickets: 2 });
    expect(needed.find((entry: any) => entry.key === "background_check_consent").hasDraft).toBe(true);
    expect(mocks.query.mock.calls[0][1]).toEqual(["u1", false, null]);
    expect(mocks.query.mock.calls.map(call => call[0]).join(" ")).not.toMatch(/visa|citizen|eeo_/i);
  });

  it("saves the entered answer as an approved candidate-wide fact", async () => {
    mocks.query.mockResolvedValue(open);
    const response = await post({ candidateId, key: "sponsorship_now_or_future_us", value: false });
    expect(response.status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith(candidateId, expect.objectContaining({
      question: "Do you now, or will you in the future, require sponsorship to work in the United States?",
      valueKind: "boolean", value: false, jobId: null, sourceKind: "candidate_attested", sourceRef: "staff-entry:u1", expiresAt: null,
    }), "u1", true);
  });

  it("refuses a blank value, another AE's candidate and a second answer", async () => {
    mocks.query.mockResolvedValue(open);
    expect((await post({ candidateId, key: "willing_to_relocate", value: "" })).status).toBe(400);
    expect((await post({ candidateId, key: "unknown", value: true })).status).toBe(400);
    mocks.facts.mockResolvedValue(new Map([[candidateId, [fact("Are you open to relocation?")]]]));
    expect((await post({ candidateId, key: "willing_to_relocate", value: true })).status).toBe(409);
    mocks.query.mockResolvedValue([]);
    expect((await post({ candidateId, key: "willing_to_relocate", value: true })).status).toBe(403);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("gives a start date an expiry, and every declaration passes the fact rules", async () => {
    mocks.query.mockResolvedValue(open);
    await post({ candidateId, key: "earliest_start_date", value: "2031-01-15" });
    expect(Date.parse(mocks.create.mock.calls[0][1].expiresAt)).toBeGreaterThan(Date.now());
    for (const item of STANDARD_DECLARATIONS) expect(parseApplicationFactDraft({ section: "Standard declarations", question: item.question,
      valueKind: item.type === "date" ? "date" : "boolean", disposition: "known", value: item.type === "date" ? "2031-01-15" : true,
      sourceKind: "candidate_attested", sourceRef: "staff-entry:u1", expiresAt: null }), item.key).not.toBeNull();
  });

  it("asks again once an answer has expired, and retires the old one first", async () => {
    const old = { ...fact("Earliest start date"), id: "f0", revision: 2, expiresAt: "2020-01-01T00:00:00.000Z" };
    mocks.query.mockResolvedValueOnce(open).mockResolvedValueOnce([]).mockResolvedValue(open);
    mocks.facts.mockResolvedValue(new Map([[candidateId, [old]]]));
    const { candidates } = await (await GET()).json();
    expect(candidates[0].needed.find((entry: any) => entry.key === "earliest_start_date").hasDraft).toBe(false);
    expect((await post({ candidateId, key: "earliest_start_date", value: "2031-01-15" })).status).toBe(201);
    expect(mocks.review).toHaveBeenCalledWith(candidateId, "f0", 2, "revoke", "u1");
    expect(mocks.review.mock.invocationCallOrder[0]).toBeLessThan(mocks.create.mock.invocationCallOrder[0]);
  });

  it("refuses sponsorship answers that contradict each other", async () => {
    mocks.query.mockResolvedValue(open);
    const saved = (question: string, value: boolean) => ({ ...fact(question), value });
    const now = "Do you currently require visa sponsorship to work in the United States?";
    const future = "Will you require visa sponsorship in the future to work in the United States?";
    const either = "Will you now or in the future require sponsorship to work in the United States?";
    const status = async (facts: unknown[], key: string, value: boolean) => {
      mocks.facts.mockResolvedValue(new Map([[candidateId, facts]]));
      return (await post({ candidateId, key, value })).status;
    };
    expect(await status([saved(either, false)], "sponsorship_future_us", true)).toBe(409);
    expect(await status([saved(now, false), saved(future, false)], "sponsorship_now_or_future_us", true)).toBe(409);
    expect(await status([saved(now, false)], "sponsorship_now_or_future_us", true)).toBe(201);
    expect(await status([saved(either, false)], "sponsorship_now_us", false)).toBe(201);
  });
});
