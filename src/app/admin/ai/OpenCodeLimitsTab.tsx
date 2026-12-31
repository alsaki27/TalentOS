"use client";

import { useEffect, useState } from "react";
import type { KeyUsage } from "@/server/services/openCodeUsageService";
import { LOW_LEFT, WATCH_LEFT, timeUntil, viewKeys, type Health, type KeyView, type WindowView } from "./openCodeLimitsView";

function formatTime(value: string): string {
  return new Date(value).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

const GOOD = "#22c55e";
const HEALTH_COLOUR: Record<Health, string> = {
  empty: "var(--danger)", low: "var(--danger)", off: "var(--warn)", unknown: "var(--ink-soft)", ready: GOOD,
};

function colourFor(left: number): string {
  return left <= LOW_LEFT ? "var(--danger)" : left <= WATCH_LEFT ? "var(--warn)" : GOOD;
}

function Bar({ window }: { window: WindowView }) {
  const { left } = window;
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
        <span>{window.title}</span>
        <span style={{ fontWeight: 600 }}>{left === null ? (window.hasReset ? "Just reset" : "—") : `${left}% left`}</span>
      </div>
      <div role="progressbar" aria-valuenow={left ?? undefined} aria-valuemin={0} aria-valuemax={100} aria-label={`${window.title} left`}
        style={{ height: 8, borderRadius: 4, background: "rgba(128,128,128,0.25)", overflow: "hidden", margin: "4px 0" }}>
        <div style={{ width: `${left ?? (window.hasReset ? 100 : 0)}%`, height: "100%", background: colourFor(left ?? 100) }} />
      </div>
      {window.resetsAt && !window.hasReset && (
        <div className="text-muted" style={{ fontSize: 11 }} title={formatTime(window.resetsAt)}>
          Refills {timeUntil(window.resetsAt)} · {formatTime(window.resetsAt)}
        </div>
      )}
    </div>
  );
}

function KeyCard({ view, error }: { view: KeyView; error: string | null }) {
  const colour = HEALTH_COLOUR[view.health];
  const { tightest } = view;
  return (
    <div className="card" style={{ padding: 16, borderLeft: `4px solid ${colour}` }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <strong>{view.label}</strong>
        <span style={{ fontSize: 12, fontWeight: 600, color: colour }}>{view.note}</span>
      </div>
      {tightest && (
        <div style={{ marginTop: 8 }}>
          <span style={{ fontSize: 34, fontWeight: 700, color: colourFor(tightest.left!) }}>{tightest.left}%</span>
          <span className="text-muted" style={{ fontSize: 13, marginLeft: 8 }}>left {tightest.name === "rolling" ? "in these 5 hours" : tightest.title.toLowerCase()}</span>
        </div>
      )}
      {view.windows.map((window) => <Bar key={window.name} window={window} />)}
      {error && <div style={{ color: "var(--danger)", fontSize: 12, marginTop: 10 }}>{error}</div>}
    </div>
  );
}

export default function OpenCodeLimitsTab({ onError }: { onError: (e: string) => void }) {
  const [keys, setKeys] = useState<KeyUsage[] | null>(null);
  const [checking, setChecking] = useState(false);

  async function load(method: "GET" | "POST") {
    try {
      const res = await fetch("/api/admin/ai/opencode-usage", { method });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setKeys(data.keys ?? []);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Could not load OpenCode limits");
      setKeys((current) => current ?? []);
    }
  }

  useEffect(() => {
    load("GET");
    // Picks up the hourly check while the page stays open.
    const timer = setInterval(() => load("GET"), 5 * 60_000);
    return () => clearInterval(timer);
  }, []);

  if (!keys) return <div className="loading-panel" style={{ padding: 40, textAlign: "center" }}>Loading limits...</div>;

  const views = viewKeys(keys);
  const ready = views.filter((view) => view.health === "ready").length;
  const attention = views.filter((view) => view.health !== "ready");
  const lastRead = keys.map((key) => key.usage?.readAt).filter((value): value is string => !!value).sort().at(-1);

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12, marginBottom: 16 }}>
        <div>
          {keys.length > 0 && <div style={{ fontSize: 22, fontWeight: 700 }}>{ready} of {keys.length} keys ready</div>}
          {attention.map((view) => (
            <div key={view.id} style={{ fontSize: 13, color: HEALTH_COLOUR[view.health] }}>
              {view.label}: {view.note.toLowerCase()}
              {(view.health === "low" || view.health === "empty") && view.tightest?.resetsAt &&
                `, ${view.tightest.left}% left, refills ${timeUntil(view.tightest.resetsAt)}`}
            </div>
          ))}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          {lastRead && <span className="text-muted" style={{ fontSize: 12 }}>Updated {formatTime(lastRead)}</span>}
          <button className="btn-primary" disabled={checking || keys.length === 0}
            onClick={async () => { setChecking(true); await load("POST"); setChecking(false); }}>
            {checking ? "Checking..." : "Check now"}
          </button>
        </div>
      </div>
      {keys.length === 0 ? (
        <div className="empty-state" style={{ padding: 40, textAlign: "center" }}>No OpenCode keys to show.</div>
      ) : (
        <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))" }}>
          {views.map((view) => <KeyCard key={view.id} view={view} error={keys.find((key) => key.id === view.id)?.usage?.error ?? null} />)}
        </div>
      )}
      <div className="text-muted" style={{ fontSize: 12, marginTop: 16 }}>
        The big number is the limit each key will hit first. OpenCode has 5-hour, weekly and monthly limits, and no daily one. Checked every hour.
      </div>
    </div>
  );
}
