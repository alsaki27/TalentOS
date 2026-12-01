import { describe, expect, it } from "vitest";
import { applicationDashboardStatusGroup, countApplicationStatusRows } from "@/lib/applicationDisplayStatus";

describe("application dashboard status counts", () => {
  it("groups screening into Interview and retains current outcomes", () => {
    expect(applicationDashboardStatusGroup("replied", "screening", false)).toBe("Interview");
    expect(applicationDashboardStatusGroup("interview", "interview", false)).toBe("Interview");
    expect(applicationDashboardStatusGroup("offer", "offer", false)).toBe("Offer");
    expect(applicationDashboardStatusGroup("withdrawn", "withdrawn", false)).toBe("Withdrawn");
  });
  it("includes direct outcomes without requiring an earlier interview event", () => {
    const rows = ["applied", "replied", "interview", "offer", "rejected", "withdrawn"].map(status => ({
      status, application_stage: status, has_active_interview: false,
    }));
    expect(countApplicationStatusRows(rows)).toEqual({
      Applied: 1, "In Progress": 0, Interview: 5, Offer: 1, Rejected: 1, Withdrawn: 1,
    });
  });
  it("uses corrected current status even when saved rounds or history still exist", () => {
    for (const source_type of [null, "custom_interview"]) {
      const row = { status: "applied", application_stage: "interview", has_active_interview: true, source_type };
      expect(countApplicationStatusRows([row])).toMatchObject({ Applied: 1, Interview: 0 });
    }
  });
  it("corrects cumulative Interview and outcome counts for normal and custom applications", () => {
    for (const source_type of [null, "custom_interview"]) {
      for (const status of ["interview", "offer", "rejected", "withdrawn", "applied"]) {
        const counts = countApplicationStatusRows([{ status, application_stage: "interview", has_active_interview: true, source_type }]);
        expect(counts.Interview).toBe(status === "applied" ? 0 : 1);
        expect(counts.Withdrawn).toBe(status === "withdrawn" ? 1 : 0);
        expect(counts.Rejected).toBe(status === "rejected" ? 1 : 0);
      }
    }
  });
  it("counts each job independently without promoting other same-status jobs", () => {
    expect(countApplicationStatusRows([
      { status: "interview", application_stage: "interview", has_active_interview: true },
      { status: "assigned", application_stage: "in_progress", has_active_interview: true },
      { status: "assigned", application_stage: "in_progress", has_active_interview: false },
    ])).toMatchObject({ "In Progress": 2, Interview: 1 });
  });
});
