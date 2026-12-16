const postingSource = "COALESCE(NULLIF(BTRIM(j.apply_url), ''), BTRIM(j.source_url))";
const canonicalPostingSource = "COALESCE(NULLIF(BTRIM(j.source_url), ''), BTRIM(j.apply_url))";
const postingBase = "https://www.linkedin.com/jobs/view/";
// A title slug can change. Only the final numeric ID identifies the posting.
const titleSlug = '(?:(?=[A-Za-z0-9-]*[A-Za-z])[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*-)?';
const postingPattern = '^https://www[.]linkedin[.]com/jobs/view/' + titleSlug + '([1-9][0-9]{0,24})/?(?:[?][!"$-~]*)?$';
const slugPath = '^https://www[.]linkedin[.]com/jobs/view/[A-Za-z0-9-]+-';
const alternateTarget = '[?&](?:currentjobid|jobid|redirect|redirecturl|url)=';
const maxPostingLength = 2048;
const matchPosting = new RegExp(postingPattern);
const matchSlug = new RegExp(slugPath);
const matchAlternate = new RegExp(alternateTarget,"i");
const manualPostingPattern = '^(https://www[.]linkedin[.]com/jobs/view/[1-9][0-9]{0,24})/?([?][!"$-~]*)?$';
const matchManualPosting = new RegExp(manualPostingPattern);

/** The original Prepare LinkedIn lane accepts numeric posting paths only. */
export const MANUAL_QUEUE_JOB_URL_SQL = `(CASE WHEN octet_length(${postingSource}) <= ${maxPostingLength} THEN
  substring(${postingSource} COLLATE "C" FROM '${manualPostingPattern}')
END)`;

export function manualBrowserQueueJobUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const source = value.replace(/^ +| +$/g, "");
  const posting = source.length <= maxPostingLength ? matchManualPosting.exec(source) : null;
  return posting?.[0] === source ? posting[1] : null;
}

/** Used against the jobs alias `j`. Returns the native posting URL, with no tracking query. */
export const BROWSER_QUEUE_JOB_URL_SQL = `(CASE WHEN octet_length(${postingSource}) <= ${maxPostingLength} THEN
  CASE WHEN NOT (${postingSource} COLLATE "C" ~ '${slugPath}' AND ${postingSource} COLLATE "C" ~* '${alternateTarget}')
    THEN '${postingBase}' || substring(${postingSource} COLLATE "C" FROM '${postingPattern}') END
END)`;

/** Canonical-route reads bind identity to the original source posting first. */
export const CANONICAL_BROWSER_QUEUE_JOB_URL_SQL = `(CASE WHEN octet_length(${canonicalPostingSource}) <= ${maxPostingLength} THEN
  CASE WHEN NOT (${canonicalPostingSource} COLLATE "C" ~ '${slugPath}' AND ${canonicalPostingSource} COLLATE "C" ~* '${alternateTarget}')
    THEN '${postingBase}' || substring(${canonicalPostingSource} COLLATE "C" FROM '${postingPattern}') END
END)`;

export function browserQueueJobUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const source = value.replace(/^ +| +$/g, "");
  if (source.length > maxPostingLength || (matchSlug.test(source) && matchAlternate.test(source))) return null;
  const posting = matchPosting.exec(source);
  return posting?.[0] === source ? postingBase + posting[1] : null;
}
