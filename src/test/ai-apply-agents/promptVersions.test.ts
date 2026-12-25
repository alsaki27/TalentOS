import { describe, expect, it, vi } from "vitest";
import { PROMPT_CATALOG } from "@/lib/ai/ai-apply-agents/promptCatalog";
import { PROMPT_LINES } from "@/lib/ai/ai-apply-agents/promptVersions";

const db = vi.hoisted(() => ({ queryOne: vi.fn(), query: vi.fn(), execute: vi.fn() }));
vi.mock("@/server/db/neon", () => db);
import { promotePrompt, promotionGate, setChallenger } from "@/server/services/aiApplyAgents/promptVersioning";

const id = "ai_apply_answer_matcher";
const choice = { live: null, challenger: "answer-matcher-v6", previous: null, liveSince: null };
const counts = { shadowRuns: 120, decided: 40, liveAgreed: 30, challengerAgreed: 31, keptAccepted: 28, liveRejected: 2, challengerRejected: 2 };
const rows = (c: object | null, n: object = counts) => db.queryOne.mockImplementation(async (sql: string) => sql.includes("WITH pairs") ? n : c);

describe("prompt versions", () => {
  it("names only versions the catalogue has, with the catalogue's live one as the code version", () => {
    for (const [agent, line] of Object.entries(PROMPT_LINES)) {
      expect(PROMPT_CATALOG[agent].live).toBe(line.code);
      for (const { version } of line.others) expect(PROMPT_CATALOG[agent].versions).toHaveProperty([version]);
    }
  });
  it("refuses promotion while any gate is missing", async () => {
    rows(choice);
    const trial = PROMPT_LINES[id].others[0], passed = trial.replayPassed;
    trial.replayPassed = false;
    expect((await promotionGate(id)).missing).toEqual(["The replay has not passed for this version."]);
    trial.replayPassed = true;
    try {
      expect((await promotionGate(id)).missing).toEqual([]);
      for (const short of [{ shadowRuns: 99 }, { decided: 0, liveAgreed: 0, challengerAgreed: 0 }, { challengerAgreed: 29 }, { keptAccepted: 26 }, { challengerRejected: 3 }]) {
        rows(choice, { ...counts, ...short });
        await expect(promotePrompt(id, "owner")).rejects.toThrow();
      }
      expect(db.execute).not.toHaveBeenCalled();
      rows(choice);
      db.execute.mockResolvedValue({ rowCount: 1 });
      await promotePrompt(id, "owner");
      expect(db.execute.mock.calls[0][1]).toEqual([id, "answer-matcher-v6", "answer-matcher-v4", "owner"]);
    } finally { trial.replayPassed = passed; }
  });
  it("will not put the live version or an unknown one on trial", async () => {
    rows({ ...choice, challenger: null });
    await expect(setChallenger(id, "answer-matcher-v4", "owner")).rejects.toThrow();
    await expect(setChallenger(id, "answer-matcher-v9", "owner")).rejects.toThrow();
    await expect(setChallenger("ai_apply_lab_digest", null, "owner")).rejects.toThrow();
  });
});
