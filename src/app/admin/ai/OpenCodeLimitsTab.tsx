"use client";

import { useEffect, useState } from "react";
import type { KeyUsage, UsageWindow, UsageWindowName } from "@/server/services/openCodeUsageService";

const COLUMNS: { name: UsageWindowName; title: string }[] = [
  { name: "rolling", title: "5 hours" },
  { name: "weekly", title: "Week" },
  { name: "monthly", title: "Month" },
];

function formatTime(value: string): string {
  return new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function LimitCell({ window }: { window?: UsageWindow }) {
  if (!window) return <span className="text-muted">—</span>;
  // A window whose reset time has passed since the last reading is stale.
  const hasReset = window.resetsAt !== null && Date.parse(window.resetsAt) <= Date.now();
  const left = Math.round(100 - window.usedPercent);
  const colour = left <= 10 ? "#dc2626" : left <= 30 ? "#d97706" : "#16a34a";
  return (
    <div style={{ minWidth: 150 }}>
      <div style={{ fontWeight: 600, color: colour }}>{left}% left</div>
      <div role="progressbar" aria-valuenow={left} aria-valuemin={0} aria-valuemax={100} aria-label="Left"
        style={{ height: 6, borderRadius: 3, background: "rgba(128,128,128,0.25)", overflow: "hidden", margin: "4px 0" }}>
        <div style={{ width: `${left}%`, height: "100%", background: colour }} />
      </div>
      {window.resetsAt && (
        <div className="text-muted" style={{ fontSize: 11 }}>
          {hasReset ? "Reset since last reading" : `Resets ${formatTime(window.resetsAt)}`}
        </div>
      )}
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

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 16 }}>
        <div className="text-muted" style={{ fontSize: 12 }}>
          What each OpenCode Go key has left, as OpenCode reports it. Checked every hour. OpenCode has no daily limit; its shortest one covers 5 hours.
        </div>
        <button className="btn-primary" disabled={checking || keys.length === 0}
          onClick={async () => { setChecking(true); await load("POST"); setChecking(false); }}>
          {checking ? "Checking..." : "Check now"}
        </button>
      </div>
      {keys.length === 0 ? (
        <div className="empty-state" style={{ padding: 40, textAlign: "center" }}>No OpenCode keys to show.</div>
      ) : (
        <div className="table-shell">
          <table className="table table-compact">
            <thead>
              <tr>
                <th>Key</th>
                {COLUMNS.map((column) => <th key={column.name}>{column.title}</th>)}
                <th>Last reading</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((key) => (
                <tr key={key.id}>
                  <td className="cell-main">
                    <div style={{ fontWeight: 500 }}>{key.label}</div>
                    {!key.isEnabled && <span className="badge badge-muted">Disabled</span>}
                  </td>
                  {COLUMNS.map((column) => <td key={column.name}><LimitCell window={key.usage?.windows[column.name]} /></td>)}
                  <td style={{ fontSize: 12 }}>
                    {key.usage?.readAt ? formatTime(key.usage.readAt) : "Not read yet"}
                    {key.usage?.error && <div style={{ color: "#dc2626", fontSize: 11 }}>{key.usage.error}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
