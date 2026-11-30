"use client";

import { useEffect, useId, useMemo, useState } from "react";
import type { LocationTimezoneResult } from "@/lib/locationTimezone";

export function CandidateLocationField({ value, onChange, timezoneChoice, onTimezoneChoice, required = false }: {
  value: string;
  onChange: (value: string) => void;
  timezoneChoice: string;
  onTimezoneChoice: (timezone: string) => void;
  required?: boolean;
}) {
  const id = useId();
  const [lookup, setLookup] = useState<{ location: string; result?: LocationTimezoneResult; error?: string }>();
  const manualZones = useMemo(() => Intl.supportedValuesOf("timeZone"), []);
  useEffect(() => {
    if (!value.trim()) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/candidates/timezone?location=${encodeURIComponent(value)}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Timezone lookup is unavailable. Try again.");
        const result: LocationTimezoneResult = await response.json();
        if (!controller.signal.aborted) setLookup({ location: value, result });
      } catch (error) {
        if (!controller.signal.aborted) setLookup({ location: value, error: error instanceof Error ? error.message : "Timezone lookup failed." });
      }
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [value]);
  const current = lookup?.location === value ? lookup : undefined;
  const result = current?.result;
  return <div className="field-group">
    <label htmlFor={id}>Current location {required && <span style={{ color: "var(--danger)" }}>*</span>}</label>
    <input id={id} value={value} maxLength={300} onChange={(event) => { onChange(event.target.value); onTimezoneChoice(""); }} placeholder="City, region, country" />
    {value.trim() && <p role="status" style={{ margin: "4px 0 0", fontSize: 12, color: "var(--ink-soft)" }}>
      {current?.error ?? (result?.status === "resolved" ? `Detected timezone: ${result.timezone}` : result?.status === "ambiguous" ? "Several places match. Add the country or select a timezone below." : result ? "Place not found. Check the location or choose a timezone." : "Detecting timezone…")}
    </p>}
    {value.trim() && result && result.status !== "resolved" && <>
      <label htmlFor={`${id}-zone`}>Candidate timezone</label>
      <select id={`${id}-zone`} value={timezoneChoice} onChange={(event) => onTimezoneChoice(event.target.value)}>
        <option value="">Select timezone</option>
        {(result.status === "ambiguous" ? result.options : manualZones.map((zone) => ({ label: zone, timezone: zone })))
          .map((option) => <option key={option.timezone} value={option.timezone}>{option.label}</option>)}
      </select>
    </>}
  </div>;
}
