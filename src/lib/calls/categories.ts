// What kind of call it was. A call matched to a candidate is a candidate call; every
// other category is chosen by an admin and stays admin only (see access.ts).

export const CALL_CATEGORIES = ["exec", "internal", "outreach", "consultation", "hiring"] as const;
export type CallCategory = (typeof CALL_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<CallCategory, string> = {
  exec: "Exec",
  internal: "Internal",
  outreach: "Outreach",
  consultation: "Consultation",
  hiring: "Internal hiring interview",
};

export const isCallCategory = (value: unknown): value is CallCategory =>
  (CALL_CATEGORIES as readonly unknown[]).includes(value);

/** Calls with a prospective client. Their minutes are written for, and emailed to, the outreach team. */
export const isOutreach = (category: unknown) => category === "outreach" || category === "consultation";

/** The same rule in SQL, for a call_records row aliased `alias`. */
export const outreachSql = (alias: string) => `COALESCE(${alias}.category, '') IN ('outreach','consultation')`;

/** SQL: true when the minutes `m` were written for another kind of call than `alias` now is. */
export const wrongStyleSql = (alias: string) =>
  `m.style <> CASE WHEN ${alias}.category IN ('outreach','consultation') THEN 'consultation'
                   WHEN ${alias}.category IS NULL AND ${alias}.kind = 'unknown' AND ${alias}.proposed_category IN ('outreach','consultation') THEN 'consultation'
                   ELSE 'team' END`;

/** Titles that need no model: a daily standup is an internal call. */
export const categoryFromTitle = (title: string): CallCategory | null =>
  /\bstand[\s-]?up\b/i.test(title) ? "internal" : null;
