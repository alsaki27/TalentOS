import type { ChangeEvent } from "react";
import { isApplicationStage } from "@/lib/applicationStages";
import { AE_QUEUE_LABEL, GRUNTER_STAGE, MUSE_STAGE } from "@/lib/museQueue";

export const QUEUE_STAGE_LABELS: Record<string, string> = {
  in_ai_pipeline: "🤖 In AI Pipeline",
  ready_for_review: "🔍 Ready for AE Review",
  ready_for_application: `📤 ${AE_QUEUE_LABEL}`,
  ready_for_muse: "🤖 Ready for Muse AI Apply",
  grunter_apply: `📤 ${AE_QUEUE_LABEL}`,
  applied: "✅ AE Applied",
};

const STAGE_LABELS: Record<string, string> = {
  ...QUEUE_STAGE_LABELS, screening: "📞 Screening", interview: "💬 Interview", offer: "🎉 Offer",
  rejected: "❌ Rejected", withdrawn: "🚫 Withdrawn", on_hold: "On hold", closed: "Closed",
};
const STAGE_STYLES: Record<string, { background: string; border: string; color: string }> = {
  in_ai_pipeline: { background: "rgba(139,92,246,0.16)", border: "rgba(139,92,246,0.55)", color: "#c4b5fd" },
  ready_for_review: { background: "rgba(245,158,11,0.16)", border: "rgba(245,158,11,0.55)", color: "#fbbf24" },
  ready_for_application: { background: "rgba(14,165,233,0.16)", border: "rgba(14,165,233,0.55)", color: "#7dd3fc" },
  ready_for_muse: { background: "rgba(168,85,247,0.16)", border: "rgba(168,85,247,0.55)", color: "#d8b4fe" },
  grunter_apply: { background: "rgba(14,165,233,0.16)", border: "rgba(14,165,233,0.55)", color: "#7dd3fc" },
  applied: { background: "rgba(16,185,129,0.16)", border: "rgba(16,185,129,0.55)", color: "#6ee7b7" },
};

export interface QueueStageTicket {
  id: string;
  ae_stage: string | null;
  effective_application_stage?: string | null;
  source_type?: string | null;
  ai_apply?: { status: string } | null;
}

function stageLabel(stage: string | null) {
  return stage ? STAGE_LABELS[stage] ?? stage.replaceAll("_", " ") : "Not recorded";
}

/** A conflict is between stored values, so it has to tell the two AE Queue ones apart. */
function conflictLabel(stage: string | null) {
  return stage === GRUNTER_STAGE ? `${stageLabel(stage)} (Muse stuck)` : stageLabel(stage);
}

/**
 * The menu lists AE Queue once. A ticket with Muse, or one Muse passed on, can also go back to AI
 * Apply, which is the other stored value.
 */
export function queueStageOptions(stage: string): [string, string][] {
  const fromMuse = stage === MUSE_STAGE || stage === GRUNTER_STAGE;
  return Object.entries(QUEUE_STAGE_LABELS)
    .filter(([value]) => value !== GRUNTER_STAGE || fromMuse)
    .map(([value, label]) => [value, value === "ready_for_application" && fromMuse ? "↩ Back to AI Apply" : label]);
}

export function queueStagePresentation(item: Pick<QueueStageTicket, "ae_stage" | "effective_application_stage">) {
  const stage = item.effective_application_stage ?? item.ae_stage ?? "";
  // Later lifecycle stages intentionally retain the applied AE mirror.
  const conflict = Object.hasOwn(QUEUE_STAGE_LABELS, stage) && stage !== item.ae_stage;
  return { stage, conflict, unknown: !isApplicationStage(stage), label: stageLabel(stage) };
}

export interface QueueStageUpdate {
  ae_stage: string;
  effective_application_stage: string;
}

/** PATCH returns the application record, whereas queue GET projects the canonical field. */
export function readQueueStageResponse(payload: unknown): QueueStageUpdate | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  if (typeof record.ae_stage !== "string" || !Object.hasOwn(QUEUE_STAGE_LABELS, record.ae_stage) ||
      !Object.hasOwn(record, "application_stage") ||
      (record.application_stage !== null && !isApplicationStage(record.application_stage))) return null;
  return { ae_stage: record.ae_stage, effective_application_stage: (record.application_stage as string | null) ?? record.ae_stage };
}

export function queueStageSaveMessage(update: QueueStageUpdate): string {
  const { conflict, label } = queueStagePresentation(update);
  return conflict
    ? `Stage conflict. TalentOS shows "${conflictLabel(update.effective_application_stage)}" but the AE queue shows "${conflictLabel(update.ae_stage)}". Check the history with a manager before changing the stage.`
    : `Moved to "${label}".`;
}

export function QueueStageControl({ item, pending, title, onChange }: {
  item: QueueStageTicket;
  pending: boolean;
  title?: string;
  onChange: (stage: string, trigger: HTMLSelectElement) => void;
}) {
  const { stage, conflict, unknown, label } = queueStagePresentation(item);
  const disabled = pending || conflict || unknown;
  const warningId = `queue-stage-warning-${item.id}`;
  const style = STAGE_STYLES[stage];
  function change(event: ChangeEvent<HTMLSelectElement>) {
    if (disabled || (event.currentTarget.value === "applied" && item.ai_apply?.status === "submitting")) return;
    onChange(event.currentTarget.value, event.currentTarget);
  }
  return <>
    <select
      value={stage} disabled={disabled} aria-busy={pending} onChange={change}
      aria-label="Application stage" aria-describedby={conflict || unknown ? warningId : undefined} title={title}
      style={{ width: "100%", minWidth: 0, fontSize: 13, fontWeight: 700, padding: "8px 8px",
        background: style?.background, border: style ? `1px solid ${style.border}` : "1px solid var(--border)",
        color: style?.color, borderRadius: 8 }}
    >
      {/* Keep native popup options on the global solid surface/ink styles. */}
      {!Object.hasOwn(QUEUE_STAGE_LABELS, stage) && <option value={stage}>{label}</option>}
      {queueStageOptions(stage).map(([value, optionLabel]) => (
        <option key={value} value={value} disabled={value === "applied" && item.ai_apply?.status === "submitting"}>{optionLabel}</option>
      ))}
    </select>
    {(conflict || unknown) && <div className="queue-stage-meta" role="alert" id={warningId}>
      {conflict
        ? `Stage conflict. TalentOS shows "${conflictLabel(stage)}" but the AE queue shows "${conflictLabel(item.ae_stage)}". Check the history with a manager before changing the stage.`
        : `Staff must review the missing or unrecognized TalentOS stage "${label}" before changing stages here.`}
      {" "}<a href={`/applications/${encodeURIComponent(item.id)}`}>Review ticket history</a>
    </div>}
  </>;
}
