import { describe, expect, it } from "vitest";
import { NotificationDestination, notificationHref } from "@/components/NotificationDestination";

const application = { link: null, entity_type: "application", entity_id: "412d63d5-669e-4dbf-87fa-2ca60a28b961" };

describe("notification destinations", () => {
  it("opens the specific ticket for legacy application notifications", () => {
    expect(notificationHref(application)).toBe(`/application-queue?applicationId=${application.entity_id}`);
    expect(notificationHref({ ...application, entity_id: "old reference" })).toBe("/application-queue");
  });

  it("preserves the exact question link and uses native hash navigation on the same candidate", () => {
    const link = "/candidates/123?tab=Profile+Overview&aiApplyTicket=456#question=Work%20onsite%3F";
    expect(notificationHref({ ...application, link })).toBe(link);
    const element = NotificationDestination({ href: link, className: "row-link", children: "Answer question" });
    expect(element.type).toBe("a");
    expect(element.props.href).toBe(link);
  });
});
