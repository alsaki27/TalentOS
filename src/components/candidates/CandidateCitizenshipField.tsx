"use client";

import { useId, useState } from "react";
import { readCitizenship, supportsGreenCardStatus, type CandidateCitizenship } from "@/lib/candidateCitizenship";
import { countryOptions } from "@/lib/countryNames";

function YesNoField({ label, value, help, onChange }: {
  label: string;
  value: boolean | null;
  help?: string;
  onChange: (value: boolean | null) => void;
}) {
  const id = useId();
  return (
    <div className="field-group">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value === null ? "" : String(value)} aria-describedby={help ? `${id}-help` : undefined}
        onChange={(event) => onChange(event.target.value === "" ? null : event.target.value === "true")}>
        <option value="">Not recorded</option>
        <option value="true">Yes</option>
        <option value="false">No</option>
      </select>
      {help && <small className="muted" id={`${id}-help`}>{help}</small>}
    </div>
  );
}

export function CandidateCitizenshipField({ value, onChange }: {
  value: CandidateCitizenship;
  onChange: (value: CandidateCitizenship) => void;
}) {
  const id = useId();
  const [countries] = useState(countryOptions);
  return (
    <>
      <div className="field-group">
        <label htmlFor={id}>Citizenship country</label>
        <select id={id} value={value.citizenship_country ?? ""} onChange={(event) =>
          onChange(readCitizenship({ citizenship_country: event.target.value || null }))}>
          <option value="">Not recorded</option>
          {countries.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
        </select>
      </div>
      {value.citizenship_country && <YesNoField label="Citizen" value={value.is_citizen} help="Selecting Yes turns off OPT tracking."
        onChange={(is_citizen) => onChange({ ...value, is_citizen })} />}
      {supportsGreenCardStatus(value.citizenship_country) && <YesNoField label="Green Card Holder" value={value.is_us_green_card_holder}
        onChange={(is_us_green_card_holder) => onChange({ ...value, is_us_green_card_holder })} />}
    </>
  );
}
