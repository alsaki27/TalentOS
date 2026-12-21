import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { portalBehaviorOptions, AccountPolicySelect, PlaybookVersionRow, PortalCoveragePanel, accountPolicyLabel } from "@/app/automation/PortalCoveragePanel";

import { PortalRetryPreview, RetryItems } from "@/app/automation/PortalRetryPreview";

it("requires an explicit preview, shows exclusions and permits only one chosen ticket with release enabled",()=>{
  const applicationId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const revision="a".repeat(64);
  const preview=renderToStaticMarkup(createElement(PortalRetryPreview,{caseId:applicationId}));
  expect(preview).toContain("Preview tickets");
  expect(preview).not.toContain("Queue this ticket");
  const items=[{applicationId,version:3,revision,reason:null},
    {applicationId:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",version:3,revision:null,reason:"manual_hold"}];
  const render=(enabled:boolean)=>renderToStaticMarkup(createElement(RetryItems,{items,enabled,busy:false,onChoose:()=>{}}));
  expect(render(false)).not.toContain("Queue this ticket");
  const active=render(true);
  expect(active.match(/Queue this ticket/g)).toHaveLength(1);
  expect(active).toContain("Staff took over");
  expect(active).toContain("v3");
  expect(active).not.toContain(revision);
});

const book = (accountPolicy: string) => ({ id: "b1", version: 3, status: "approved", behaviors: ["lever_apply_v1"], stepFingerprints: ["a".repeat(64)],
  accountPolicy, captureId: "c1", captureSource: "attended_capture", changeSummary: "reviewed", approvedAt: null });

describe("PortalCoveragePanel account policy", () => {
  it("offers a distinct generic write option only for enrolled origins",()=>{
    const origin="https://careers.example.org";
    expect(portalBehaviorOptions(origin)).not.toContain("generic_form_apply_v1");
    expect(portalBehaviorOptions(origin,[origin+".other"])).not.toContain("generic_form_apply_v1");
    expect(portalBehaviorOptions(origin,[origin])).toContain("generic_form_apply_v1");
  });
  it("offers human only and bot sign-up/sign-in, defaulting to human only", () => {
    const html = renderToStaticMarkup(createElement(AccountPolicySelect, { value: "human_only", onChange: () => undefined }));
    expect(html).toContain("Human only");
    expect(html).toContain("Bot signs up and signs in");
    expect(html).toMatch(/<option value="human_only"[^>]*selected|<select[^>]*value="human_only"/);
    expect(html.match(/<option/g)).toHaveLength(2);
  });
  it("selects the bot policy when chosen", () => {
    const html = renderToStaticMarkup(createElement(AccountPolicySelect, { value: "bot_account_v1", onChange: () => undefined }));
    expect(html).toMatch(/<option value="bot_account_v1"[^>]*selected/);
  });
  it("shows the account policy on each version row", () => {
    expect(renderToStaticMarkup(createElement(PlaybookVersionRow, { book: book("human_only") }))).toContain("account policy: human only");
    const bot = renderToStaticMarkup(createElement(PlaybookVersionRow, { book: book("bot_account_v1") }));
    expect(bot).toContain("bot signs up and signs in");
    expect(bot).toContain("bot_account_v1");
  });
  it("labels an unknown stored value verbatim instead of hiding it", () => {
    expect(accountPolicyLabel("legacy")).toBe("legacy");
  });
  it("shows the exact case view without unrelated route or capture forms",()=>{
    const html=renderToStaticMarkup(createElement(PortalCoveragePanel,{canEdit:true,caseId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}));
    expect(html).toContain("Loading portal case");
    expect(html).not.toMatch(/Loading portal routes|Enroll route|Import capture/);
  });
  it("still renders the panel shell before data loads", () => {
    expect(renderToStaticMarkup(createElement(PortalCoveragePanel, { canEdit: true }))).toContain("Loading portal routes");
  });
});
