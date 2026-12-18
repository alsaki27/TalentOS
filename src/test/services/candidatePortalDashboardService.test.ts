import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/db/neon", () => ({
  query: vi.fn(),
  queryOne: vi.fn(),
}));

import { buildCandidatePortalDashboardPage, getCandidatePortalApplicationDetail, getCandidatePortalInterviews } from "@/lib/candidatePortalDashboardService";
import { query, queryOne } from "@/server/db/neon";

describe("candidate portal read model", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (query as any).mockResolvedValue([]);
    (queryOne as any).mockResolvedValue({ count: "0" });
  });

  it("scopes the application list to the authenticated candidate and excludes internal pipeline rows", async () => {
    await buildCandidatePortalDashboardPage("candidate-a", "Avirup", {
      search: "GIS",
      dateRange: "custom",
      dateFrom: "2026-08-01",
      dateTo: "2026-08-10",
      interviewStatus: "upcoming",
      needsAttention: true,
    });

    const sqlCalls = [
      ...(query as any).mock.calls,
      ...(queryOne as any).mock.calls,
    ].map((call: any[]) => call[0] as string);
    const listSql = sqlCalls.find((sql) => sql.includes("SELECT * FROM candidate_apps"));
    expect(listSql).toContain("a.candidate_id = $1");
    expect(listSql).toContain("NOT IN ('assigned', 'stacked', 'in_progress')");
    expect(listSql).toContain("interview_status = $3");
    expect(listSql).toContain("needs_attention = TRUE");

    const listCall = (query as any).mock.calls.find((call: any[]) => String(call[0]).includes("SELECT * FROM candidate_apps"));
    expect(listCall[1][0]).toBe("candidate-a");
    expect(listCall[1]).toContain("%GIS%");
    expect(listCall[1]).toContain("2026-08-01T00:00:00.000Z");
    expect(listCall[1]).toContain("2026-08-10T23:59:59.999Z");
  });

  it("requires candidate ownership in the detail query", async () => {
    (queryOne as any).mockResolvedValue(null);

    const result = await getCandidatePortalApplicationDetail("candidate-b", "application-a");

    expect(result).toBeNull();
    const [sql, params] = (queryOne as any).mock.calls[0];
    expect(sql).toContain("a.id = $1");
    expect(sql).toContain("a.candidate_id = $2");
    expect(sql).toContain("NOT IN ('assigned', 'stacked', 'in_progress')");
    expect(sql).toContain("rv.application_id = a.id");
    expect(sql).toContain("rv.candidate_id = a.candidate_id");
    expect(sql).toContain("packet.packet_status IN ('approved', 'sent')");
    expect(params).toEqual(["application-a", "candidate-b"]);
    expect(query).not.toHaveBeenCalled();
  });

  it("carries each interview's saved timezone into the application progress timeline", async () => {
    (queryOne as any).mockResolvedValueOnce({ id: "application-a", status: "interview", can_access_interview_details: true, submitted_at: "2026-08-01T00:00:00.000Z", updated_at: "2026-08-02T00:00:00.000Z", job_id: "job-a", job_title: "Analyst", company_name: "Acme" });
    (query as any)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: "interview-chicago", round_name: "Interview", round_number: 1, scheduled_at: "2099-08-12T15:00:00.000Z", time_zone: "America/Chicago", duration_minutes: 45, status: "scheduled", interview_format: "online", location: null, meeting_link: null, rescheduled_at: "2026-07-01T00:00:00.000Z", previous_scheduled_at: "2099-08-11T15:00:00.000Z", previous_time_zone: "America/New_York", panel: [] },
        { id: "interview-legacy", round_name: "Screen", round_number: 2, scheduled_at: "2099-08-13T15:00:00.000Z", time_zone: null, duration_minutes: null, status: "scheduled", interview_format: null, location: null, meeting_link: null, rescheduled_at: null, panel: [] },
      ])
      .mockResolvedValueOnce([]);

    const result = await getCandidatePortalApplicationDetail("candidate-a", "application-a");

    const chicago = result!.timeline.find((event) => event.id === "interview:interview-chicago");
    const legacy = result!.timeline.find((event) => event.id === "interview:interview-legacy");
    expect(chicago?.time_zone).toBe("America/Chicago");
    expect(legacy?.time_zone).toBe("America/New_York");
    expect(result!.interviews.map((interview) => interview.time_zone)).toEqual(["America/Chicago", "America/New_York"]);

    // The stage number is shown within its round type.
    expect(chicago).toMatchObject({
      label: "Interview rescheduled · Interview Round 1",
      previous_scheduled_at: "2099-08-11T15:00:00.000Z",
      previous_time_zone: "America/New_York",
      scheduled_at: "2099-08-12T15:00:00.000Z",
    });
    expect(legacy?.label).toBe("Interview scheduled · Interview Round 2");
    expect(chicago?.rescheduled).toBe(true);
    expect(legacy?.rescheduled).toBe(false);
    expect(result!.interviews.map((interview) => interview.rescheduled)).toEqual([true, false]);
  });
  it("shows an existing Screening Round as stage 1 even when its saved round number follows an interview", async () => {
    (queryOne as any).mockResolvedValueOnce({ id: "application-a", status: "interview", can_access_interview_details: true });
    (query as any).mockResolvedValueOnce([]).mockResolvedValueOnce([
      { id: "screening", round_name: "Screening Round", round_type: "screening", round_number: 2,
        scheduled_at: null, status: "planned", panel: [] },
      { id: "interview", round_name: "Interview Round", round_type: "interview", round_number: 1,
        scheduled_at: "2099-08-12T15:00:00.000Z", status: "scheduled", panel: [] },
    ]).mockResolvedValueOnce([]);
    const result = await getCandidatePortalApplicationDetail("candidate-a", "application-a");
    expect(result!.interviews.map((stage) => [stage.id, stage.round_number, stage.type_round_number])).toEqual([
      ["screening", 2, 1], ["interview", 1, 1],
    ]);
    expect(result!.timeline.find((event) => event.id === "interview:screening")?.label).toBe("Interview stage added · Screening Round 1");
  });

  it("keeps missing scheduling fields blank for undated screening rounds", async () => {
    (queryOne as any).mockResolvedValueOnce({ id: "application-a", status: "interview", can_access_interview_details: true, job_id: "job-a" });
    (query as any).mockResolvedValueOnce([]).mockResolvedValueOnce([
      { id: "screening", round_name: "Screening Round", round_type: "screening", round_number: 1,
        scheduled_at: null, time_zone: null, duration_minutes: null, status: "planned", interview_format: null, panel: [] },
    ]).mockResolvedValueOnce([]);
    const result = await getCandidatePortalApplicationDetail("candidate-a", "application-a");
    expect(result!.interviews[0]).toMatchObject({
      round_type: "screening", scheduled_at: null, time_zone: null, duration_minutes: null, interview_format: null,
    });
  });

  it("scopes the interview center and only includes candidate-visible updates", async () => {
    (query as any).mockResolvedValueOnce([{ id: "interview-a", application_id: "application-a", scheduled_at: "2099-08-12T15:00:00.000Z", status: "scheduled", panel: ["Recruiter"], visible_updates: [] }]);
    const result = await getCandidatePortalInterviews("candidate-a");

    expect(result[0].status).toBe("upcoming");
    const [sql, params] = (query as any).mock.calls[0];
    expect(sql).toContain("a.candidate_id = $1");
    expect(sql).toContain("c.visible_to_candidate = true");
    expect(sql).toContain("NOT IN ('assigned', 'stacked', 'in_progress')");
    expect(sql).toContain("a.status IN ('applied', 'screening', 'replied', 'interview', 'offer', 'rejected', 'withdrawn', 'on_hold', 'closed')");
    expect(params).toEqual(["candidate-a"]);
  });

  it("returns shared job documents once an interview-stage application has no interview round yet", async () => {
    const file = { id: "prep-a", schedule_id: null, filename: "Guide.pdf", content_type: "application/pdf" };
    vi.mocked(queryOne).mockResolvedValueOnce({ id: "application-a", status: "interview", can_access_interview_details: true });
    vi.mocked(query).mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([file]);

    const result = await getCandidatePortalApplicationDetail("candidate-a", "application-a");

    expect(result?.interviews).toEqual([]);
    expect(result?.preparation_files).toEqual([file]);
    const [filesSql, filesParams] = vi.mocked(query).mock.calls[3];
    expect(filesSql).toContain("f.visible_to_candidate");
    expect(filesSql).toContain("f.removed_at IS NULL");
    expect(filesParams).toEqual(["application-a", true]);
  });

  it("does not return interview rounds or preparation files before Interview", async () => {
    vi.mocked(queryOne).mockResolvedValueOnce({ id: "application-a", status: "applied", can_access_interview_details: false });
    vi.mocked(query).mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    const result = await getCandidatePortalApplicationDetail("candidate-a", "application-a");

    expect(result?.interviews).toEqual([]);
    expect(result?.preparation_files).toEqual([]);
    expect(query).toHaveBeenCalledTimes(2);
    expect(vi.mocked(query).mock.calls[1][0]).toContain("FROM application_events");
  });
  it("keeps Withdrawn distinct, includes it in Interview and excludes private notes from portal rows", async () => {
    vi.mocked(query).mockImplementation(async (sql: string) => {
      if (sql.includes("GROUP BY public_status_key")) return [
        { public_status_key: "interview", count: "2" }, { public_status_key: "rejected", count: "3" },
        { public_status_key: "withdrawn", count: "1" }, { public_status_key: "offer", count: "1" },
      ] as any;
      if (sql.includes("SELECT * FROM candidate_apps")) return [{
        id: "withdrawn-app", status: "withdrawn", notes: "Private staff notes", missing_info: [],
      }] as any;
      return [];
    });
    const data = await buildCandidatePortalDashboardPage("candidate-a", "Candidate", { status: "Withdrawn" });
    expect(data.statusCounts).toMatchObject({ Interview: 7, Rejected: 3, Withdrawn: 1 });
    expect(data.applications[0].public_status.label).toBe("Withdrawn");
    expect(data.applications[0]).not.toHaveProperty("notes");
    const list = vi.mocked(query).mock.calls.find(([sql]) => sql.includes("SELECT * FROM candidate_apps"))!;
    expect(list[1]).toContainEqual(["withdrawn"]);
  });

});
