import {
  CANDIDATE_OPT_STATUS_FIELDS,
  CANDIDATE_OPT_STATUS_NOT_PROVIDED,
  candidateOptStatusDbEntries,
  emptyCandidateOptStatusData,
  parseCandidateOptStatusData,
  getOptApprovalCountdown,
  formatOptCalendarDate,
  newOptTracker,
  optEndDate,
  parseOptTracker,
} from "@/lib/candidateOptStatus";

describe("candidate OPT status data", () => {
  it("counts month-and-year approvals from the first day while preserving the saved precision", () => {
    expect(getOptApprovalCountdown("2026-06", "2026-06-02", newOptTracker("us"))).toMatchObject({
      approvalDate: "2026-06", startDate: "2026-06-01", endDate: "2026-08-30", daysRemaining: 89,
    });
    expect(getOptApprovalCountdown("2026-06", "2026-06-01", newOptTracker("ca"))).toMatchObject({
      startDate: "2026-06-01", endDate: "2028-06-01", daysRemaining: 731,
    });
    expect(optEndDate("2026-06", { length: 45, unit: "days" })).toBe("2026-07-16");
    expect(formatOptCalendarDate("2026-06", "en-US")).toBe("June 2026");
    expect(getOptApprovalCountdown("Not Provided", "2026-06-01")).toBeNull();
    expect(optEndDate("2026-13", newOptTracker("us"))).toBeNull();
  });
  it("retains the U.S. 90-day window and calculates Canada's two calendar years across leap years", () => {
    expect(optEndDate("2026-12-01", newOptTracker("us"))).toBe("2027-03-01");
    expect(optEndDate("2024-02-29", newOptTracker("ca"))).toBe("2026-02-28");
    expect(getOptApprovalCountdown("2027-12-01", "2027-12-01", newOptTracker("ca")))
      .toMatchObject({ endDate: "2029-12-01", daysRemaining: 731 });
    expect(getOptApprovalCountdown("2024-02-29", "2026-02-28", newOptTracker("ca")))
      .toMatchObject({ endsToday: true, daysRemaining: 0 });
  });

  it("validates custom duration and label/value inputs and keeps preset durations fixed", () => {
    expect(parseOptTracker({ type: "ca", country: "Changed", length: 2, unit: "days" }))
      .toEqual({ ok: true, tracker: newOptTracker("ca") });
    const custom = { type: "custom", country: " Germany ", length: 30, unit: "days", fields: [{ label: " Case status ", value: "Filed" }] };
    expect(parseOptTracker(custom)).toMatchObject({
      ok: true, tracker: { country: "Germany", length: 30, unit: "days", fields: [{ label: "Case status", value: "Filed" }] },
    });
    expect(parseOptTracker({ ...custom, length: 0 }).ok).toBe(false);
    expect(parseOptTracker({ ...custom, fields: [{ label: "", value: "x" }] }).ok).toBe(false);
  });
  it("keeps the exact sixteen CSV headers and omits Candidate Name", () => {
    expect(CANDIDATE_OPT_STATUS_FIELDS.map(({ label }) => label)).toEqual([
      "EAD / Work Authorization Type",
      "Application Filed Date",
      "Receipt Notice Date",
      "Biometrics Date",
      "Processing Type",
      "Premium Processing Status",
      "Premium Trigger / Plan",
      "USCIS Current Status",
      "Approval Date",
      "Card Produced Date",
      "Card Mailed Date",
      "EAD Card Received Date",
      "Expected Start / Work-Eligible Date",
      "Ready for Full Application Volume?",
      "Days Pending",
      "Notes",
    ]);
    expect(CANDIDATE_OPT_STATUS_FIELDS.some(({ label }) => label === "Candidate Name")).toBe(false);
  });

  it("creates a blank editable row with every field initialized", () => {
    const data = emptyCandidateOptStatusData();
    expect(Object.keys(data)).toHaveLength(CANDIDATE_OPT_STATUS_FIELDS.length);
    expect(Object.values(data).every((value) => value === null)).toBe(true);
  });

  it("preserves free-form text while normalizing empty cells to null", () => {
    const result = parseCandidateOptStatusData({
      eadWorkAuthorizationType: "  STEM OPT  ",
      applicationFiledDate: "   ",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.eadWorkAuthorizationType).toBe("  STEM OPT  ");
    expect(result.data.applicationFiledDate).toBeNull();
    expect(result.data.notes).toBeNull();
  });

  it("rejects unknown keys, non-text values, and overlong values", () => {
    expect(parseCandidateOptStatusData({ unexpected: "value" }).ok).toBe(false);
    expect(parseCandidateOptStatusData({ daysPending: 42 }).ok).toBe(false);
    expect(parseCandidateOptStatusData({ notes: "x".repeat(10_001) }).ok).toBe(false);
  });

  it("validates exact dates, preserves month/year precision, and supports Not Provided", () => {
    const parsed = parseCandidateOptStatusData({
      applicationFiledDate: "2026-05-04",
      receiptNoticeDate: "2026-05",
      biometricsDate: CANDIDATE_OPT_STATUS_NOT_PROVIDED,
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const values = Object.fromEntries(candidateOptStatusDbEntries(parsed.data).map(({ column, value }) => [column, value]));
    expect(values.application_filed_date).toBe("2026-05-04");
    expect(values.application_filed_month_year).toBeNull();
    expect(values.receipt_notice_date).toBeNull();
    expect(values.receipt_notice_month_year).toBe("2026-05");
    expect(values.biometrics_not_provided).toBe(true);
    expect(values.biometrics_date).toBeNull();
  });

  it("rejects invalid calendar dates and malformed month/year values", () => {
    expect(parseCandidateOptStatusData({ applicationFiledDate: "2026-02-29" }).ok).toBe(false);
    expect(parseCandidateOptStatusData({ applicationFiledDate: "2026-13" }).ok).toBe(false);
    expect(parseCandidateOptStatusData({ applicationFiledDate: "May-26" }).ok).toBe(false);
  });
});
