import { HANDOVER_BLOCKERS, handoverBlocker, mayBeSubmitted, type HandoverFacts } from "@/lib/museHandover";
import { describe, expect, it } from "vitest";
import {
  canMoveMuseStage, museInstructions, museNumberFromName, museTicketState, queueSummary, type MuseQueueData, type MuseTicket,
} from "@/lib/museQueue";
import { attachmentHeader, resumeFileName } from "@/lib/resumeFileName";

describe("Muse queue rules", () => {
  it("reads the Muse number from the three staff logins only", () => {
    expect(["MUSE1", "Muse 2", "Muse 3"].map(museNumberFromName)).toEqual([1, 2, 3]);
    expect(["Muse 4", "Amuse 1", "Skarion", ""].map(museNumberFromName)).toEqual([null, null, null, null]);
  });

  it("only lets an approved ticket into the Muse queue, and never skips to it", () => {
    expect(canMoveMuseStage("ready_for_application", "ready_for_muse")).toBe(true);
    expect(canMoveMuseStage("ready_for_muse", "grunter_apply")).toBe(true);
    expect(canMoveMuseStage("grunter_apply", "ready_for_muse")).toBe(true);
    expect(canMoveMuseStage("grunter_apply", "ready_for_application")).toBe(true);
    for (const from of ["in_ai_pipeline", "ready_for_review", "applied", null]) {
      expect(canMoveMuseStage(from, "ready_for_muse")).toBe(false);
    }
    expect(canMoveMuseStage("ready_for_application", "grunter_apply")).toBe(false);
  });

  it("holds a ticket while any question is unanswered", () => {
    const q = (answer: string | null) => ({ id: "1", question: "q", askedAt: "", answer, answeredBy: null, answeredAt: null });
    expect(museTicketState({ questions: [] })).toBe("waiting");
    expect(museTicketState({ questions: [q("yes"), q(null)] })).toBe("needs_answer");
    expect(museTicketState({ questions: [q("yes")] })).toBe("answered");
  });

  it("points the lead Muse at the queue and tells it to claim", () => {
    const text = museInstructions("https://talent.example");
    expect(text).toContain("https://talent.example/ai-apply-queue/muse.");
    expect(text).toContain("Claim for");
  });
});

describe("queue summary and résumé file names", () => {
  const ticket = (candidateId: string, over: Partial<MuseTicket> = {}) =>
    ({ candidateId, stage: "ready_for_muse", claimedBy: null, questions: [], stuckReason: null, ...over }) as MuseTicket;
  const data: MuseQueueData = {
    viewerMuse: null,
    tickets: [ticket("a", { claimedBy: 2, easyApply: true }), ticket("a"), ticket("b", { stage: "grunter_apply", museStuck: true, stuckReason: "CAPTCHA on the form" })],
    appliedToday: [{ candidateId: "a", candidateName: "A" }],
    sentToGrunterToday: [{ candidateId: "b", candidateName: "B" }],
  };

  it("counts all candidates or one", () => {
    expect(queueSummary(data, "")).toMatchObject({
      waiting: 3, free: 2, claimed: { 1: 0, 2: 1, 3: 0 }, stuck: 1, easyApply: 1, otherWaiting: 1,
      reasons: [{ reason: "CAPTCHA", count: 1 }], appliedToday: 1, sentToGrunterToday: 1,
    });
    expect(queueSummary(data, "b")).toMatchObject({ waiting: 1, appliedToday: 0, sentToGrunterToday: 1 });
  });

  it("names a résumé after the candidate and company", () => {
    expect(resumeFileName("FAHIM MOSTAZIR", "UL Solutions")).toBe("Fahim Mostazir - UL Solutions.pdf");
    expect(resumeFileName("Amani Islam", "A/B: \"Labs\" Inc.")).toBe("Amani Islam - A B Labs Inc.pdf");
    expect(resumeFileName("José McKay", null)).toBe("José McKay.pdf");
    expect(resumeFileName("  ", "Acme")).toBeNull();
    expect(attachmentHeader("José McKay.pdf")).toBe("attachment; filename=\"Jose McKay.pdf\"; filename*=UTF-8''Jos%C3%A9%20McKay.pdf");
  });
});

describe("handing a Muse-stuck ticket to the lab worker", () => {
  const facts: HandoverFacts = {
    stuck: true, open: true, alreadySent: false, reason: "CAPTCHA", unconfirmed: false, duplicate: false, earlierRun: false,
    takenOver: false, easyApply: false, veryLargeCompany: false, candidateApplying: true, enrolled: true, reviewed: true,
    jobOpen: true, hasPdf: true, paused: false, atsOff: false, url: "https://job-boards.greenhouse.io/acme/jobs/1",
    portal: "greenhouse", reviewedPublicForm: false, candidatePcs: 1, sitePcs: 1,
  };

  it("lets an eligible ticket go and names the first thing that keeps one back", () => {
    expect(handoverBlocker(facts)).toBeNull();
    expect(handoverBlocker({ ...facts, portal: "public", reviewedPublicForm: true, url: "https://acme.bamboohr.com/careers/1" })).toBeNull();
    expect(handoverBlocker({ ...facts, portal: "generic", url: "https://careers.example.org/tenant/jobs/1" })).toBeNull();
    expect(handoverBlocker({ ...facts, portal: "public", url: "https://careers.example.org/1" })).toBe("site_not_supported");
    expect(handoverBlocker({ ...facts, portal: null, url: null })).toBe("site_not_supported");
    expect(handoverBlocker({ ...facts, url: "https://www.linkedin.com/jobs/view/1/" })).toBe("employer_link_needed");
    expect(handoverBlocker({ ...facts, easyApply: true, portal: "linkedin", url: "https://www.linkedin.com/jobs/view/1/" })).toBeNull();
    expect(handoverBlocker({ ...facts, portal: "linkedin", url: "https://www.linkedin.com/jobs/search/?keywords=engineer" })).toBe("employer_link_needed");
    expect(handoverBlocker({ ...facts, portal: "linkedin", url: "https://linkedin.example/jobs/view/1/" })).toBe("site_not_supported");
    expect(handoverBlocker({ ...facts, reason: "Posting expired / no longer available. Job page shows no opening. No submission." })).toBe("job_closed");
    expect(handoverBlocker({ ...facts, unconfirmed: true, duplicate: true })).toBe("unconfirmed_submission");
    for (const key of Object.keys(HANDOVER_BLOCKERS)) expect(HANDOVER_BLOCKERS[key as keyof typeof HANDOVER_BLOCKERS]).toBeTruthy();
  });

  it.each([
    "", "Moved by Dana.", "I submitted the application", "Already applied to this job", "Saw a thank you for applying page",
    "The application is half filled", "A draft application is saved", "My application was started earlier",
    "Page says application received", "Possible duplicate",
  ])("keeps %j with a person", reason => expect(mayBeSubmitted(reason)).toBe(true));

  it.each([
    "CAPTCHA blocked the form", "CAPTCHA, nothing was submitted", "Stopped before submit: needs a phone code",
    "Job closed", "Sign in password needed", "The upload button is broken", "Did not apply, the site is down",
  ])("treats %j as not sent", reason => expect(mayBeSubmitted(reason)).toBe(false));

  it.each([
    "Role requires US citizenship and there is no citizenship evidence. Do not claim.",
    "Do not apply until an AE reviews the authorization evidence.",
    "Held for human review until the employer confirms eligibility.",
  ])("preserves explicit human holds in Muse's stop reason: %s", reason => {
    expect(handoverBlocker({ ...facts, reason })).toBe("human_hold");
  });
});
