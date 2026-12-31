import { describe, expect, it } from "vitest";
import { timeUntil, viewKey, viewKeys } from "@/app/admin/ai/openCodeLimitsView";
import type { KeyUsage } from "@/server/services/openCodeUsageService";

const NOW = Date.parse("2026-12-31T00:00:00Z");
const later = "2027-01-02T00:00:00Z";

function key(label: string, used: [number, number, number], extra: Partial<KeyUsage> = {}): KeyUsage {
  const [rolling, weekly, monthly] = used.map((usedPercent) => ({ usedPercent, resetsAt: later }));
  return { id: label, label, isEnabled: true, status: "working",
    usage: { checkedAt: "", readAt: "", error: null, windows: { rolling, weekly, monthly } }, ...extra };
}

describe("OpenCode limits view", () => {
  it("headlines the window that runs out first", () => {
    const view = viewKey(key("C", [10, 26, 89]), NOW);
    expect(view.health).toBe("low");
    expect(view.tightest).toMatchObject({ name: "monthly", left: 11 });
  });

  it("says when a key is not in use, whatever it has left", () => {
    expect(viewKey(key("J", [0, 0, 0], { status: "invalid_credential" }), NOW).note).toBe("Not in use: marked invalid");
    expect(viewKey(key("J", [0, 0, 0], { isEnabled: false }), NOW).health).toBe("off");
  });

  it("ignores a window that has reset since the reading", () => {
    const view = viewKey(key("A", [5, 10, 100]), Date.parse("2027-01-03T00:00:00Z"));
    expect(view.tightest).toBeNull();
    expect(view.windows[2]).toMatchObject({ hasReset: true, left: null });
  });

  it("puts the keys that need a look first", () => {
    const views = viewKeys([key("A", [0, 5, 5]), key("J", [0, 0, 0], { status: "invalid" }), key("C", [0, 0, 90])], NOW);
    expect(views.map((view) => view.label)).toEqual(["C", "J", "A"]);
  });

  it("says how long until a refill", () => {
    expect(timeUntil(later, NOW)).toBe("in 2 days");
    expect(timeUntil("2026-12-31T06:00:00Z", NOW)).toBe("in 6 hours");
  });
});
