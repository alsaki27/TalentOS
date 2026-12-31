import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn(), execute: vi.fn() }));
const ai = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@/server/db/neon", () => db);
vi.mock("@/lib/ai/routing", () => ({
  assertNotTruncated: () => {},
  classifyAiErrorCode: (error: Error) => error.message.includes("Invalid model output") ? "invalid_output" : "server_error",
  callWithUsageTracking: async (_id: string, _ctx: unknown, fn: (provider: unknown) => unknown) =>
    ({ result: await fn({ send: ai.send }), providerName: "mock", model: "mock-model" }),
}));

import { runCallProcessing } from "@/server/services/callProcessing";
import { proposeCandidate } from "@/lib/calls/matchProposal";

const call = { id: "10000000-0000-4000-8000-000000000001", title: "Check-in with Test Person", attendees: [], attempts: 1 };
const answer = (value: unknown) => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }], stopReason: "end_turn" });
type Row = { segment_id: string; speaker: string; language: string; hypotheses: unknown[]; final_text: string | null; english_text: string | null; needs_review?: boolean };

// A very small stand-in for the three tables the service writes.
function fakeDb(segments: Row[]) {
  const state = { segments, minutes: null as unknown[] | null, ready: false, sql: [] as string[] };
  db.queryOne.mockImplementation(async (sql: string) => {
    if (sql.includes("attempts = attempts + 1")) return call;
    return state.minutes ? { ok: 1 } : null;
  });
  db.query.mockImplementation(async (sql: string) =>
    sql.includes("FROM candidates") ? [{ id: "c1", name: "Test Person" }] : state.segments.map((s) => ({ ...s })));
  db.execute.mockImplementation(async (sql: string, params: unknown[]) => {
    state.sql.push(sql);
    const column = sql.match(/SET (final_text|english_text) =/)?.[1] as "final_text" | "english_text" | undefined;
    if (column) for (const row of JSON.parse(params[1] as string)) {
      const segment = state.segments.find((s) => s.segment_id === row.segment_id)!;
      segment[column] = row.text;
      segment.needs_review ||= row.needs_review;
    }
    if (sql.includes("INSERT INTO call_minutes")) state.minutes = params;
    if (sql.includes("processing_state = 'ready'")) state.ready = true;
  });
  return state;
}

const segment = (id: string, language: string, ...texts: string[]): Row => ({
  segment_id: id, speaker: "Speaker 1", language, final_text: null, english_text: null,
  hypotheses: texts.map((text, i) => ({ model_id: i ? "bn_a" : "multi_d", text, status: "ok" })),
});
const minutes = { overview: "A short check-in.", points: ["Practice"], decisions: [], open_questions: [],
  action_items: [{ description: "Send the outline", owner: null, due: null, segment_id: "nowhere" }] };

beforeEach(() => vi.resetAllMocks());

describe("call processing", () => {
  it("uses no model to copy a single English hypothesis, then writes minutes and only proposes a match", async () => {
    const state = fakeDb([segment("s1", "en", "We will send the outline.")]);
    ai.send.mockResolvedValueOnce(answer(minutes));
    expect((await runCallProcessing()).status).toBe("ready");
    expect(ai.send).toHaveBeenCalledTimes(1);
    expect(state.segments[0]).toMatchObject({ final_text: "We will send the outline.", english_text: "We will send the outline." });
    expect(JSON.parse(state.minutes![6] as string)[0]).toMatchObject({ position: 1, segment_id: null });
    expect(state.ready).toBe(true);
    const match = state.sql.find((sql) => sql.includes("proposed_candidate_id"))!;
    expect(match).toContain("match_state = 'proposed'");
    expect(state.sql.join()).not.toContain("confirmed");
    // The model never sees the candidate list.
    expect(JSON.stringify(ai.send.mock.calls)).not.toContain("c1\"");
  });

  it("merges and translates Bangla segments", async () => {
    const state = fakeDb([segment("s1", "bn", "আমি আসব", "আমি আসবো")]);
    ai.send.mockResolvedValueOnce(answer({ segments: [{ segment_id: "s1", text: "আমি আসবো", needs_review: false }] }))
      .mockResolvedValueOnce(answer({ segments: [{ segment_id: "s1", text: "I will come." }] }))
      .mockResolvedValueOnce(answer(minutes));
    expect((await runCallProcessing()).status).toBe("ready");
    expect(state.segments[0]).toMatchObject({ final_text: "আমি আসবো", english_text: "I will come.", needs_review: false });
  });

  it("marks invalid output for review and invents nothing", async () => {
    const state = fakeDb([segment("s1", "bn", "আমি আসব", "আমি আসবো")]);
    ai.send.mockResolvedValue(answer("Sure! Here is the transcript."));
    expect((await runCallProcessing()).status).toBe("ready");
    expect(state.segments[0]).toMatchObject({ final_text: "আমি আসব", english_text: "", needs_review: true });
    expect(state.minutes!.slice(1, 5)).toEqual(["", "[]", "[]", "[]"]);
    expect(state.sql.some((sql) => sql.includes("needs_review: minutes"))).toBe(true);
  });

  it("requeues after a provider failure and gives up on the third", async () => {
    fakeDb([segment("s1", "bn", "এক", "দুই")]);
    ai.send.mockRejectedValue(new Error("provider down"));
    expect((await runCallProcessing()).status).toBe("retry");
    call.attempts = 3;
    expect((await runCallProcessing()).status).toBe("failed");
    call.attempts = 1;
  });
});

describe("candidate proposal", () => {
  const people = [{ id: "a", name: "Sample One" }, { id: "b", name: "Sample Two" }];
  it("needs a full name and one clear winner", () => {
    expect(proposeCandidate(people, "Sample One intro", [])?.candidateId).toBe("a");
    expect(proposeCandidate(people, "Sample intro", [])).toBeNull();
    expect(proposeCandidate(people, "Sample One and Sample Two", [])).toBeNull();
    expect(proposeCandidate(people, "Sample One", [{ name: "Sample Two", attendance: "actual" }])?.candidateId).toBe("b");
  });
});
