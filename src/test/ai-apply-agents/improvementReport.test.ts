import { describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ query: vi.fn(), queryOne: vi.fn(), execute: vi.fn() }));
vi.mock("@/server/db/neon", () => db);
import { getImprovementReport } from "@/server/services/aiApplyAgents/improvementReport";

describe("improvement report", () => {
  it("builds the report and one brief from seeded rows", async () => {
    db.query.mockImplementation(async (sql: string) => {
      if (sql.includes("kind='adapter_gap'")) return [{ groupKey: "greenhouse|filled_value_not_verified|filling|text|2910",
        class: "adapter_bug", tickets: 6, candidates: 3, foundOn: "2026-12-25" }];
      if (sql.includes("summary->>'remedy' AS remedy")) return [{ remedy: "restart", cleared: 1, total: 4 }];
      if (sql.includes("decided_at")) return [
        { automationId: "a", recent: false, accepted: 18, decided: 20 }, { automationId: "a", recent: true, accepted: 10, decided: 20 },
        { automationId: "b", recent: false, accepted: 9, decided: 10 }, { automationId: "b", recent: true, accepted: 0, decided: 9 }];
      return [{ rule: "lever, step_controls_changed, text, restart", recent: true }, { rule: "old rule", recent: false }];
    });
    db.queryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("question_aliases")) return { n: 2 };
      if (sql.includes("noLink")) return { noLink: 4, noResume: 1, notEnrolled: 7 };
      return { cleared: 2, total: 25 };
    });
    expect(await getImprovementReport()).toMatchSnapshot();
  });

  it("says a section is unavailable instead of empty when its table is missing", async () => {
    db.query.mockRejectedValue(new Error("no table"));
    db.queryOne.mockRejectedValue(new Error("no table"));
    expect(await getImprovementReport()).toEqual({ gaps: null, fallen: null, aliases: null, learned: null, blocked: null, thresholds: null });
  });
});
