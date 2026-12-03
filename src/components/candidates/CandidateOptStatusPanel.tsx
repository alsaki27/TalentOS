"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { CalendarClock, Check, ChevronDown, Globe2, Plus } from "lucide-react";
import { countryOptions } from "@/lib/countryNames";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  CANDIDATE_OPT_STATUS_FIELDS,
  CANDIDATE_OPT_STATUS_NOT_PROVIDED,
  OPT_CUSTOM_LIMITS,
  OPT_PRESETS,
  emptyCandidateOptStatusData,
  formatOptCalendarDate,
  getOptApprovalCountdown,
  newOptTracker,
  optDurationLabel,
  parseOptTracker,
  type CandidateOptStatusData,
  type CandidateOptStatusRecord,
  type OptTrackerSettings,
  type OptTrackerType,
} from "@/lib/candidateOptStatus";
import styles from "./CandidateOptStatusPanel.module.css";

type Field = { key: keyof CandidateOptStatusData; label: string } &
  ({ kind: "date" } | { kind: "text"; maxLength: number });
type Draft = { id?: string; version?: number; data: CandidateOptStatusData; tracker: OptTrackerSettings };
type DateMode = "date" | "month" | "not-provided";

const approvalField = CANDIDATE_OPT_STATUS_FIELDS.find(({ key }) => key === "approvalDate")!;
const authorizationFields = CANDIDATE_OPT_STATUS_FIELDS.filter(({ key }) => key !== "approvalDate");

function statusFieldLabel(field: Field, type: OptTrackerType) {
  if (type !== "ca") return field.label;
  if (field.key === "uscisCurrentStatus") return "Current status";
  if (field.key === "eadWorkAuthorizationType") return "Work authorization type";
  return field.label;
}

function DateField({ field, value, onChange }: { field: Field; value: string | null; onChange: (value: string) => void }) {
  const id = useId();
  const [emptyMode, setEmptyMode] = useState<"date" | "month">("date");
  const mode = value === CANDIDATE_OPT_STATUS_NOT_PROVIDED ? "not-provided" :
    value?.length === 7 ? "month" : value ? "date" : emptyMode;
  function changeMode(next: DateMode) {
    if (next === "not-provided") {
      onChange(CANDIDATE_OPT_STATUS_NOT_PROVIDED);
      return;
    }
    setEmptyMode(next);
    onChange(next === "month" && mode === "date" && value ? value.slice(0, 7) : "");
  }
  return (
    <div className={styles.field}>
      <label htmlFor={mode === "not-provided" ? `${id}-mode` : id}>{field.label}</label>
      <div className={styles.dateInputs}>
        <select id={`${id}-mode`} aria-label={`${field.label} format`} value={mode}
          onChange={(event) => changeMode(event.target.value as DateMode)}>
          <option value="date">Full date</option>
          <option value="month">Month &amp; year</option>
          <option value="not-provided">Not provided</option>
        </select>
        {mode !== "not-provided" && <input id={id} type={mode} value={value ?? ""} onChange={(event) => onChange(event.target.value)} />}
      </div>
    </div>
  );
}

function StatusField({ field, value, onChange }: { field: Field; value: string | null; onChange: (value: string) => void }) {
  if (field.kind === "date") return <DateField field={field} value={value} onChange={onChange} />;
  return (
    <label className={field.key === "notes" ? `${styles.field} ${styles.full}` : styles.field}>
      <span>{field.label}</span>
      {field.key === "notes"
        ? <textarea rows={3} maxLength={field.maxLength} value={value ?? ""} onChange={(event) => onChange(event.target.value)} />
        : <input maxLength={field.maxLength} value={value ?? ""} onChange={(event) => onChange(event.target.value)} />}
    </label>
  );
}

function CustomTrackerCountryField({ value, disabled, onChange }: {
  value: string;
  disabled: boolean;
  onChange: (country: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [countries] = useState(countryOptions);
  return (
    <div className={styles.field}>
      <label htmlFor={id} id={`${id}-label`}>Country</label>
      <Popover open={open && !disabled} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button id={id} type="button" className={styles.countryTrigger} disabled={disabled}
            aria-labelledby={`${id}-label ${id}-value`}>
            <Globe2 size={16} aria-hidden="true" />
            <span id={`${id}-value`} className={value ? styles.countryValue : styles.countryPlaceholder}>
              {value || "Choose a country"}
            </span>
            <ChevronDown size={16} className={styles.countryChevron} aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" sideOffset={6} collisionPadding={12} className={styles.countryMenu}
          aria-label="Choose a country">
          <Command className={styles.countryCommand} label="Search countries">
            <CommandInput placeholder="Search countries" />
            <CommandList className={styles.countryList}>
              <CommandEmpty>No countries match your search.</CommandEmpty>
              {countries.map(({ code, name }) => (
                <CommandItem key={code} value={code} keywords={[name]} aria-label={name} className={styles.countryOption} onSelect={() => {
                  onChange(name);
                  setOpen(false);
                }}>
                  <span className={styles.countryName}>{name}</span>
                  <span className={styles.countryCode}>{code}</span>
                  <Check size={15} className={styles.countryCheck} visibility={value === name ? "visible" : "hidden"} aria-hidden="true" />
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function TrackerForm({ draft, busy, onChange, onSubmit, onCancel }: {
  draft: Draft;
  busy: boolean;
  onChange: (draft: Draft) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}) {
  const { tracker } = draft;
  const custom = tracker.type === "custom";
  function updateTracker(patch: Partial<OptTrackerSettings>) {
    onChange({ ...draft, tracker: { ...tracker, ...patch } });
  }
  function formField(field: Field) {
    return <StatusField key={field.key} field={{ ...field, label: statusFieldLabel(field, tracker.type) }} value={draft.data[field.key]}
      onChange={(value) => onChange({ ...draft, data: { ...draft.data, [field.key]: value } })} />;
  }
  return (
    <form className="card" onSubmit={onSubmit}>
      <h3 className={styles.formTitle}>{draft.id ? "Edit OPT tracker" : "Add OPT tracker"}</h3>
      <fieldset className={styles.fields} disabled={busy}>
        <label className={styles.field}>
          <span>Tracker type</span>
          <select value={tracker.type} onChange={(event) =>
            onChange({ ...draft, tracker: newOptTracker(event.target.value as OptTrackerType) })}>
            {Object.entries(OPT_PRESETS).map(([type, preset]) =>
              <option key={type} value={type}>{preset.country} · {optDurationLabel(preset)} window</option>)}
            <option value="custom">Custom country</option>
          </select>
        </label>
        {formField(approvalField)}
        {custom ? <>
          <CustomTrackerCountryField value={tracker.country} disabled={busy} onChange={(country) => updateTracker({ country })} />
          <div className={styles.field}>
            <span>Countdown from approval</span>
            <div className={styles.dateInputs}>
              <input required type="number" aria-label="Countdown length" min={1} max={OPT_CUSTOM_LIMITS[tracker.unit]}
                value={tracker.length || ""} onChange={(event) => updateTracker({ length: Number(event.target.value) })} />
              <select aria-label="Countdown unit" value={tracker.unit} onChange={(event) =>
                updateTracker({ unit: event.target.value === "years" ? "years" : "days" })}>
                <option value="days">Days</option><option value="years">Years</option>
              </select>
            </div>
          </div>
          <div className={`${styles.full} ${styles.customFields}`}>
            <h4>Custom fields</h4>
            {tracker.fields.map((field, index) => (
              <div className={styles.customField} key={index}>
                <input required aria-label={`Field ${index + 1} name`} placeholder="Field name" maxLength={OPT_CUSTOM_LIMITS.label}
                  value={field.label} onChange={(event) => updateTracker({
                    fields: tracker.fields.map((item, i) => i === index ? { ...item, label: event.target.value } : item),
                  })} />
                <input aria-label={`Field ${index + 1} value`} placeholder="Value" maxLength={OPT_CUSTOM_LIMITS.value}
                  value={field.value} onChange={(event) => updateTracker({
                    fields: tracker.fields.map((item, i) => i === index ? { ...item, value: event.target.value } : item),
                  })} />
                <button type="button" className="btn-outline btn-sm" onClick={() => updateTracker({
                  fields: tracker.fields.filter((_, i) => i !== index),
                })}>Remove field</button>
              </div>
            ))}
            <button type="button" className="btn-outline btn-sm" disabled={tracker.fields.length >= OPT_CUSTOM_LIMITS.fields}
              onClick={() => updateTracker({ fields: [...tracker.fields, { label: "", value: "" }] })}>Add field</button>
          </div>
          {formField(authorizationFields.find(({ key }) => key === "notes")!)}
        </> : authorizationFields.map(formField)}
      </fieldset>
      <div className={styles.actions}>
        <button type="button" className="btn-outline" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Save tracker"}</button>
      </div>
    </form>
  );
}

function trackerChanged(candidateId: string) {
  window.dispatchEvent(new Event("candidate-opt-status-updated"));
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel("candidate-activity");
    channel.postMessage({ candidateId });
    channel.close();
  }
}

export function CandidateOptStatusPanel({ candidateId, canEdit }: { candidateId: string; canEdit: boolean }) {
  const [records, setRecords] = useState<CandidateOptStatusRecord[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const endpoint = `/api/candidates/${candidateId}/opt-status`;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setMessage("");
    fetch(endpoint, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not load OPT trackers.");
      if (!Array.isArray(payload)) throw new Error("Could not load OPT trackers.");
      setRecords(payload);
    }).catch((error) => {
      if (!controller.signal.aborted) setMessage(error.message || "Could not load OPT trackers.");
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [endpoint, loadAttempt]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || busy) return;
    const settings = parseOptTracker(draft.tracker);
    if (!settings.ok) {
      setMessage(settings.error);
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(draft.id ? `${endpoint}/${draft.id}` : endpoint, {
        method: draft.id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...draft, tracker: settings.tracker }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not save the tracker.");
      setRecords((current) => draft.id ? current.map((record) => record.id === draft.id ? payload : record) : [...current, payload]);
      setDraft(null);
      setMessage(payload.notificationWarning || "");
      trackerChanged(candidateId);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save the tracker.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(record: CandidateOptStatusRecord) {
    if (busy || !window.confirm(`Delete the ${record.tracker.country} OPT tracker?`)) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`${endpoint}/${record.id}`, { method: "DELETE" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not delete the tracker.");
      setRecords((current) => current.filter(({ id }) => id !== record.id));
      trackerChanged(candidateId);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not delete the tracker.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.panel} aria-label="OPT status">
      <header className={styles.heading}>
        <h2>OPT and work authorization</h2>
        {canEdit && !draft && <button type="button" className="btn-primary" disabled={loading || busy}
          onClick={() => { setMessage(""); setDraft({ data: emptyCandidateOptStatusData(), tracker: newOptTracker() }); }}>
          <Plus size={16} aria-hidden="true" /> Add tracker
        </button>}
      </header>
      {message && <div className="alert alert-error" role="alert">{message}
        <button type="button" className="btn-outline btn-sm" disabled={busy} onClick={() => {
          if (draft && !window.confirm("Discard unsaved changes and reload the trackers?")) return;
          setDraft(null);
          setLoadAttempt((attempt) => attempt + 1);
        }}>Reload</button>
      </div>}
      {canEdit && draft && <TrackerForm draft={draft} busy={busy} onChange={setDraft} onSubmit={save}
        onCancel={() => { setDraft(null); setMessage(""); }} />}
      {loading ? <p className="muted">Loading trackers…</p> : !records.length && !draft && !message && <p className="muted">No OPT trackers saved.</p>}
      {records.filter((record) => record.id !== draft?.id).map((record) => {
        const { tracker, data } = record;
        const countdown = data.approvalDate ? getOptApprovalCountdown(data.approvalDate, undefined, tracker) : null;
        const fields = [...CANDIDATE_OPT_STATUS_FIELDS.map((field) => ({
          label: statusFieldLabel(field, tracker.type),
          value: field.kind === "date" && data[field.key] ? formatOptCalendarDate(data[field.key]!) : data[field.key],
        })), ...tracker.fields].filter(({ value }) => value);
        return (
          <article key={record.id} className={`card ${styles.record}`}>
            <header className={styles.heading}>
              <div>
                <h3><CalendarClock size={18} aria-hidden="true" /> {tracker.country}{tracker.type === "custom" ? " · Custom" : ""}</h3>
                <p className="muted">{optDurationLabel(tracker)} window {countdown && ` · ${countdown.isExpired ? "Ended" : "Ends"} ${formatOptCalendarDate(countdown.endDate)}`}</p>
              </div>
              <div className={styles.actions}>
                <span className={`badge ${countdown?.endsToday || countdown?.isExpired ? "badge-danger" : ""}`}>
                  {countdown
                    ? countdown.hasStarted ? `${countdown.daysRemaining} days left` : `Starts ${formatOptCalendarDate(countdown.startDate)}`
                    : "Approval date needed"}
                </span>
                {canEdit && <>
                  <button type="button" className="btn-outline btn-sm" disabled={busy || !!draft} onClick={() => {
                    setMessage("");
                    setDraft({ id: record.id, version: record.version, data, tracker });
                  }}>Edit</button>
                  <button type="button" className="btn-outline btn-sm btn-danger" disabled={busy || !!draft} onClick={() => void remove(record)}>Delete</button>
                </>}
              </div>
            </header>
            {fields.length > 0 && <details className={styles.recordDetails}>
              <summary>View tracker details</summary>
              <dl className={styles.fields}>{fields.map(({ label, value }, index) =>
                <div className={styles.field} key={`${label}-${index}`}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
            </details>}
          </article>
        );
      })}
    </section>
  );
}
