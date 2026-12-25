import { describe, expect, it } from "vitest";
import { reviewedPublicFormPosting } from "@/lib/reviewedPublicForms";

describe("public postings with a reviewed form", () => {
  it.each([
    "https://acme.teamtailor.com/jobs/8905418-manufacturing-engineer",
    "https://acme.na.teamtailor.com/jobs/8905418",
    "https://jobs.smartrecruiters.com/AcmeSystems/744000012345678-engineer",
    "https://jobs.smartrecruiters.com/oneclick-ui/company/AcmeSystems/publication/bd220b82-fa10-47ff-9f21-60dc1c1155b5",
    "https://apply.workable.com/acme-1/j/D1AC787934/",
    "https://apply.workable.com/acme-1/j/D1AC787934/apply/",
    "https://acme-systems.breezy.hr/p/86758cfe94d8-design-engineer",
    "https://acme-systems.breezy.hr/p/86758cfe94d8-design-engineer/apply",
  ])("accepts %s", url => expect(reviewedPublicFormPosting(url)).toBe(true));

  it.each([
    "http://acme.teamtailor.com/jobs/8905418",
    "https://www.teamtailor.com/jobs/8905418",
    "https://acme.teamtailor.com/jobs",
    "https://acme.teamtailor.com/jobs/8905418?utm=1",
    "https://acme.teamtailor.com/jobs/8905418/applications/new",
    "https://acme.teamtailor.com.example.org/jobs/8905418",
    "https://acme.teamtailor.com/jobs/8905418#form",
    "https://user@acme.teamtailor.com/jobs/8905418",
    "https://jobs.smartrecruiters.com/AcmeSystems",
    "https://jobs.smartrecruiters.com.example.org/AcmeSystems/744000012345678",
    "https://careers.smartrecruiters.com/AcmeSystems/744000012345678",
    "https://apply.workable.com/acme-1/",
    "https://apply.workable.com/acme-1/j/D1AC787934/?utm=1",
    "https://apply.workable.com.example.org/acme-1/j/D1AC787934/",
    "https://www.breezy.hr/p/86758cfe94d8-design-engineer",
    "https://acme-systems.breezy.hr/",
    "http://acme-systems.breezy.hr/p/86758cfe94d8-design-engineer",
    "https://careers.example.com/jobs/8905418",
    "not a url",
  ])("refuses %s", url => expect(reviewedPublicFormPosting(url)).toBe(false));
});
