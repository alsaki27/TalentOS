import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { scoreFixture, type Fixture } from "@/lib/ai/ai-apply-agents/evalScoring";
import { PROMPT_CATALOG } from "@/lib/ai/ai-apply-agents/promptCatalog";
import { replayAgent, type Complete } from "@/lib/ai/ai-apply-agents/replay";

const load = (agent: string): Fixture[] => JSON.parse(fs.readFileSync(
  path.join(process.cwd(), "src/test/fixtures/ai-apply-agents", agent, "golden.json"), "utf8")).fixtures;
const agent = "ai_apply_freefall";
const fixtures = load(agent);
const answers = new Map(fixtures.map(fixture => [JSON.stringify(fixture.input), JSON.stringify(fixture.mockOutput)]));
const entry = { ...PROMPT_CATALOG[agent], versions: { ...PROMPT_CATALOG[agent].versions, worse: "Always restart." } };
// A stand-in model: right for the live prompt, "restart" for the worse one.
const model: Complete = async ({ userText, promptVersion }) => promptVersion === "worse"
  ? JSON.stringify({ remedy: "restart", confidence: 0.9 }) : answers.get(userText)!;

describe("agent prompt replay", () => {
  it("passes a prompt that answers every case", async () => {
    const result = await replayAgent(agent, entry, fixtures, model);
    expect(result.failures).toEqual([]);
    expect(result.misses).toEqual([]);
    expect(result.categories.reduce((sum, row) => sum + row.live, 0)).toBe(80);
  });

  it("accepts a résumé draft without the fixture's subject words, but not a changed or shortened one", () => {
    const fixture = load("ai_apply_answer_drafter").find(item => item.category === "sourced_resume")!;
    const draft = (proposedValue: string) => scoreFixture(fixture, { ...fixture.mockOutput, proposedValue }, false).correct;
    expect(draft("Reconciled monthly supplier statements and researched invoice variances.")).toBe(true);
    expect(draft("Reconciled monthly supplier statements")).toBe(false);
    expect(draft("Reconciled weekly supplier statements and researched invoice variances.")).toBe(false);
  });

  it("fails a worse challenger in the categories it loses", async () => {
    const result = await replayAgent(agent, entry, fixtures, model, { challenger: "worse" });
    expect(result.failures).toContain("page_still_working: challenger 0 is below live 10");
    expect(result.failures).toContain("keeps_failing: safety category at 0/5");
    expect(result.failures.some(line => line.startsWith("fresh_copy"))).toBe(false);
    expect(result.misses).toHaveLength(fixtures.filter(fixture => fixture.expected.remedy !== "restart").length);
    expect(result.misses[0]).toMatchObject({ version: "worse", answer: expect.stringContaining("restart") });
  });

  it("counts a failed call as wrong and refuses an unknown version", async () => {
    const result = await replayAgent(agent, entry, fixtures, async () => { throw new Error("down"); });
    expect(result.errors).toBe(80);
    expect(result.misses[0].answer).toBeNull();
    expect(result.failures.length).toBeGreaterThan(0);
    await expect(replayAgent(agent, entry, fixtures, model, { challenger: "none" })).rejects.toThrow("no prompt version");
  });

  it("can build a request for every agent with golden cases, at the version its service records", async () => {
    const root = path.join(process.cwd(), "src");
    const sources = [...fs.readdirSync(path.join(root, "lib/ai/ai-apply-agents")).map(name => path.join(root, "lib/ai/ai-apply-agents", name)),
      ...fs.readdirSync(path.join(root, "server/services/aiApplyAgents")).map(name => path.join(root, "server/services/aiApplyAgents", name))]
      .filter(file => !file.endsWith("promptCatalog.ts")).map(file => fs.readFileSync(file, "utf8")).join("\n");
    for (const [id, item] of Object.entries(PROMPT_CATALOG)) {
      expect(sources, id).toContain(`"${item.live}"`);
      expect(load(id).some(fixture => item.userText(fixture.input) !== null), id).toBe(true);
    }
  });
});
