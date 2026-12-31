// What the OpenCode Limits tab says about each key, worked out from its last reading.

import type { KeyUsage, UsageWindowName } from "@/server/services/openCodeUsageService";

export const WINDOWS: { name: UsageWindowName; title: string }[] = [
  { name: "rolling", title: "5 hours" },
  { name: "weekly", title: "This week" },
  { name: "monthly", title: "This month" },
];

/** At or under these percentages left, a key is flagged. */
export const LOW_LEFT = 15;
export const WATCH_LEFT = 30;

export type Health = "empty" | "low" | "off" | "unknown" | "ready";

export interface WindowView {
  name: UsageWindowName;
  title: string;
  left: number | null;       // null: no figure, or its reset time has passed since the reading
  resetsAt: string | null;
  hasReset: boolean;
}

export interface KeyView {
  id: string;
  label: string;
  health: Health;
  note: string;
  windows: WindowView[];
  tightest: WindowView | null;  // the window that will stop this key first
}

const OUT_OF_USE: Record<string, string> = {
  invalid: "marked invalid",
  invalid_credential: "marked invalid",
  disabled: "switched off",
  admin_limit_reached: "at its admin limit",
};

export function viewKey(key: KeyUsage, now = Date.now()): KeyView {
  const windows = WINDOWS.map(({ name, title }): WindowView => {
    const window = key.usage?.windows[name];
    const resetsAt = window?.resetsAt ?? null;
    const hasReset = resetsAt !== null && Date.parse(resetsAt) <= now;
    return { name, title, resetsAt, hasReset, left: !window || hasReset ? null : Math.round(100 - window.usedPercent) };
  });
  const tightest = windows.reduce<WindowView | null>(
    (worst, window) => (window.left !== null && (worst === null || window.left < worst.left!) ? window : worst), null);
  const reason = !key.isEnabled ? "switched off" : OUT_OF_USE[key.status];
  const left = tightest?.left ?? null;
  const [health, note]: [Health, string] = reason ? ["off", `Not in use: ${reason}`]
    : left === null ? ["unknown", "No reading yet"]
    : left <= 0 ? ["empty", "Used up"]
    : left <= LOW_LEFT ? ["low", "Running low"]
    : ["ready", "Ready"];
  return { id: key.id, label: key.label, health, note, windows, tightest };
}

const ORDER: Record<Health, number> = { empty: 0, low: 1, off: 2, unknown: 3, ready: 4 };

/** Keys that need a look come first, then the fullest-used. */
export function viewKeys(keys: KeyUsage[], now = Date.now()): KeyView[] {
  return keys.map((key) => viewKey(key, now)).sort((a, b) =>
    ORDER[a.health] - ORDER[b.health] || (a.tightest?.left ?? 101) - (b.tightest?.left ?? 101) || a.label.localeCompare(b.label));
}

/** "in 45 min", "in 6 hours", "in 2 days" */
export function timeUntil(value: string, now = Date.now()): string {
  const minutes = Math.max(1, Math.round((Date.parse(value) - now) / 60_000));
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `in ${hours} ${hours === 1 ? "hour" : "hours"}`;
  return `in ${Math.round(hours / 24)} days`;
}
