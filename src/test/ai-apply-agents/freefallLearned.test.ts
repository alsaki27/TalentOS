import { describe, expect, it } from "vitest";
import { learnedRemedy, type StuckRemedy } from "@/lib/ai/ai-apply-agents/stuckStep";
import { boardKey } from "@/lib/ai/ai-apply-agents/freefallBoard";
import { replayLearnedRule } from "@/lib/ai/ai-apply-agents/freefallReplay";

const choices: StuckRemedy[] = ["wait", "restart", "stop"];
const row = (remedy: string, cleared: number, decided: number) => ({ remedy, cleared, decided });

describe("learned Freefall rule", () => {
  it("needs twenty portal results at nine in ten, or three clean ones on the board", () => {
    expect(learnedRemedy([row("wait", 18, 20)], [], choices)).toBe("wait");
    expect(learnedRemedy([row("wait", 17, 20)], [], choices)).toBeNull();
    expect(learnedRemedy([row("wait", 19, 19)], [], choices)).toBeNull();
    expect(learnedRemedy([], [row("restart", 3, 3)], choices)).toBe("restart");
    expect(learnedRemedy([], [row("restart", 2, 2)], choices)).toBeNull();
    expect(learnedRemedy([], [row("restart", 3, 4)], choices)).toBeNull();
  });

  it("only picks an offered recovery and does not use portal results against the board's", () => {
    expect(learnedRemedy([row("refill", 20, 20)], [], choices)).toBeNull();
    expect(learnedRemedy([row("wait", 20, 20)], [row("wait", 0, 3)], choices)).toBeNull();
  });

  it("keys a board by host and employer, not by posting", () => {
    expect(boardKey("https://boards.greenhouse.io/halvard/jobs/1")).toBe(boardKey("https://boards.greenhouse.io/halvard/jobs/2"));
    expect(boardKey("https://boards.greenhouse.io/embed/job_app?for=halvard")).not.toBe(boardKey("https://boards.greenhouse.io/embed/job_app?for=meridian"));
    expect(boardKey("https://boards.greenhouse.io/embed/job_app?token=1")).toBeNull();
    expect(boardKey("not a url")).toBeNull();
  });

  it("replays in time order using earlier rows only", () => {
    const base = { portal: "lever", reason: "step_controls_changed", phase: "filling", control: "text", board: "b", source: "agent" };
    const rows = [1, 2, 3, 4].map(at => ({ ...base, at, remedy: "wait", result: "cleared" }));
    expect(replayLearnedRule(rows)).toEqual({ rows: 4, answered: 1, compared: 1, rule: 1, agent: 1 });
    expect(replayLearnedRule(rows.slice(0, 3)).answered).toBe(0);
  });
});
