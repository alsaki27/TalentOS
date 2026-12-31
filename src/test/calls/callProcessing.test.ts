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
  const state = {
    segments, minutes: null as unknown[] | null, ready: false, sql: [] as string[],
    category: null as string | null, proposed: "unsure" as string | null, wrongStyle: false, changedAtEnd: false,
  };
  db.queryOne.mockImplementation(async (sql: string) => {
    if (sql.includes("attempts = attempts + 1")) return call;
    return { kind: "unknown", category: state.category, proposed_category: state.proposed,
      has_minutes: Boolean(state.minutes), wrong_style: state.wrongStyle };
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
    if (sql.includes("DELETE FROM call_minutes")) { state.minutes = null; state.wrongStyle = false; }
    if (sql.includes("SET proposed_category")) state.proposed = params[1] as string;
    if (sql.includes("processing_state = 'ready'")) {
      state.ready = !state.changedAtEnd;
      return { rowCount: state.ready ? 1 : 0 };
    }
    return { rowCount: 1 };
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
    expect(db.execute.mock.calls.flatMap(([, params]) => params)).toContain("needs_review: minutes were not written");
  });

  it("suggests a category, and writes outreach minutes for a prospect call", async () => {
    const state = fakeDb([segment("s1", "en", "What does your service cost?")]);
    state.proposed = null;
    ai.send.mockResolvedValueOnce(answer({ category: "consultation" })).mockResolvedValueOnce(answer(minutes));
    expect((await runCallProcessing()).status).toBe("ready");
    expect(state.proposed).toBe("consultation");
    expect(ai.send.mock.calls[1][0].system).toContain("prospective client");
    expect(state.minutes![7]).toBe("consultation");
    // Only a suggestion: nothing sets the category itself.
    expect(state.sql.some((sql) => /SET category|, category =/.test(sql))).toBe(false);
  });

  it("writes minutes again when an admin's category needs the other kind", async () => {
    const state = fakeDb([segment("s1", "en", "Hello there.")]);
    state.category = "internal";
    state.minutes = [];
    state.wrongStyle = true;
    ai.send.mockResolvedValueOnce(answer(minutes));
    expect((await runCallProcessing()).status).toBe("ready");
    expect(state.minutes![7]).toBe("team");
  });

  it("goes back in the queue when the category changes just as the call finishes", async () => {
    const state = fakeDb([segment("s1", "en", "Hello there.")]);
    state.changedAtEnd = true;
    ai.send.mockResolvedValueOnce(answer(minutes));
    expect((await runCallProcessing()).status).toBe("continuing");
    expect(state.ready).toBe(false);
  });

  it("rejects a merged line made of words nobody heard", async () => {
    const state = fakeDb([segment("s1", "mixed", "we meet on Monday", "we meet Monday")]);
    ai.send.mockResolvedValueOnce(answer({ segments: [{ segment_id: "s1", text: "the salary is ninety", needs_review: false }] }))
      .mockResolvedValue(answer({ segments: [{ segment_id: "s1", text: "We meet on Monday." }] }));
    await runCallProcessing();
    expect(state.segments[0]).toMatchObject({ final_text: "we meet on Monday", needs_review: true });
  });

  it("ignores a model that looped when another one heard the line, and flags the line when it is all there is", async () => {
    const loop = { model_id: "multi_d", text: "thanks thanks thanks", status: "repetitive" };
    const both = segment("s1", "en"), alone = segment("s2", "en");
    both.hypotheses = [loop, { model_id: "bn_a", text: "thanks", status: "ok" }];
    alone.hypotheses = [loop];
    const state = fakeDb([both, alone]);
    ai.send.mockResolvedValueOnce(answer(minutes));
    await runCallProcessing();
    expect(state.segments[0]).toMatchObject({ final_text: "thanks", needs_review: false });
    expect(state.segments[1]).toMatchObject({ final_text: "thanks thanks thanks", needs_review: true });
  });

  it("leaves transcript lines alone when only the minutes fail, and says when there was no speech", async () => {
    let state = fakeDb([segment("s1", "en", "Hello there.")]);
    ai.send.mockResolvedValue(answer("not json"));
    await runCallProcessing();
    expect(state.segments[0].needs_review).toBe(false);
    state = fakeDb([]);
    await runCallProcessing();
    expect(db.execute.mock.calls.flatMap(([, params]) => params ?? [])).toContain("needs_review: no speech was found");
  });

  it("starts the minutes in a fresh tick when merging used up the time", async () => {
    const state = fakeDb([segment("s1", "bn", "এক", "দুই")]);
    const now = vi.spyOn(Date, "now");
    let clock = 0;
    now.mockImplementation(() => (clock += 3_000));
    ai.send.mockResolvedValue(answer({ segments: [{ segment_id: "s1", text: "এক", needs_review: false }] }));
    expect((await runCallProcessing()).status).toBe("continuing");
    now.mockRestore();
    expect(state.minutes).toBeNull();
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
