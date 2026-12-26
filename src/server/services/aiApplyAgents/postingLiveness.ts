import { execute, query, queryOne } from "@/server/db/neon";

/** Asks a job board's public API whether a waiting ticket's posting is still listed.
 * Only the board name and posting ID from the job's own link leave TalentOS.
 *
 * Endpoints, from the vendors' documentation:
 *   https://docs.greenhouse.io/job-board.html
 *   https://github.com/lever/postings-api
 *   https://developers.ashbyhq.com/docs/public-job-posting-api
 */
export const POSTING_LIVENESS_ID = "ai_apply_posting_liveness";

export type BoardPosting = { apiUrl: string; pageUrl: string; vendor: "greenhouse" | "lever" | "ashby"; postingId: string };
export type PostingState = "listed" | "closed" | "unknown";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const BOARD = "[A-Za-z0-9._%-]{1,100}";

/** Returns null for any link whose board and posting cannot be read with certainty. */
export function boardPosting(jobUrl: string): BoardPosting | null {
  let url: URL;
  try { url = new URL(jobUrl); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const path = url.pathname.replace(/\/+$/, "");
  if (url.hostname === "boards.greenhouse.io" || url.hostname === "job-boards.greenhouse.io") {
    const match = path.match(new RegExp(`^/(${BOARD})/jobs/([1-9][0-9]{0,17})$`));
    return match && { vendor: "greenhouse", postingId: match[2], pageUrl: `https://${url.hostname}${path}`,
      apiUrl: `https://boards-api.greenhouse.io/v1/boards/${match[1]}/jobs/${match[2]}` };
  }
  if (url.hostname === "jobs.lever.co" || url.hostname === "jobs.eu.lever.co") {
    const match = path.match(new RegExp(`^/(${BOARD})/(${UUID})(?:/apply)?$`, "i"));
    const api = url.hostname === "jobs.eu.lever.co" ? "api.eu.lever.co" : "api.lever.co";
    return match && { vendor: "lever", postingId: match[2], pageUrl: `https://${url.hostname}/${match[1]}/${match[2]}`,
      apiUrl: `https://${api}/v0/postings/${match[1]}/${match[2]}` };
  }
  if (url.hostname === "jobs.ashbyhq.com") {
    const match = path.match(new RegExp(`^/(${BOARD})/(${UUID})(?:/application)?$`, "i"));
    return match && { vendor: "ashby", postingId: match[2].toLowerCase(), pageUrl: `https://${url.hostname}/${match[1]}/${match[2]}`,
      apiUrl: `https://api.ashbyhq.com/posting-api/job-board/${match[1]}` };
  }
  return null;
}

/** Anything short of a clear answer is "unknown", which changes nothing. */
export async function checkPosting(posting: BoardPosting,
  read: (url: string) => Promise<Response> = readBoard): Promise<PostingState> {
  try {
    const response = await read(posting.apiUrl);
    // Ashby lists a whole board, so a missing board says nothing about one posting.
    if (posting.vendor !== "ashby") {
      if (response.status === 404 || response.status === 410) return await checkPage(posting, read);
      if (!response.ok) return "unknown";
      const body = await response.json() as { id?: unknown };
      return String(body?.id ?? "").toLowerCase() === posting.postingId.toLowerCase() ? "listed" : "unknown";
    }
    if (!response.ok) return "unknown";
    const body = await response.json() as { jobs?: unknown };
    if (!Array.isArray(body?.jobs)) return "unknown";
    // An entry with isListed false is still open by direct link, so presence is what counts.
    return body.jobs.some((job: { id?: unknown; jobUrl?: unknown }) =>
      `${String(job?.id ?? "")} ${String(job?.jobUrl ?? "")}`.toLowerCase().includes(posting.postingId))
      ? "listed" : "closed";
  } catch {
    return "unknown";
  }
}

/** A board's API can say "not found" for a posting that people can still open and apply to. */
async function checkPage(posting: BoardPosting, read: (url: string) => Promise<Response>): Promise<PostingState> {
  const page = await read(posting.pageUrl);
  if (page.status === 404 || page.status === 410) return "closed";
  if (posting.vendor === "lever") return page.status === 200 ? "listed" : "unknown";
  // Greenhouse sends a removed posting back to the board with this mark. Its other redirects say nothing.
  const location = page.status >= 300 && page.status < 400 ? page.headers.get("location") : null;
  return location && new URL(location, posting.pageUrl).searchParams.get("error") === "true" ? "closed" : "unknown";
}

function readBoard(url: string): Promise<Response> {
  // "manual", because Cloudflare rejects redirect "error" at this app's compatibility
  // date before it sends anything. A redirect is not ok, so it reads as "unknown".
  return fetch(url, { headers: { Accept: /^https:\/\/(?:boards-)?api\./.test(url) ? "application/json" : "text/html" }, redirect: "manual", signal: AbortSignal.timeout(8_000) });
}

const jobUrlSql = (job: string) => `COALESCE(NULLIF(BTRIM(${job}.apply_url),''),BTRIM(${job}.source_url))`;

/** True when no closed-posting finding holds this AI Apply queue row. An in-flight lease is left alone. */
export const postingNotHeldSql = (queue: string, job: string) => `(${queue}.status='leased'
  OR to_jsonb(${queue})->>'queue_lane' IS DISTINCT FROM 'ai_apply'
  OR NOT EXISTS (SELECT 1 FROM ai_apply_agent_suggestions held
    JOIN ai_automations check_on ON check_on.id=held.automation_id
      AND COALESCE((to_jsonb(check_on)->>'is_active')::boolean,true)
    WHERE held.application_id=${queue}.application_id AND held.automation_id='${POSTING_LIVENESS_ID}'
      AND held.status IN ('proposed','accepted') AND held.payload->>'url'=${jobUrlSql(job)}))`;

/** Show a finding only while the ticket still points at the link that was checked. */
export const currentPostingSuggestionSql = (suggestion: string, job: string) =>
  `(${suggestion}.automation_id<>'${POSTING_LIVENESS_ID}' OR ${suggestion}.payload->>'url'=${jobUrlSql(job)})`;

// A queued row that waited while held must not then fail as "pickup timed out".
const restartPickupSql = (applicationId: string) => `UPDATE browser_worker_queue_jobs SET pickup_after=now()
  WHERE application_id=${applicationId} AND status='queued' AND to_jsonb(browser_worker_queue_jobs)->>'queue_lane'='ai_apply'`;

/** Call after an AE rejects a finding. */
export async function releasePostingHold(suggestionId: string): Promise<void> {
  const row = await queryOne<{ application_id: string }>(
    `SELECT application_id::text FROM ai_apply_agent_suggestions
      WHERE id=$1::uuid AND automation_id=$2 AND status='rejected'`, [suggestionId, POSTING_LIVENESS_ID]);
  if (row) await execute(restartPickupSql("$1::uuid"), [row.application_id]);
}

type DueTicket = { application_id: string; candidate_id: string; url: string };

export async function runPostingLivenessSweep(
  limit = 10, read: (url: string) => Promise<Response> = readBoard,
): Promise<{ checked: number; closed: number; reopened: number }> {
  const totals = { checked: 0, closed: 0, reopened: 0 };
  // A link is due when it was never checked, a day after a clear answer, or an hour after a failed one.
  const due = await query<DueTicket>(
    `SELECT app.id::text AS application_id, app.candidate_id::text, ${jobUrlSql("j")} AS url
       FROM applications app
       JOIN jobs j ON j.id=app.job_id AND j.is_active
       JOIN candidates c ON c.id=app.candidate_id AND c.status='active'
      WHERE COALESCE(app.application_stage,app.ae_stage)='ready_for_application'
        AND app.applied_at IS NULL AND app.ae_applied_at IS NULL
        AND app.status IN ('ready_for_application','assigned','in_progress','stacked')
        AND ${jobUrlSql("j")} ~ '^https://(boards\\.greenhouse\\.io|job-boards\\.greenhouse\\.io|jobs\\.lever\\.co|jobs\\.eu\\.lever\\.co|jobs\\.ashbyhq\\.com)/'
        AND EXISTS (SELECT 1 FROM ai_automations a WHERE a.id=$1 AND COALESCE((to_jsonb(a)->>'is_active')::boolean,true))
        AND NOT EXISTS (SELECT 1 FROM ai_apply_agent_runs r WHERE r.application_id=app.id AND r.automation_id=$1
          AND r.summary->>'url'=${jobUrlSql("j")}
          AND r.created_at>now()-CASE WHEN r.outcome='ok' THEN interval '24 hours' ELSE interval '1 hour' END)
      ORDER BY app.updated_at DESC LIMIT $2`, [POSTING_LIVENESS_ID, limit]);
  const answers = new Map<string, Promise<PostingState>>();
  for (const ticket of due) {
    const posting = boardPosting(ticket.url);
    const key = posting ? `${posting.apiUrl} ${posting.postingId}` : "";
    if (posting && !answers.has(key)) answers.set(key, checkPosting(posting, read));
    const state: PostingState = posting ? await answers.get(key)! : "unknown";
    totals.checked++;
    // The run and its finding are written together. A link an AE already ruled on is not raised again.
    const written = await queryOne<{ raised: boolean }>(
      `WITH run AS (
         INSERT INTO ai_apply_agent_runs(automation_id,application_id,candidate_id,mode,prompt_version,outcome,summary,provider)
         VALUES ($1,$2::uuid,$3::uuid,'suggest','posting-liveness-v1',$4,
           jsonb_build_object('url',$5::text,'state',$6::text),'deterministic')
         RETURNING id
       ), finding AS (
         INSERT INTO ai_apply_agent_suggestions(run_id,automation_id,application_id,candidate_id,kind,payload,evidence)
         SELECT run.id,$1,$2::uuid,$3::uuid,'posting_closed',jsonb_build_object('url',$5::text),
           jsonb_build_object('source',$7::text) FROM run
          WHERE $6='closed' AND NOT EXISTS (SELECT 1 FROM ai_apply_agent_suggestions s
            WHERE s.application_id=$2::uuid AND s.automation_id=$1 AND s.payload->>'url'=$5
              AND s.status IN ('proposed','accepted','rejected'))
         RETURNING id
       ) SELECT EXISTS(SELECT 1 FROM finding) AS raised`,
      [POSTING_LIVENESS_ID, ticket.application_id, ticket.candidate_id, state === "unknown" ? "route_error" : "ok",
        ticket.url, state, posting?.apiUrl ?? ""]);
    if (written?.raised) totals.closed++;
    if (state !== "listed") continue;
    const reopened = await execute(
      `UPDATE ai_apply_agent_suggestions SET status='expired'
        WHERE application_id=$1::uuid AND automation_id=$2 AND status IN ('proposed','accepted') AND payload->>'url'=$3`,
      [ticket.application_id, POSTING_LIVENESS_ID, ticket.url]);
    if (reopened.rowCount) {
      totals.reopened++;
      await execute(restartPickupSql("$1::uuid"), [ticket.application_id]);
    }
  }
  return totals;
}
