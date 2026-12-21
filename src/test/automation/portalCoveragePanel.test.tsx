import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { portalBehaviorOptions, AccountPolicySelect, PlaybookVersionRow, PortalCoveragePanel, accountPolicyLabel } from "@/app/automation/PortalCoveragePanel";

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
