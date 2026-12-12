import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RecoveryEmailLookup } from "@/app/ai-apply-queue/RecoveryEmailLookup";

const observation = { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", event_type: "reset_submitted",
  login_email: "one@example.test", identity_matched: true };

it("links an identity-matched signup or reset to the TalentOS inbox with candidate and sender filters", () => {
  const render = (event_type: string, identity_matched = true) => renderToStaticMarkup(
    createElement(RecoveryEmailLookup, { candidateId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      observation: { ...observation, event_type, identity_matched }, portalOrigin: "https://jobs.example.test" }));
  expect(render("reset_submitted")).toContain("Open matching email in TalentOS inbox");
  expect(render("reset_submitted")).toContain("candidateId=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  expect(render("reset_submitted")).toContain("search=jobs.example.test");
  expect(render("signup_submitted")).toContain("Open matching email in TalentOS inbox");
  expect(render("reset_page")).toBe("");
  expect(render("reset_submitted", false)).toBe("");
});

it("does not create a TalentOS inbox link for non-HTTPS or malformed portal origins", () => {
  expect(renderToStaticMarkup(createElement(RecoveryEmailLookup, { candidateId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    observation, portalOrigin: "http://jobs.example.test" }))).toBe("");
});
