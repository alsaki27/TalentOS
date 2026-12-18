import { useId } from "react";
import type { ReportedQuestionChoices } from "@/lib/applicationQuestionChoices";

export type ObservedPortalChoices = Pick<ReportedQuestionChoices, "choices" | "ambiguousChoices">;

export function isSelectablePortalChoice(observed: ObservedPortalChoices, value: string): boolean {
  return Boolean(value) && observed.choices.filter((choice) => choice === value).length === 1 &&
    !observed.ambiguousChoices?.includes(value);
}

export function PortalAnswerChoices({ observed, value, disabled, onChange }: {
  observed: ObservedPortalChoices;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const choices = [...new Set(observed.choices)];
  const selectable = new Set(choices.filter((choice) => isSelectablePortalChoice(observed, choice)));
  const canChoose = selectable.size > 0;
  const guidance = !canChoose ? "The observed options could not be distinguished. Resolve this question on the job site." :
    selectable.size === choices.length ? "Choose the exact answer shown on the job site." : "Options with indistinguishable labels are disabled.";
  return <div>
    {canChoose ? <label>Answer
      <select className="input" aria-label="Answer" aria-describedby={id} value={value} required disabled={disabled}
        onChange={(event) => onChange(event.target.value)}>
        <option value="">Choose an option from the job site</option>
        {choices.map((choice) => <option key={choice} value={choice} disabled={!selectable.has(choice)}>{choice}</option>)}
      </select>
    </label> : choices.length > 0 && <ul aria-label="Observed options">
      {choices.map((choice) => <li key={choice}>{choice}</li>)}
    </ul>}
    <p className="muted" id={id}>{guidance}</p>
  </div>;
}
