import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { InterviewStageCard } from "@/components/candidates/ApplicationInterviewStageCard";
import type { ApplicationInterviewStage } from "@/lib/applicationInterviewPreparation";

const screening: ApplicationInterviewStage = {
  id: "stage-one", round_number: 2, type_round_number: 1, round_type: "screening", round_name: "Screening Round",
  scheduled_at: null, time_zone: null, duration_minutes: null, status: "planned", interview_format: null,
  location: null, meeting_link: null, notes: null, preparation_notes: null, rescheduled_at: null,
  previous_scheduled_at: null, previous_time_zone: null, mock_interview_taken: null,
};

describe("interview round card", () => {
  it("labels an existing Screening Round with its separate stage number", () => {
    const html = renderToStaticMarkup(createElement(InterviewStageCard, {
      stage: screening, files: [], api: "/api/applications/app-one/interviews", candidateZone: null, onChange: () => {},
    }));
    expect(html).toContain("Screening Round · Stage 1");
    expect(html).toContain('aria-label="Screening Round Stage 1"');
    expect(html).not.toContain("Stage 2");
  });
});
