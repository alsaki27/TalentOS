import { useId } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { resumeYearLabel, type ResumeSectionDates } from '@/lib/falood/resumeSectionOptions';

type DateMode = NonNullable<ResumeSectionDates['dateMode']>;

export function ResumeDateFields({ dates, mode = dates.dateMode ?? 'none', onChange }: {
  dates: ResumeSectionDates;
  mode?: DateMode;
  onChange: (update: Partial<ResumeSectionDates>) => void;
}) {
  const id = useId();
  const invalid = mode === 'range' && !!dates.startDate && !!dates.endDate && dates.startDate > dates.endDate;
  const invalidYear = mode === 'year' && Boolean(dates.year && !resumeYearLabel(dates.year));
  return (
    <details className="rounded-md border p-3">
      <summary className="cursor-pointer text-sm font-medium">Dates (optional)</summary>
      <div className="mt-3 space-y-3">
        <Label htmlFor={`${id}-mode`}>Date display</Label>
        <select id={`${id}-mode`} className="w-full rounded-md border bg-background p-2 text-sm"
          value={mode} onChange={(event) => onChange({ dateMode: event.target.value as DateMode })}>
          <option value="none">Do not show dates</option>
          <option value="range">Start and end month</option>
          <option value="end">End month only</option>
          <option value="year">Year only</option>
        </select>
        {mode === 'year' && (
          <div className="space-y-2">
            <Label htmlFor={`${id}-year`}>Year</Label>
            <Input id={`${id}-year`} inputMode="numeric" maxLength={4} placeholder="YYYY"
              value={dates.year ?? ''} onChange={(event) => onChange({ year: event.target.value.replace(/[^0-9]/g, '') })}
              aria-invalid={invalidYear} aria-describedby={invalidYear ? `${id}-year-error` : undefined} />
            {invalidYear && <p id={`${id}-year-error`} className="text-xs text-destructive">Enter a four-digit year.</p>}
          </div>
        )}
        {(mode === 'range' || mode === 'end') && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {mode === 'range' && (
              <div className="min-w-0 space-y-2">
                <Label htmlFor={`${id}-start`}>Start month</Label>
                <Input id={`${id}-start`} type="month" value={dates.startDate ?? ''}
                  onChange={(event) => onChange({ startDate: event.target.value })} />
              </div>
            )}
            <div className="min-w-0 space-y-2">
              <Label htmlFor={`${id}-end`}>End month</Label>
              <Input id={`${id}-end`} type="month" value={dates.endDate ?? ''}
                min={mode === 'range' ? dates.startDate : undefined}
                aria-invalid={invalid}
                onChange={(event) => onChange({ endDate: event.target.value })} />
            </div>
          </div>
        )}
        {invalid && <p role="alert" className="text-xs text-destructive">End month must be on or after start month.</p>}
      </div>
    </details>
  );
}
