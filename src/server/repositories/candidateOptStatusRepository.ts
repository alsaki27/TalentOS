import {
  candidateOptStatusDataFromRow, candidateOptStatusDbEntries, optTrackerFromRow,
  OPT_PRESETS, type CandidateOptStatusData, type CandidateOptStatusRecord, type OptTrackerSettings,
} from "@/lib/candidateOptStatus";

// Old rows and databases with the migration pending use the original U.S. tracker.
export const OPT_TRACKER_SQL_COLUMNS = `
  to_jsonb(o)->>'tracker_type' AS tracker_type,
  to_jsonb(o)->>'country' AS country,
  to_jsonb(o)->>'countdown_length' AS countdown_length,
  to_jsonb(o)->>'countdown_unit' AS countdown_unit`;

export const OPT_APPROVAL_VALUE_SQL = `CASE WHEN NOT o.approval_not_provided
  THEN COALESCE(o.approval_date::text, o.approval_month_year) END`;

const optStartDate = `CASE WHEN NOT o.approval_not_provided THEN COALESCE(o.approval_date,
  CASE WHEN o.approval_month_year ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND left(o.approval_month_year, 4) <> '0000'
    THEN (o.approval_month_year || '-01')::date END) END`;

export const OPT_END_DATE_SQL = `CASE WHEN to_jsonb(o)->>'countdown_unit' = 'years'
  THEN ((${optStartDate}) + make_interval(years => (to_jsonb(o)->>'countdown_length')::integer))::date
  ELSE (${optStartDate}) + COALESCE((to_jsonb(o)->>'countdown_length')::integer, ${OPT_PRESETS.us.length})
  END`;

export function optStatusRecord(row: Record<string, any>): CandidateOptStatusRecord {
  return {
    id: row.id, candidateId: row.candidate_id, version: Number(row.version),
    createdAt: row.created_at, updatedAt: row.updated_at,
    tracker: optTrackerFromRow(row), data: candidateOptStatusDataFromRow(row),
  };
}

export function optStatusEntries(data: CandidateOptStatusData, tracker?: OptTrackerSettings) {
  const status = candidateOptStatusDbEntries(data);
  return tracker ? [
    ...status, { column: "tracker_type", value: tracker.type }, { column: "country", value: tracker.country },
    { column: "countdown_length", value: tracker.length }, { column: "countdown_unit", value: tracker.unit },
    { column: "custom_fields", value: JSON.stringify(tracker.fields) },
  ] : status;
}
