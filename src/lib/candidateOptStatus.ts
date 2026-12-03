export const CANDIDATE_OPT_STATUS_FIELDS = [
  { key: "eadWorkAuthorizationType", label: "EAD / Work Authorization Type", column: "ead_work_authorization_type", kind: "text", maxLength: 500 },
  { key: "applicationFiledDate", label: "Application Filed Date", column: "application_filed_date", kind: "date", monthYearColumn: "application_filed_month_year", notProvidedColumn: "application_filed_not_provided" },
  { key: "receiptNoticeDate", label: "Receipt Notice Date", column: "receipt_notice_date", kind: "date", monthYearColumn: "receipt_notice_month_year", notProvidedColumn: "receipt_notice_not_provided" },
  { key: "biometricsDate", label: "Biometrics Date", column: "biometrics_date", kind: "date", monthYearColumn: "biometrics_month_year", notProvidedColumn: "biometrics_not_provided" },
  { key: "processingType", label: "Processing Type", column: "processing_type", kind: "text", maxLength: 500 },
  { key: "premiumProcessingStatus", label: "Premium Processing Status", column: "premium_processing_status", kind: "text", maxLength: 1000 },
  { key: "premiumTriggerPlan", label: "Premium Trigger / Plan", column: "premium_trigger_plan", kind: "text", maxLength: 3000 },
  { key: "uscisCurrentStatus", label: "USCIS Current Status", column: "uscis_current_status", kind: "text", maxLength: 3000 },
  { key: "approvalDate", label: "Approval Date", column: "approval_date", kind: "date", monthYearColumn: "approval_month_year", notProvidedColumn: "approval_not_provided" },
  { key: "cardProducedDate", label: "Card Produced Date", column: "card_produced_date", kind: "date", monthYearColumn: "card_produced_month_year", notProvidedColumn: "card_produced_not_provided" },
  { key: "cardMailedDate", label: "Card Mailed Date", column: "card_mailed_date", kind: "date", monthYearColumn: "card_mailed_month_year", notProvidedColumn: "card_mailed_not_provided" },
  { key: "eadCardReceivedDate", label: "EAD Card Received Date", column: "ead_card_received_date", kind: "date", monthYearColumn: "ead_card_received_month_year", notProvidedColumn: "ead_card_received_not_provided" },
  { key: "expectedStartWorkEligibleDate", label: "Expected Start / Work-Eligible Date", column: "expected_start_work_eligible_date", kind: "text", maxLength: 2000 },
  { key: "readyForFullApplicationVolume", label: "Ready for Full Application Volume?", column: "ready_for_full_application_volume", kind: "text", maxLength: 500 },
  { key: "daysPending", label: "Days Pending", column: "days_pending", kind: "text", maxLength: 500 },
  { key: "notes", label: "Notes", column: "notes", kind: "text", maxLength: 10000 },
] as const;

export const CANDIDATE_OPT_STATUS_NOT_PROVIDED = "Not Provided" as const;
export const OPT_PRESETS = {
  us: { country: "United States", length: 90, unit: "days" },
  ca: { country: "Canada", length: 2, unit: "years" },
} as const;
export const OPT_APPROVAL_WINDOW_DAYS = OPT_PRESETS.us.length;

export type OptTrackerType = keyof typeof OPT_PRESETS | "custom";
export type OptCountdownUnit = "days" | "years";
export interface OptCountdownLength {
  length: number;
  unit: OptCountdownUnit;
}
export interface OptTrackerSettings extends OptCountdownLength {
  type: OptTrackerType;
  country: string;
  fields: { label: string; value: string }[];
}

export interface OptTrackerSummary extends OptCountdownLength {
  id: string;
  country: string;
  approvalDate: string | null;
}

export const OPT_CUSTOM_LIMITS = { days: 36500, years: 100, fields: 30, label: 100, value: 3000 };

export function newOptTracker(type: OptTrackerType = "us"): OptTrackerSettings {
  return { type, ...(type === "custom" ? { country: "", length: 0, unit: "days" } : OPT_PRESETS[type]), fields: [] };
}

type OptTrackerParseResult = { ok: true; tracker: OptTrackerSettings } | { ok: false; error: string };

export function parseOptTracker(input: unknown): OptTrackerParseResult {
  if (input === undefined) return { ok: true, tracker: newOptTracker() };
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "Select a tracker type." };
  const { type, country, length, unit, fields } = input as Record<string, unknown>;
  if (type === "us" || type === "ca") return { ok: true, tracker: newOptTracker(type) };
  if (type !== "custom") return { ok: false, error: "Select a tracker type." };
  if (typeof country !== "string" || !country.trim() || country.trim().length > OPT_CUSTOM_LIMITS.label) {
    return { ok: false, error: "Choose a country for the custom tracker." };
  }
  if (unit !== "days" && unit !== "years") return { ok: false, error: "Choose days or years for the countdown." };
  if (typeof length !== "number" || !Number.isInteger(length) || length < 1 || length > OPT_CUSTOM_LIMITS[unit]) {
    return { ok: false, error: `Enter a whole number of ${unit} from 1 to ${OPT_CUSTOM_LIMITS[unit].toLocaleString("en-US")}.` };
  }
  if (!Array.isArray(fields) || fields.length > OPT_CUSTOM_LIMITS.fields) {
    return { ok: false, error: `Add up to ${OPT_CUSTOM_LIMITS.fields} custom fields.` };
  }
  const customFields: OptTrackerSettings["fields"] = [];
  for (const field of fields) {
    if (typeof field?.label !== "string" || !field.label.trim() || field.label.trim().length > OPT_CUSTOM_LIMITS.label ||
      typeof field?.value !== "string" || field.value.length > OPT_CUSTOM_LIMITS.value) {
      return { ok: false, error: "Give each custom field a name and keep its value within the length limit." };
    }
    customFields.push({ label: field.label.trim(), value: field.value.trim() });
  }
  return { ok: true, tracker: { type, country: country.trim(), length, unit, fields: customFields } };
}

export function optTrackerFromRow(row: Record<string, unknown>): OptTrackerSettings {
  const type = row.tracker_type;
  if (type !== "custom") return newOptTracker(type === "ca" ? "ca" : "us");
  return { type, country: String(row.country), length: Number(row.countdown_length),
    unit: row.countdown_unit === "years" ? "years" : "days",
    fields: Array.isArray(row.custom_fields) ? row.custom_fields as OptTrackerSettings["fields"] : [] };
}

export function optDurationLabel({ length, unit }: OptCountdownLength): string {
  return `${length}-${unit === "years" ? "year" : "day"}`;
}

export type CandidateOptStatusFieldKey = (typeof CANDIDATE_OPT_STATUS_FIELDS)[number]["key"];
export type CandidateOptStatusData = Record<CandidateOptStatusFieldKey, string | null>;

export interface CandidateOptStatusRecord {
  id: string;
  candidateId: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  tracker: OptTrackerSettings;
  data: CandidateOptStatusData;
}

function isoDateUtc(value: string): Date | null {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const [, yearText, monthText, dayText] = match;
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(Number(yearText), Number(monthText) - 1, Number(dayText));
  if (
    date.getUTCFullYear() !== Number(yearText)
    || date.getUTCMonth() !== Number(monthText) - 1
    || date.getUTCDate() !== Number(dayText)
  ) return null;
  return date;
}

export function addDaysToIsoDate(value: string, days: number): string | null {
  const date = isoDateUtc(value);
  if (!date || !Number.isInteger(days)) return null;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function optEndDate(value: string, { length, unit }: OptCountdownLength): string | null {
  if (!Number.isInteger(length) || length < 1) return null;
  const startDate = optApprovalStartDate(value);
  if (!startDate) return null;
  if (unit === "days") return addDaysToIsoDate(startDate, length);
  const date = isoDateUtc(startDate);
  if (!date) return null;
  const month = date.getUTCMonth();
  date.setUTCFullYear(date.getUTCFullYear() + length);
  if (date.getUTCMonth() !== month) date.setUTCDate(0);
  return date.toISOString().slice(0, 10);
}

export function optApprovalStartDate(value: string): string | null {
  const start = isValidMonthYear(value) ? `${value}-01` : value;
  return isValidIsoDate(start) ? start : null;
}

export function formatOptCalendarDate(value: string, locale?: string): string {
  const start = optApprovalStartDate(value);
  const date = start ? isoDateUtc(start) : null;
  if (!date) return value;
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "long",
    ...(value.length === 7 ? {} : { day: "numeric" as const }),
    timeZone: "UTC",
  }).format(date);
}

export function localCalendarDateIso(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getOptApprovalCountdown(approvalDate: string, today = localCalendarDateIso(), duration: OptCountdownLength = OPT_PRESETS.us) {
  const startDate = optApprovalStartDate(approvalDate);
  const approval = startDate ? isoDateUtc(startDate) : null;
  const endDate = optEndDate(approvalDate, duration);
  const current = isoDateUtc(today);
  const end = endDate ? isoDateUtc(endDate) : null;
  if (!startDate || !approval || !endDate || !current || !end) return null;

  const daysUntilStart = Math.max(0, Math.round((approval.getTime() - current.getTime()) / 86_400_000));
  const daysAfterEnd = Math.max(0, Math.round((current.getTime() - end.getTime()) / 86_400_000));
  const daysRemaining = current.getTime() < approval.getTime()
    ? Math.round((end.getTime() - approval.getTime()) / 86_400_000)
    : Math.max(0, Math.round((end.getTime() - current.getTime()) / 86_400_000));

  return {
    approvalDate,
    startDate,
    endDate,
    daysUntilStart,
    daysRemaining,
    daysAfterEnd,
    hasStarted: current.getTime() >= approval.getTime(),
    isExpired: current.getTime() > end.getTime(),
    endsToday: current.getTime() === end.getTime(),
  };
}

export function emptyCandidateOptStatusData(): CandidateOptStatusData {
  return Object.fromEntries(CANDIDATE_OPT_STATUS_FIELDS.map(({ key }) => [key, null])) as CandidateOptStatusData;
}

export type CandidateOptStatusParseResult =
  | { ok: true; data: CandidateOptStatusData }
  | { ok: false; error: string };

export interface CandidateOptStatusDbEntry {
  column: string;
  value: string | boolean | null;
}

export function candidateOptStatusDbEntries(data: CandidateOptStatusData): CandidateOptStatusDbEntry[] {
  const entries: CandidateOptStatusDbEntry[] = [];
  for (const field of CANDIDATE_OPT_STATUS_FIELDS) {
    const value = data[field.key];
    if (field.kind === "text") {
      entries.push({ column: field.column, value });
      continue;
    }
    const isNotProvided = value === CANDIDATE_OPT_STATUS_NOT_PROVIDED;
    const isMonthYear = typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
    entries.push(
      { column: field.column, value: typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null },
      { column: field.monthYearColumn, value: isMonthYear ? value : null },
      { column: field.notProvidedColumn, value: isNotProvided },
    );
  }
  return entries;
}

export function candidateOptStatusDataFromRow(row: Record<string, unknown>): CandidateOptStatusData {
  return Object.fromEntries(CANDIDATE_OPT_STATUS_FIELDS.map((field) => {
    if (field.kind === "text") return [field.key, row[field.column] ?? null];
    if (row[field.notProvidedColumn]) return [field.key, CANDIDATE_OPT_STATUS_NOT_PROVIDED];
    if (row[field.monthYearColumn]) return [field.key, String(row[field.monthYearColumn])];
    const value = row[field.column];
    const date = value instanceof Date ? value.toISOString().slice(0, 10) : value ? String(value).slice(0, 10) : null;
    return [field.key, date];
  })) as CandidateOptStatusData;
}

function isValidIsoDate(value: string): boolean {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const [, year, month, day] = match;
  if (Number(year) < 1) return false;
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  return date.getUTCFullYear() === Number(year) && date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day);
}

function isValidMonthYear(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && Number(value.slice(0, 4)) > 0;
}

/** Validate the complete editable row before it reaches SQL. */
export function parseCandidateOptStatusData(input: unknown): CandidateOptStatusParseResult {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "Status data must be an object." };
  }

  const source = input as Record<string, unknown>;
  const allowed = new Set<string>(CANDIDATE_OPT_STATUS_FIELDS.map(({ key }) => key));
  const unknownKey = Object.keys(source).find((key) => !allowed.has(key));
  if (unknownKey) return { ok: false, error: `Unknown status field: ${unknownKey}.` };

  const data = emptyCandidateOptStatusData();
  for (const field of CANDIDATE_OPT_STATUS_FIELDS) {
    const value = source[field.key];
    if (value === undefined || value === null) {
      data[field.key] = null;
      continue;
    }
    if (typeof value !== "string") {
      return { ok: false, error: `${field.label} must be text.` };
    }
    if (field.kind === "date") {
      const dateValue = value.trim();
      if (!dateValue) {
        data[field.key] = null;
        continue;
      }
      if (dateValue.toLocaleLowerCase("en-US") === CANDIDATE_OPT_STATUS_NOT_PROVIDED.toLocaleLowerCase("en-US")) {
        data[field.key] = CANDIDATE_OPT_STATUS_NOT_PROVIDED;
        continue;
      }
      if (isValidMonthYear(dateValue) || isValidIsoDate(dateValue)) {
        data[field.key] = dateValue;
        continue;
      }
      return { ok: false, error: `${field.label} must be a valid date, month and year, or “${CANDIDATE_OPT_STATUS_NOT_PROVIDED}”.` };
    }
    if (value.length > field.maxLength) {
      return { ok: false, error: `${field.label} must be ${field.maxLength.toLocaleString()} characters or fewer.` };
    }
    data[field.key] = value.trim() === "" ? null : value;
  }

  return { ok: true, data };
}
