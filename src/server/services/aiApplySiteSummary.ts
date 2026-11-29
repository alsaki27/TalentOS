import { queryOne } from "@/server/db/neon";
import { APPLICATION_QUEUE_TICKET_SOURCE_SQL } from "@/server/repositories/applicationsRepository";
import { browserQueueSnapshotSql as snapshot } from "./browserWorkerQueueService";

export interface AiApplySiteSummary {
  sites: { host: string; tickets: number; fromApply: number; fromPosting: number }[];
  eligibleTickets: number;
  unknownTickets: number;
  siteCount: number;
}

// The API returns hostnames only. A path, query string, login, malformed authority
// or fragment cannot become the grouped value. Parse the recorded URL without visiting it.
const label = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const tld = "[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?";
const port = "(?:[0-9]{1,4}|[0-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5])";
const hostPattern = "^https?://((?:" + label + "[.])+" + tld + ")[.]?(?::" + port + ")?(?:[/#?]|$)";

export async function readAiApplySiteSummary(): Promise<AiApplySiteSummary> {
  const report = await queryOne<AiApplySiteSummary>(`
    WITH eligible AS (
      SELECT substring(lower(btrim(j.apply_url)) FROM $1) AS apply_host,
        substring(lower(btrim(j.source_url)) FROM $1) AS source_host
      FROM applications a ${snapshot.sourceJoins}
      WHERE ${snapshot.ready} AND ${APPLICATION_QUEUE_TICKET_SOURCE_SQL}
        AND (a.review_status='approved' OR a.ae_reviewed_at IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM browser_worker_submission_attempts t WHERE t.application_id=a.id)
    ), hosts AS (
      SELECT COALESCE(CASE WHEN length(apply_host)<=253 THEN apply_host END,
        CASE WHEN length(source_host)<=253 THEN source_host END) AS host,
        COALESCE(length(apply_host)<=253,false) AS from_apply FROM eligible
    ), counts AS (
      SELECT host,count(*)::int AS tickets,count(*) FILTER (WHERE from_apply)::int AS "fromApply",
        count(*) FILTER (WHERE NOT from_apply)::int AS "fromPosting" FROM hosts GROUP BY host
    )
    SELECT COALESCE((SELECT jsonb_agg(to_jsonb(top_sites) ORDER BY tickets DESC,host)
      FROM (SELECT * FROM counts WHERE host IS NOT NULL ORDER BY tickets DESC,host LIMIT 20) top_sites),'[]'::jsonb) AS sites,
      COALESCE(sum(tickets),0)::int AS "eligibleTickets",
      COALESCE(sum(tickets) FILTER (WHERE host IS NULL),0)::int AS "unknownTickets",
      count(host)::int AS "siteCount" FROM counts`, [hostPattern]);
  if (!report) throw new Error("Application site summary unavailable");
  return report;
}
