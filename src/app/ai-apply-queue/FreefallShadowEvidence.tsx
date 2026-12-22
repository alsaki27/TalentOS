"use client";

import { useEffect, useState } from "react";
import { SUBMISSION_UUID } from "@/lib/submissionRecords";
import styles from "./queue.module.css";

const handlers: Record<string, string> = {
  greenhouse_school_v1: "Greenhouse education control",
  workday_menu_v1: "Workday dropdown",
};
const states: Record<string, string> = {
  issued: "Eligible, no observation reserved",
  reserved: "Observation reserved",
  recorded: "Observation recorded",
};
const observations: Record<string, string> = {
  menu_loading: "Loading menu",
  menu_detached: "Detached menu",
  menu_stale: "Stale menu",
  control_baseline: "Control baseline",
};
const decisions: Record<string, string> = {
  loading: "Loading",
  detached: "Detached",
  unknown: "Abstained",
  unavailable: "Helper unavailable",
  stale: "Control changed",
  paused: "Paused",
};

type Evidence = { attempt: number; handler: string; state: string;
  observation: string | null; decision: string | null; elapsedMs: number | null };

function parseEvidence(value: unknown): Evidence[] {
  if (!value || typeof value !== "object") return [];
  const body = value as { available?: unknown; observations?: unknown };
  if (body.available !== true || !Array.isArray(body.observations) || body.observations.length > 2) return [];
  return body.observations.filter((entry): entry is Evidence => entry &&
    entry.model === "freefall-local-text-v1" && Number.isInteger(entry.attempt) && entry.attempt > 0 &&
    Object.hasOwn(handlers, entry.handler) && Object.hasOwn(states, entry.state) &&
    (entry.observation === null || Object.hasOwn(observations, entry.observation)) &&
    (entry.decision === null || Object.hasOwn(decisions, entry.decision)) &&
    (entry.elapsedMs === null || Number.isInteger(entry.elapsedMs) && entry.elapsedMs >= 0 && entry.elapsedMs <= 3000));
}

export function FreefallShadowEvidence({ requestId, completedAt }: {
  requestId: string; completedAt?: string | null;
}) {
  const [evidence, setEvidence] = useState<{ requestId: string; entries: Evidence[] }>();
  useEffect(() => {
    if (!SUBMISSION_UUID.test(requestId)) return;
    const controller = new AbortController();
    void fetch(`/api/ai-apply-queue/runs/${encodeURIComponent(requestId)}/freefall-shadow`, {
      signal: controller.signal, cache: "no-store",
    }).then(res => res.ok ? res.json() : null).then(body => {
      if (!controller.signal.aborted) setEvidence({ requestId, entries: parseEvidence(body) });
    }).catch(() => {});
    return () => controller.abort();
  }, [requestId, completedAt]);
  if (evidence?.requestId !== requestId || !evidence.entries.length) return null;
  return <section className={styles.runInformation} aria-label="Freefall Shadow evidence">
    <h3>Freefall Shadow</h3>
    {evidence.entries.map(entry => <dl className={styles.metadata} key={entry.attempt}>
      <div><dt>Attempt</dt><dd>{entry.attempt}</dd></div>
      <div><dt>Model</dt><dd>Freefall local text</dd></div>
      <div><dt>Control</dt><dd>{handlers[entry.handler]}</dd></div>
      <div><dt>Status</dt><dd>{states[entry.state]}</dd></div>
      {entry.observation && <div><dt>Observation</dt><dd>{observations[entry.observation]}</dd></div>}
      {entry.decision && <div><dt>Decision</dt><dd>{decisions[entry.decision]}</dd></div>}
      {entry.elapsedMs !== null && <div><dt>Duration</dt><dd>{entry.elapsedMs} ms</dd></div>}
    </dl>)}
  </section>;
}
