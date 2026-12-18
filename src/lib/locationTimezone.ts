export interface LocationTimezoneOption {
  timezone: string;
  label: string;
}

export interface LocationTimezoneResult {
  status: "resolved" | "ambiguous" | "unknown";
  timezone: string | null;
  options: LocationTimezoneOption[];
}

export function isIanaTimezone(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > 100) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; }
}
