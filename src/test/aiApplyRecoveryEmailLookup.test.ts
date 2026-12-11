import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RecoveryEmailLookup, matchingRecoveryMailboxes } from "@/app/ai-apply-queue/RecoveryEmailLookup";

const mailbox = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", email: "one@example.test" };
const observation = { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", event_type: "reset_submitted",
  login_email: "one@example.test", identity_matched: true };

it("offers lookup only for identity-matched signup or reset submissions with a directly addressed mailbox", () => {
  const render = (event_type: string, identity_matched = true) => renderToStaticMarkup(
    createElement(RecoveryEmailLookup, { applicationId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      observation: { ...observation, event_type, identity_matched }, mailboxes: [mailbox] }));
  expect(render("reset_submitted")).toContain("Check recovery email");
  expect(render("signup_submitted")).toContain("Check recovery email");
  expect(render("reset_page")).not.toContain("Check recovery email");
  expect(render("reset_submitted", false)).not.toContain("Check recovery email");
  expect(matchingRecoveryMailboxes(observation, [mailbox,
    { id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", email: "shared@example.test" }])).toEqual([mailbox]);
});

it("shows no lookup button when only a forwarded shared mailbox is connected", () => {
  const html = renderToStaticMarkup(createElement(RecoveryEmailLookup,
    { applicationId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", observation,
      mailboxes: [{ id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", email: "shared@example.test" }] }));
  expect(html).toContain("No directly addressed connected mailbox");
  expect(html).not.toContain("Check recovery email");
});
