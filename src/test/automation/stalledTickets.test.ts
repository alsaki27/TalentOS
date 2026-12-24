import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/db/neon", () => ({ query: vi.fn(), queryOne: vi.fn() }));

import { groupStalledTickets, stalledStopCode, stalledStopText, type StalledTicket } from "@/lib/stalledTickets";
import { AI_APPLY_MIGRATIONS } from "@/server/services/aiApplySchemaPresence";

describe("stopped ticket grouping", () => {
  it("keeps the ticket's own reason and adds recorded run detail", () => {
    expect(stalledStopCode("pilot_not_enrolled", { runStatus: "failed", runReason: "worker_error" })).toBe("pilot_not_enrolled");
    expect(stalledStopCode(null)).toBe("waiting_for_worker");
    expect(stalledStopCode(null, { runStatus: "needs_human", runReason: "captcha_required" })).toBe("run:captcha_required");
    expect(stalledStopCode("existing_worker_request", { runStatus: "failed", runReason: null })).toBe("run:unknown");
    expect(stalledStopCode("staff_handoff_changed", { handoffReason: "posting_closed" })).toBe("handoff:posting_closed");
    expect(stalledStopCode("existing_worker_request", { runStatus: "failed", runReason: "worker_pickup_timed_out",
      runNeverStarted: true })).toBe("existing_worker_request");
    expect(stalledStopCode("automation_paused", { runStatus: "needs_human", runReason: "captcha_required" })).toBe("automation_paused");
  });

  it("does not report a ticket as blocked once a run holds it or reached Review", () => {
    expect(stalledStopCode("pilot_not_enrolled", { runStatus: "leased" })).toBe("run_in_progress");
    expect(stalledStopCode("existing_worker_request", { runStatus: "prepared" })).toBe("run_review_reached");
    expect(stalledStopCode("staff_handoff_changed", { runStatus: "needs_human", runReason: "submission_provider_unavailable" }))
      .toBe("run_review_reached");
    expect(stalledStopCode("manual_takeover", { runStatus: "prepared" })).toBe("manual_takeover");
    expect(stalledStopCode("submission_already_reserved", { runStatus: "prepared" })).toBe("submission_already_reserved");
    expect(stalledStopCode("existing_worker_request", { runStatus: "submission_unknown" })).toBe("run_submission_unknown");
  });

  it("gives every group plain wording and a next step", () => {
    expect(stalledStopText("pilot_not_enrolled").next).toContain("Add the candidate to the pilot");
    expect(stalledStopText("run:captcha_required")).toMatchObject({ label: "Last run stopped: captcha required" });
    expect(stalledStopText("run:captcha_required").detail).toContain("challenge yourself");
    expect(stalledStopText("worker_offline").detail).toContain("no recent check-in");
    for (const code of ["something_new", "toString"]) expect(stalledStopText(code).next).toBeTruthy();
  });

  it("counts each group, its sites and what else blocks it", () => {
    const ticket = (id: string, stop: string, host: string, alsoFailing: string[]): StalledTicket => ({ id, stop, host, alsoFailing,
      appNumber: 1, candidate: "Synthetic", title: "Role", company: "Company", owner: "Automation manager" });
    const groups = groupStalledTickets([
      ticket("1", "worker_offline", "a.example", []),
      ticket("2", "unsupported_platform", "b.example", ["Site policy"]),
      ticket("3", "unsupported_platform", "b.example", ["Site policy", "Automatic enrollment"]),
    ]);
    expect(groups.map(g => [g.code, g.tickets.length])).toEqual([["unsupported_platform", 2], ["worker_offline", 1]]);
    expect(groups[0]).toMatchObject({ hosts: [["b.example", 2]], alsoFailing: [["Site policy", 2], ["Automatic enrollment", 1]] });
  });
});

describe("schema presence list", () => {
  it("names only objects that its migration file mentions", () => {
    for (const [file, objects] of AI_APPLY_MIGRATIONS) {
      const sql = readFileSync(`sql/neon_fixes/${file}.sql`, "utf8");
      for (const spec of objects) {
        const [target] = spec.slice(2).split("~");
        for (const name of target.split(".")) expect(sql, `${file} ${spec}`).toContain(name);
      }
    }
  });
});
