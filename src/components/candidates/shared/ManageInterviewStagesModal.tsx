"use client";

import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StageEditor } from "@/components/candidates/ApplicationInterviewStageCard";
import { INTERVIEW_ROUND_TYPES, type ApplicationInterviewStage } from "@/lib/applicationInterviewPreparation";
import styles from "../CandidateApplicationWorkspace.module.css";

export type InterviewStage = ApplicationInterviewStage;

export default function ManageInterviewStagesModal({ applicationId, applicationLabel, initialStage, onCancel, onSaved }: {
  applicationId: string;
  applicationLabel: string;
  initialStage?: number;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [stages, setStages] = useState<ApplicationInterviewStage[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(false);
  const api = "/api/applications/" + applicationId + "/interviews";
  useEffect(() => {
    const controller = new AbortController();
    fetch(api, { cache: "no-store", signal: controller.signal }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load interview rounds.");
      if (!controller.signal.aborted) {
        setStages(data.stages || []);
        setSelectedId(data.stages?.find((s: ApplicationInterviewStage) => s.round_number === initialStage)?.id || data.stages?.[0]?.id || null);
      }
    }).catch(cause => { if (!controller.signal.aborted) setError(cause.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [api, initialStage]);
  const selected = stages.find(s => s.id === selectedId);
  async function removeStage() {
    if (!selected || !window.confirm("Remove this stage and its linked panel assignments and feedback?")) return;
    setRemoving(true);
    try {
      const response = await fetch(api + "/" + selected.id, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not remove this stage.");
      onSaved();
      onCancel();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove this stage.");
    } finally { setRemoving(false); }
  }
  return <Dialog open onOpenChange={open => { if (!open) onCancel(); }}>
    <DialogContent style={{ width: "90vw", maxWidth: 1200, maxHeight: "90vh", overflowY: "auto" }}>
      <DialogHeader><DialogTitle>Interview rounds</DialogTitle><p className={styles.muted}>{applicationLabel}</p></DialogHeader>
      {loading ? <p>Loading rounds…</p> : error ? <p role="alert">{error}</p> : <>
        <div className={styles.roundPicker}>
          {stages.map(stage => <button key={stage.id} type="button" aria-pressed={selectedId === stage.id}
            onClick={() => setSelectedId(stage.id)}>{INTERVIEW_ROUND_TYPES[stage.round_type ?? "interview"]} {stage.type_round_number ?? stage.round_number}
            {stage.round_name !== INTERVIEW_ROUND_TYPES[stage.round_type ?? "interview"] ? ` · ${stage.round_name}` : ""}
            {stage.rescheduled_at ? " ↻" : ""}</button>)}
          <button type="button" onClick={() => setSelectedId(null)}>Add round</button>
        </div>
        <StageEditor key={selectedId || "new"} api={api} stage={selected} onCancel={onCancel}
          onSaved={() => { onSaved(); onCancel(); }} />
        {selected && <button type="button" disabled={removing} onClick={() => void removeStage()}>
          {removing ? "Removing…" : "Remove stage"}
        </button>}
      </>}
    </DialogContent>
  </Dialog>;
}
