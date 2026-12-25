// Wording shared by the ticket's "Why isn't this in AI Apply?" panel and the staff view of stopped tickets.
import { aiApplyReason } from "./aiApplyQueueDisplay";

export const preparationMessages: Record<string, string> = {
  automation_paused: "AI Apply is paused. Leave the ticket in its current stage.",
  worker_busy: "The PC or this candidate’s profile is busy. Wait for a free slot.",
  worker_scheduled: "The lab PC is outside its working hours. Wait for its next shift.",
  worker_offline: "The assigned PC has no recent check-in. Check the worker on the lab PC.",
  linkedin_submit_worker_unavailable: "No compatible PC is available for this LinkedIn route. Ask a lab operator to check the profile and permissions.",
  linkedin_browser_submission_unavailable: "This LinkedIn route is unavailable for automatic pickup. Review the employer link.",
  application_route_worker_unavailable: "No recent worker offers this verified site for this candidate.",
  application_route_unresolved: "Staff need to verify the application destination.",
  application_route_platform_not_qualified: "The verified destination does not have a reviewed preparation policy.",
  application_route_closed: "The application destination is closed.",
  posting_closed: "The job is no longer active.",
  staff_handoff_changed: "The last run needs staff attention. Check the ticket history before retrying.",
};

export function preparationReasonText(reason: string) {
  return preparationMessages[reason] ?? aiApplyReason(reason);
}

export function preparationCheckItems(c: {
  stage: boolean; review: boolean; reviewer: boolean; candidate: boolean; job: boolean; pdf: boolean;
  enrolled: boolean; policy: boolean; paused: boolean;
}) {
  return [
    ["Ready stage and status", c.stage], ["Review", c.review], ["Active reviewer", c.reviewer],
    ["Candidate active and applying", c.candidate], ["Active job and employer", c.job],
    ["Approved PDF storage record", c.pdf], ["Automatic enrollment", c.enrolled], ["Site policy", c.policy],
    ["Automation running", !c.paused],
  ] as const;
}
