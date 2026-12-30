import { createElement, type ChangeEvent, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  QueueStageControl, queueStageOptions, queueStagePresentation, readQueueStageResponse, queueStageSaveMessage,
  type QueueStageTicket,
} from "@/app/application-queue/components/QueueStageControl";

const ticket: QueueStageTicket = {
  id: "synthetic-ticket", ae_stage: "ready_for_application", effective_application_stage: "ready_for_application",
};
const render = (changes: Partial<QueueStageTicket> = {}) => renderToStaticMarkup(createElement(QueueStageControl, {
  item: { ...ticket, ...changes }, pending: false, onChange: () => {},
}));

function selectElement(item: QueueStageTicket, pending = false, onChange = vi.fn()) {
  const tree = QueueStageControl({ item, pending, onChange });
  return { select: tree.props.children[0] as ReactElement<{
    value: string; disabled: boolean; onChange: (event: ChangeEvent<HTMLSelectElement>) => void;
  }>, onChange };
}

describe("Application Queue canonical stage control", () => {
  it("shows canonical Ready for Muse and blocks edits when its AE mirror still says Ready for Application", () => {
    const item = { ...ticket, effective_application_stage: "ready_for_muse" };
    const { select, onChange } = selectElement(item);
    expect(select.props.value).toBe("ready_for_muse");
    expect(select.props.disabled).toBe(true);
    select.props.onChange({ currentTarget: { value: "ready_for_application" } } as ChangeEvent<HTMLSelectElement>);
    expect(onChange).not.toHaveBeenCalled();
    const html = render(item);
    expect(html).toContain('value="ready_for_muse" selected=""');
    expect(html).toContain("Stage conflict");
    expect(html).toContain("AE Queue");
    expect(html).toContain("Check the history with a manager before changing the stage.");
    expect(html).toContain(`/applications/${ticket.id}`);
    expect(html).not.toContain("Retry");
  });

  it("lets an aligned ticket request Ready for Muse through the existing stage callback", () => {
    const { select, onChange } = selectElement(ticket);
    expect(select.props.value).toBe("ready_for_application");
    expect(select.props.disabled).toBe(false);
    const event = { currentTarget: { value: "ready_for_muse" } } as ChangeEvent<HTMLSelectElement>;
    select.props.onChange(event);
    expect(onChange).toHaveBeenCalledExactlyOnceWith("ready_for_muse", event.currentTarget);
    expect(render()).not.toContain("Stage conflict");
  });

  it("does not repeat a pending change or enable applied during submission", () => {
    const { select, onChange } = selectElement(ticket, true);
    expect(select.props.disabled).toBe(true);
    select.props.onChange({ currentTarget: { value: "ready_for_muse" } } as ChangeEvent<HTMLSelectElement>);
    expect(onChange).not.toHaveBeenCalled();
    expect(render({ ai_apply: { status: "submitting" } })).toContain('value="applied" disabled=""');
  });

  it.each(["screening", "interview", "offer", "rejected", "withdrawn", "on_hold", "closed"])(
    "displays later lifecycle %s without treating its applied AE mirror as a queue conflict", stage => {
      const item = { ...ticket, ae_stage: "applied", effective_application_stage: stage, source_type: "custom_interview" };
      expect(queueStagePresentation(item)).toMatchObject({ stage, conflict: false });
      const { select } = selectElement(item);
      expect(select.props.value).toBe(stage);
      expect(select.props.disabled).toBe(false);
      expect(render(item)).toContain(`value="${stage}" selected=""`);
      expect(render(item)).not.toContain("Stage conflict");
    },
  );

  it("retains the legacy mirror fallback only when the queue DTO has no canonical stage", () => {
    expect(queueStagePresentation({ ...ticket, effective_application_stage: null })).toMatchObject({ stage: "ready_for_application", conflict: false });
    expect(queueStagePresentation({ ...ticket, effective_application_stage: undefined })).toMatchObject({ stage: "ready_for_application", conflict: false });
  });

  it("shows an unknown canonical value for staff review without enabling a silent reset", () => {
    const item = { ...ticket, effective_application_stage: "unrecognized_stage" };
    const { select } = selectElement(item);
    expect(select.props.value).toBe("unrecognized_stage");
    expect(select.props.disabled).toBe(true);
    expect(render(item)).toContain("Staff must review");
  });

  it("handles nullable legacy stage columns without inventing a stage or crashing", () => {
    const item = { ...ticket, ae_stage: null, effective_application_stage: null };
    const { select, onChange } = selectElement(item);
    expect(select.props.value).toBe("");
    expect(select.props.disabled).toBe(true);
    expect(render(item)).toContain("Not recorded");
    expect(onChange).not.toHaveBeenCalled();
    expect(render({ ae_stage: null, effective_application_stage: "ready_for_muse" })).toContain("Stage conflict");
  });
});

describe("Application Queue returned stage handling", () => {
  it("renders and confirms the returned Muse stage even when the requested stage was Ready for Application", () => {
    const response = readQueueStageResponse({ ae_stage: "ready_for_muse", application_stage: "ready_for_muse" });
    expect(response).toEqual({ ae_stage: "ready_for_muse", effective_application_stage: "ready_for_muse" });
    expect(render({ ...response! })).toContain('value="ready_for_muse" selected=""');
    expect(queueStageSaveMessage(response!)).toContain("Ready for Muse AI Apply");
    expect(queueStageSaveMessage(response!)).not.toContain("AE Queue");
  });

  it("retains returned conflicts for a staff warning instead of presenting a successful move", () => {
    const response = readQueueStageResponse({ ae_stage: "ready_for_application", application_stage: "ready_for_muse" });
    expect(queueStagePresentation({ ...ticket, ...response! }).conflict).toBe(true);
    expect(queueStageSaveMessage(response!)).toContain("Stage conflict");
    expect(queueStageSaveMessage(response!)).not.toContain("Moved to");
  });

  it.each([null, {}, { ae_stage: "ready_for_muse" }, { application_stage: "ready_for_muse" },
    { ae_stage: "invalid", application_stage: "ready_for_muse" },
    { ae_stage: "ready_for_muse", application_stage: "" }])(
    "does not invent a requested stage from an incomplete or invalid response: %j", payload => {
      expect(readQueueStageResponse(payload)).toBeNull();
    },
  );

  it("accepts an explicit legacy null canonical stage and preserves later lifecycle responses", () => {
    expect(readQueueStageResponse({ ae_stage: "ready_for_muse", application_stage: null }))
      .toEqual({ ae_stage: "ready_for_muse", effective_application_stage: "ready_for_muse" });
    const later = readQueueStageResponse({ ae_stage: "applied", application_stage: "interview" });
    expect(queueStageSaveMessage(later!)).toContain("Interview");
  });
});

describe("Application Queue one AE Queue name", () => {
  const named = (stage: string, label: string) => queueStageOptions(stage).filter(([, text]) => text.includes(label)).map(([value]) => value);

  it("offers AE Queue once, as the stored value that is right for where the ticket is", () => {
    expect(named("ready_for_review", "AE Queue")).toEqual(["ready_for_application"]);
    expect(named("ready_for_muse", "AE Queue")).toEqual(["grunter_apply"]);
    expect(named("grunter_apply", "AE Queue")).toEqual(["grunter_apply"]);
    expect(named("grunter_apply", "Back to AI Apply")).toEqual(["ready_for_application"]);
  });

  it("shows both stored values under the one name", () => {
    for (const stage of ["ready_for_application", "grunter_apply"]) {
      expect(queueStagePresentation({ ae_stage: stage, effective_application_stage: stage }).label).toContain("AE Queue");
    }
  });
});
